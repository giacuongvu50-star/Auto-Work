import { Check, Copy } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";

/**
 * 极简 Markdown 渲染器(M1 工作台对话用):
 * - 设计文档 §7.3 要求「Markdown、代码块和列表必须可选择复制」+「助手消息白色卡片」
 * - LLM 常见语法已覆盖:标题 / 段落 / **粗** / *斜* / `行内代码` / ```代码块``` /
 *   - 无序列表 / 1. 有序列表 / > 引用 / [link](url) / --- 分隔线
 * - 代码块自带一键复制按钮 + monospace 暗色背景
 * - 容器 .selectable 保留文本可选中
 *
 * 不引第三方(react-markdown + remark-gfm + rehype-highlight ~50KB,pnpm 装不上时手装链太长),
 * 自写 ~150 行覆盖 LLM 实际产出的语法,简单可控;若以后需要表格 / 删除线等 GFM,
 * 重新评估引入 react-markdown。
 */
export default function Markdown({ source }: { source: string }) {
  return (
    <div className="selectable space-y-2 text-sm leading-relaxed">
      {parseBlocks(source).map((block, i) => (
        <BlockNode key={i} block={block} />
      ))}
    </div>
  );
}

// ---- AST ----

type Inline =
  | { t: "text"; v: string }
  | { t: "bold"; children: Inline[] }
  | { t: "italic"; children: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; v: string; children: Inline[] };

type Block =
  | { t: "p"; children: Inline[] }
  | { t: "h"; level: 1 | 2 | 3; children: Inline[] }
  | { t: "code"; lang?: string; v: string }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "quote"; children: Inline[] }
  | { t: "hr" };

// ---- 行级 inline 解析 ----

/** 解析一段纯 inline markdown(粗 / 斜 / 行内代码 / 链接)。支持转义反。 */
/** 只放行 http / https / mailto;相对路径在桌面应用里没有意义,一并挡掉 */
export function isSafeUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url) return false;
  // 用 base 解析,相对路径会落到 base 的协议上(app:),因此被下面的白名单挡掉
  let protocol: string;
  try {
    protocol = new URL(url, "app://local").protocol.toLowerCase();
  } catch {
    return false;
  }
  return protocol === "http:" || protocol === "https:" || protocol === "mailto:";
}

function parseInline(input: string): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      out.push({ t: "text", v: buf });
      buf = "";
    }
  };
  while (i < input.length) {
    const ch = input[i];
    // 转义
    if (ch === "\\" && i + 1 < input.length) {
      buf += input[i + 1];
      i += 2;
      continue;
    }
    // 行内代码 `...`
    if (ch === "`") {
      const end = input.indexOf("`", i + 1);
      if (end !== -1) {
        flush();
        out.push({ t: "code", v: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    // 粗体 **...** 或 __...__
    if ((ch === "*" || ch === "_") && input[i + 1] === ch) {
      const end = input.indexOf(ch + ch, i + 2);
      if (end !== -1) {
        flush();
        out.push({ t: "bold", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    // 斜体 *...* 或 _..._
    if (ch === "*" || ch === "_") {
      const end = input.indexOf(ch, i + 1);
      if (end !== -1 && end > i + 1) {
        flush();
        out.push({ t: "italic", children: parseInline(input.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    // 链接 [text](url)
    if (ch === "[") {
      const closeText = input.indexOf("]", i + 1);
      if (closeText !== -1 && input[closeText + 1] === "(") {
        const closeUrl = input.indexOf(")", closeText + 2);
        if (closeUrl !== -1) {
          flush();
          const url = input.slice(closeText + 2, closeUrl);
          // 协议白名单:链接文本来自模型输出,而模型上下文里混有 fetch_product_page
          // 抓回的任意网页内容。点击最终会走到主进程的 shell.openExternal(),
          // file:// / smb:// / search-ms: 之类会被操作系统直接执行,故只放行三种。
          // 不合规的降级成纯文本,原样显示给用户看,不渲染成可点链接。
          if (isSafeUrl(url)) {
            out.push({ t: "link", v: url, children: parseInline(input.slice(i + 1, closeText)) });
          } else {
            out.push({ t: "text", v: input.slice(i, closeUrl + 1) });
          }
          i = closeUrl + 1;
          continue;
        }
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

// ---- 块级 block 解析 ----

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // 代码块 ```lang ... ```
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim() || undefined;
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ t: "code", lang, v: codeLines.join("\n") });
      i += 1; // 跳过结尾 ```
      continue;
    }
    // 标题 # / ## / ###
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      blocks.push({ t: "h", level: h[1].length as 1 | 2 | 3, children: parseInline(h[2]) });
      i += 1;
      continue;
    }
    // 水平线 ---
    if (/^-{3,}\s*$/.test(line)) {
      blocks.push({ t: "hr" });
      i += 1;
      continue;
    }
    // 无序列表
    if (/^[-*+]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^[-*+]\s+/, "")));
        i += 1;
      }
      blocks.push({ t: "ul", items });
      continue;
    }
    // 有序列表
    if (/^\d+\.\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\d+\.\s+/, "")));
        i += 1;
      }
      blocks.push({ t: "ol", items });
      continue;
    }
    // 引用 > ...
    if (line.startsWith("> ")) {
      const refLines: string[] = [];
      while (i < lines.length && lines[i].startsWith("> ")) {
        refLines.push(lines[i].slice(2));
        i += 1;
      }
      blocks.push({ t: "quote", children: parseInline(refLines.join(" ")) });
      continue;
    }
    // 段落(连续非空行合并)
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^[-*+]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !lines[i].startsWith("> ") &&
      !/^-{3,}\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ t: "p", children: parseInline(paraLines.join(" ")) });
  }
  return blocks;
}

// ---- 渲染 ----

function InlineNode({ node }: { node: Inline }): ReactNode {
  switch (node.t) {
    case "text":
      return <>{node.v}</>;
    case "bold":
      return <strong className="font-semibold">{node.children.map((c, i) => <InlineNode key={i} node={c} />)}</strong>;
    case "italic":
      return <em className="italic">{node.children.map((c, i) => <InlineNode key={i} node={c} />)}</em>;
    case "code":
      return (
        <code className="rounded bg-foreground/10 px-1 py-0.5 font-mono text-[0.85em]">{node.v}</code>
      );
    case "link":
      return (
        <a
          href={node.v}
          target="_blank"
          rel="noreferrer noopener"
          className="text-primary underline underline-offset-2 hover:text-primary-hover"
        >
          {node.children.map((c, i) => <InlineNode key={i} node={c} />)}
        </a>
      );
  }
}

function CodeBlock({ lang, v }: { lang?: string; v: string }) {
  const [copied, setCopied] = useState(false);
  // 2 秒后回到未复制
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <div className="group relative overflow-hidden rounded-lg border border-border bg-[#1f1f23]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px] text-white/60">
        <span>{lang ?? "code"}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(v).then(() => setCopied(true));
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-white/10"
          aria-label={copied ? "已复制" : "复制代码"}
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre className="code-hl selectable overflow-x-auto p-3 text-[13px] leading-relaxed text-white/90">
        <code>{highlightCode(v, lang)}</code>
      </pre>
    </div>
  );
}

// ---- 代码块语法高亮(自写,无第三方) ----

type Token = { cls: string; v: string };

/** 按语言 token 化代码:识别关键字 / 字符串 / 注释 / 数字 / 函数名 等。
 * 设计:每个语言一份 regex 集合,匹配到 → 切分 → 渲染带 class 的 span。
 * 不是完整 parser —— 只覆盖 LLM 实际产出的高频 token,出错就 fallback 纯文本。 */
function highlightCode(code: string, lang?: string): ReactNode[] {
  const langKey = (lang ?? "").toLowerCase().trim();
  const tokens = tokenize(code, langKey);
  return tokens.map((t, i) =>
    t.cls ? <span key={i} className={t.cls}>{t.v}</span> : <Fragment key={i}>{t.v}</Fragment>,
  );
}

function tokenize(code: string, lang: string): Token[] {
  // 默认 js 关键字(js/ts/tsx/jsx/python 通用一份)
  const defaultKeywords =
    /\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|export|from|as|default|null|undefined|true|false|void|async|await|try|catch|finally|throw|of|in|typeof|instanceof|this|super|static|public|private|protected|interface|type|enum|namespace|module|declare|readonly)\b/g;
  const pythonKeywords =
    /\b(?:def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|pass|break|continue|lambda|yield|global|nonlocal|None|True|False|and|or|not|in|is|async|await|self)\b/g;
  const bashKeywords =
    /\b(?:if|then|else|elif|fi|case|esac|for|while|until|do|done|function|return|in|export|local|readonly|declare|set|unset|alias|cd|echo|cat|grep|sed|awk|cp|mv|rm|mkdir|rmdir|chmod|chown|ps|kill|curl|wget|ssh|scp|rsync|find|sort|uniq|head|tail|less|more|xargs|tee|jq|tr)\b/g;
  const sqlKeywords =
    /\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|DROP|ALTER|ADD|COLUMN|AND|OR|IN|AS|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|ON|USING|GROUP|ORDER|BY|LIMIT|OFFSET|HAVING|DISTINCT|UNION|ALL|EXPLAIN|PRIMARY|KEY|FOREIGN|REFERENCES|NOT|NULL|DEFAULT|TRUE|FALSE|IS|LIKE|BETWEEN|EXISTS|COUNT|SUM|AVG|MAX|MIN)\b/gi;

  // 通用:字符串("..." / '...' / `...`),注释(// / # / -- / /* */)
  // 顺序很关键:先匹配注释/字符串(避免内部关键字被识别),再关键字,再数字
  const rules: { pattern: RegExp; cls: string }[] = [
    // 块注释 /* ... */
    { pattern: /\/\*[\s\S]*?\*\//g, cls: "tok-comment" },
    // 行注释 // ...
    { pattern: /\/\/[^\n]*/g, cls: "tok-comment" },
    // Python / Bash 行注释 # ...
    { pattern: /(^|[^\\#])#[^\n]*/g, cls: "tok-comment" }, // ^ 开头或前面不是 # 转义
    // SQL 行注释 -- ...
    { pattern: /--[^\n]*/g, cls: "tok-comment" },
    // 字符串:先匹配三引号 / 模板,再普通
    { pattern: /"""[\s\S]*?"""|'''[\s\S]*?'''/g, cls: "tok-string" },
    { pattern: /`(?:\\.|[^`\\])*`/g, cls: "tok-string" },
    { pattern: /"(?:\\.|[^"\\])*"/g, cls: "tok-string" },
    { pattern: /'(?:\\.|[^'\\])*'/g, cls: "tok-string" },
    // 数字
    { pattern: /\b\d+(?:\.\d+)?\b/g, cls: "tok-number" },
    // 函数调用 name(
    { pattern: /\b([a-zA-Z_$][\w$]*)(?=\s*\()/g, cls: "tok-fn" },
  ];

  // 按语言覆盖关键字
  if (lang === "py" || lang === "python") {
    rules.push({ pattern: pythonKeywords, cls: "tok-keyword" });
  } else if (lang === "sh" || lang === "bash" || lang === "shell" || lang === "zsh") {
    rules.push({ pattern: bashKeywords, cls: "tok-keyword" });
    rules.push({ pattern: /\$[A-Za-z_][\w]*/g, cls: "tok-builtin" });
  } else if (lang === "sql") {
    rules.push({ pattern: sqlKeywords, cls: "tok-keyword" });
  } else if (lang === "json" || lang === "jsonc") {
    // JSON 没有关键字,但 true/false/null 是常量
    rules.push({ pattern: /\b(?:true|false|null)\b/g, cls: "tok-keyword" });
    // JSON:key 加属性色
    rules.push({ pattern: /"(?:\\.|[^"\\])*"(?=\s*:)/g, cls: "tok-prop" });
  } else {
    // 默认(js/ts/jsx/tsx 等)
    rules.push({ pattern: defaultKeywords, cls: "tok-keyword" });
  }

  // 合并规则:用 matchAll 收集所有匹配 + 位置,按位置切分
  type Match = { start: number; end: number; cls: string; v: string };
  const matches: Match[] = [];
  for (const { pattern, cls } of rules) {
    // 每个 pattern 都要从开头重新匹配(global flag 已重置过)
    const re = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      // Python # 注释正则带了一个非捕获前缀(^|[^\\#]),只需捕获真正注释
      const start = m[1] !== undefined ? m.index + m[1].length : m.index;
      const end = start + m[0].length - (m[1] !== undefined ? m[1].length : 0);
      const v = code.slice(start, end);
      if (v.length > 0) {
        matches.push({ start, end, cls, v });
      }
      // 防止零长度死循环
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }

  // 按 start 排序;同位置冲突时,长匹配优先(更具体)
  matches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  // 去重叠:保留先出现的(短的让位给长的——因为我们已经按长度排序)
  const filtered: Match[] = [];
  let lastEnd = 0;
  for (const m of matches) {
    if (m.start >= lastEnd) {
      filtered.push(m);
      lastEnd = m.end;
    }
  }

  // 输出 tokens:在 match 之间塞入普通文本
  const out: Token[] = [];
  let cursor = 0;
  for (const m of filtered) {
    if (m.start > cursor) out.push({ cls: "", v: code.slice(cursor, m.start) });
    out.push({ cls: m.cls, v: m.v });
    cursor = m.end;
  }
  if (cursor < code.length) out.push({ cls: "", v: code.slice(cursor) });
  return out;
}

function BlockNode({ block }: { block: Block }) {
  switch (block.t) {
    case "h":
      if (block.level === 1) {
        return <h1 className="text-base font-semibold">{block.children.map((c, i) => <InlineNode key={i} node={c} />)}</h1>;
      }
      if (block.level === 2) {
        return <h2 className="text-[15px] font-semibold">{block.children.map((c, i) => <InlineNode key={i} node={c} />)}</h2>;
      }
      return <h3 className="text-[14px] font-semibold">{block.children.map((c, i) => <InlineNode key={i} node={c} />)}</h3>;
    case "p":
      return <p>{block.children.map((c, i) => <InlineNode key={i} node={c} />)}</p>;
    case "code":
      return <CodeBlock lang={block.lang} v={block.v} />;
    case "ul":
      return (
        <ul className="list-disc space-y-1 pl-5">
          {block.items.map((it, i) => (
            <li key={i}>{it.map((c, j) => <InlineNode key={j} node={c} />)}</li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol className="list-decimal space-y-1 pl-5">
          {block.items.map((it, i) => (
            <li key={i}>{it.map((c, j) => <InlineNode key={j} node={c} />)}</li>
          ))}
        </ol>
      );
    case "quote":
      return (
        <blockquote className="border-l-2 border-primary/40 pl-3 text-muted-foreground">
          {block.children.map((c, i) => <InlineNode key={i} node={c} />)}
        </blockquote>
      );
    case "hr":
      return <hr className="border-border" />;
  }
}