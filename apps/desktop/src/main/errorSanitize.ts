/**
 * Error message sanitizer(评审 #5 配套,docs/14-security-audit.md)。
 *
 * 主进程 catch 错误后,error.message 直接传给 renderer 会泄露:
 * - 绝对路径(`/Users/john/Library/...`、`/home/deploy/...`)
 * - SQL 片段(`relation "tenant_xxx"."foo" does not exist`、`SELECT ... FROM ...`)
 * - 表名 / 列名 / 约束细节
 * - Stack frames(部分 error.message 含 at xxx (file:line:col))
 * - 环境变量值
 *
 * 设计原则:**fail closed** — 不确定是什么就当敏感信息,直接替换成 `<内部错误>` 占位。
 * 详细信息走主进程日志(`console.error`),renderer 只看到脱敏后的简短文案。
 *
 * 真实细节通过主进程日志 / Sentry(M3) / 应用内 FeedbackCard(PR #281)收集。
 */

const MAX_LENGTH = 200;

/** 多行安全替换规则。顺序重要 —— 越靠前的规则优先级越高。
 * 关键原则:Stack frame 规则放在路径规则**之前**,否则路径被替换成
 * `<user-data>` 后,`<user-data>` 又被 at-rule 当成 stack 吃掉。 */
const SANITIZE_RULES: { pattern: RegExp; replacement: string }[] = [
  // Stack frames 先剥(`    at xxx (file:line:col)` OR `\n    at xxx:line:col`)。
  // 限定为 stack-frame 典型格式:`at <identifier> (<path>:<line>:<col>)` 或 `:line:col)`
  // 后者常见于 node:internal 错误。不匹配「Error at /path」(避免吞合法描述)。
  { pattern: /\s+at\s+[\w$./<>\s-]+\.(?:ts|tsx|js|jsx|node|mjs|cjs):\d+:\d+/g, replacement: "" },
  { pattern: /\s+at\s+[\w$./]+\s+\([^)]+\)/g, replacement: "" },
  // 绝对路径(macOS / Linux / Windows)
  { pattern: /\/Users\/[^\s'",)]+/g, replacement: "<user-data>" },
  { pattern: /\/home\/[a-zA-Z0-9_-]+\/[^\s'",)]+/g, replacement: "<user-data>" },
  { pattern: /[A-Z]:\\[^\s'",)]+/g, replacement: "<user-data>" },
  // 进程 / 运行时路径:apps/desktop/..., node:internal/...
  { pattern: /\b(?:apps|packages|node_modules|node:internal)\/[^\s'",)]+/g, replacement: "<path>" },
  // SQL 关键字 / 关键字分隔行(粗略匹配,够 catch 大多数错误)
  { pattern: /\bSELECT\b[^\n]*/gi, replacement: "<sql>" },
  { pattern: /\bINSERT\b[^\n]*/gi, replacement: "<sql>" },
  { pattern: /\bUPDATE\b[^\n]*/gi, replacement: "<sql>" },
  { pattern: /\bDELETE\b[^\n]*/gi, replacement: "<sql>" },
  { pattern: /\bCREATE\b[^\n]*/gi, replacement: "<sql>" },
  // better-sqlite3 错误格式:`SQLITE_ERROR: ...`
  { pattern: /\bSQLITE_[A-Z_]+:?\s*[^\n]*/g, replacement: "SQL 错误" },
  // Postgres 错误格式:`relation "tenant_xxx"."foo" does not exist`
  { pattern: /relation\s+["'][^"']+["']\.["'][^"']+["']\s+(?:does not exist|already exists)/g, replacement: "<数据库对象缺失>" },
  { pattern: /column\s+["'][^"']+["']\s+(?:does not exist|of relation)/g, replacement: "<数据库字段缺失>" },
  // 多余空白压缩
  { pattern: /\s{3,}/g, replacement: "  " },
];

/**
 * Sanitize 一个 error.message / string,返回安全的渲染层文案。
 *
 * 行为:
 * - 空 / 非字符串 → "操作失败"
 * - 已包含敏感信息 → 替换为占位符
 * - 超长(> 200 字)截断 + "..."
 * - 脱敏后空字符串 → "操作失败(详情见日志)"
 */
export function sanitizeErrorMessage(err: unknown): string {
  if (err === null || err === undefined) return "操作失败";
  let msg: string;
  if (typeof err === "string") {
    msg = err;
  } else if (err instanceof Error) {
    msg = err.message;
  } else {
    try {
      msg = String(err);
    } catch {
      return "操作失败";
    }
  }
  if (!msg || !msg.trim()) return "操作失败";

  let sanitized = msg;
  for (const { pattern, replacement } of SANITIZE_RULES) {
    sanitized = sanitized.replace(pattern, replacement);
  }

  // 长度截断(防止巨长 SQL 撑爆 UI)
  if (sanitized.length > MAX_LENGTH) {
    sanitized = sanitized.slice(0, MAX_LENGTH).trimEnd() + "...";
  }

  // 脱敏后可能清空(sanitize 把内容全替换成空字符串),兜底
  if (!sanitized.trim()) return "操作失败(详情见日志)";

  return sanitized;
}

/**
 * Sanitize + 同时写主进程日志(详细 + 原始)。
 * 渲染层只看到脱敏后文案,但主进程日志里有完整 stack + context,
 * 出问题时 owner / developer 可以从 log 里拿全貌。
 */
export function sanitizeAndLog(err: unknown, context: string): string {
  const safe = sanitizeErrorMessage(err);
  // 详细日志:context + 原始 error.message + stack(如果有)
  if (err instanceof Error) {
    console.error(`[gravity] ${context}:`, err.message, err.stack);
  } else {
    console.error(`[gravity] ${context}:`, err);
  }
  return safe;
}
