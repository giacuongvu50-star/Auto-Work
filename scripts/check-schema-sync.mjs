#!/usr/bin/env node
/**
 * Schema sync checker —— 比对 drizzle pg-core 定义(`apps/site/lib/db/tenantSchema.ts`)
 * 与租户 schema 迁移(`apps/site/db/migrations/tenant/*.sql`),把漂移项打印出来。
 *
 * 检测项:
 *   1. 某表只在 schema 声明、SQL 没建
 *   2. 某表只在 SQL 建、schema 没声明
 *   3. 列在 schema 声明但 SQL 没建
 *   4. 列在 SQL 建但 schema 没声明
 *   5. 同名列的类型不一致
 *   6. 索引在 schema 声明但 SQL 没建
 *   7. 索引在 SQL 建但 schema 没声明
 *
 * 用法:`pnpm check:schema-sync`(在仓库根)
 * 退出码:0 = 无漂移;1 = 有漂移
 *
 * 实现:用括号配对扫描而非正则,避开嵌套正则的边界 case。
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SCHEMA_PATH = path.join(ROOT, "apps/site/lib/db/tenantSchema.ts");
const MIGRATIONS_DIR = path.join(ROOT, "apps/site/db/migrations/tenant");

// 类型归一化:drizzle 写法 → SQL 关键字
const TYPE_NORMALIZE = new Map([
  ["text", "text"],
  ["bigint", "bigint"],
  ["integer", "integer"],
  ["jsonb", "jsonb"],
  ["boolean", "boolean"],
  ["timestamp", "timestamp"],
  ["uuid", "uuid"],
]);

// ---- 工具:从某个起始偏移开始扫描到匹配的右括号 ----

/**
 * 给定字符串与起始偏移(必须在 `(` 处),返回匹配 `)` 的偏移。
 * 处理 `()` `{}` `[]` `<>` 嵌套与字符串字面量 `'...' `"..."` `` `...` ``。
 */
function findMatchingParen(src, openIdx) {
  const ch = src[openIdx];
  const close = ch === "(" ? ")" : ch === "{" ? "}" : ch === "[" ? "]" : null;
  if (!close) throw new Error(`at offset ${openIdx}: expected opener, got '${ch}'`);
  let depth = 0;
  let i = openIdx;
  let inStr = null; // ' " `
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      if (c === "\\") { i += 2; continue; }
      if (c === inStr) inStr = null;
    } else {
      if (c === "'" || c === '"' || c === "`") { inStr = c; }
      else if (c === "(" || c === "{" || c === "[") depth++;
      else if (c === ")" || c === "}" || c === "]") {
        depth--;
        if (depth === 0 && c === close) return i;
      }
    }
    i++;
  }
  throw new Error(`unmatched '${ch}' starting at offset ${openIdx}`);
}

/**
 * 在 src 中找到第 N 次出现 targetChar(不在字符串/嵌套括号内),返回偏移或 -1。
 */
function findUnnested(src, from, targetChar) {
  let depth = 0;
  let inStr = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === "\\") { i++; continue; }
      if (c === inStr) inStr = null;
    } else {
      // 先匹配 targetChar(target 是单个字符且不参与嵌套:逗号、点等)
      if (c === targetChar && depth === 0) return i;
      if (c === "'" || c === '"' || c === "`") inStr = c;
      else if (c === "(" || c === "{" || c === "[") depth++;
      else if (c === ")" || c === "}" || c === "]") depth--;
    }
  }
  return -1;
}

// ---- Schema 解析 ----

function parseSchema(src) {
  const tables = new Map();

  // 找每个 `pgTable(` 的开始
  const startRe = /pgTable\(/g;
  let m;
  while ((m = startRe.exec(src))) {
    const openParen = m.index + "pgTable".length; // 指向 `(`

    // 解析参数列表:pgTable(<arg1>, <arg2>[, <arg3>])
    // 第一参数是字符串字面量(表名)
    const firstComma = findUnnested(src, openParen + 1, ",");
    if (firstComma === -1) continue;
    const sqlName = src.slice(openParen + 1, firstComma).trim().replace(/^['"`]|['"`]$/g, "");
    if (!/^\w+$/.test(sqlName)) continue;

    // 第二参数是列定义对象 { ... }
    let secondOpen = findUnnested(src, firstComma + 1, "{");
    if (secondOpen === -1) continue;
    const secondClose = findMatchingParen(src, secondOpen);
    const colsBlock = src.slice(secondOpen + 1, secondClose);

    // 可选第三参数 (t) => [ ... ]
    let indexes = new Map();
    const after = src.slice(secondClose + 1);
    const arrowMatch = /^\s*,\s*\((\w+)\)\s*=>\s*\[/.exec(after);
    if (arrowMatch) {
      const bracketOpen = secondClose + 1 + arrowMatch[0].length - 1; // 指向 `[`
      const bracketClose = findMatchingParen(src, bracketOpen);
      const idxBlock = src.slice(bracketOpen + 1, bracketClose);
      indexes = parseIndexesFromSchema(idxBlock);
    }

    const columns = parseColumnsFromSchema(colsBlock);
    tables.set(sqlName, { columns, indexes });
  }

  return tables;
}

function parseColumnsFromSchema(block) {
  const out = new Map();
  let i = 0;
  while (i < block.length) {
    // 跳空白 + 注释
    while (i < block.length) {
      // 跳空白
      while (i < block.length && /\s/.test(block[i])) i++;
      if (i >= block.length) break;
      // 跳 // 单行注释
      if (block[i] === "/" && block[i + 1] === "/") {
        while (i < block.length && block[i] !== "\n") i++;
        continue;
      }
      // 跳 /* */ 块注释
      if (block[i] === "/" && block[i + 1] === "*") {
        i += 2;
        while (i < block.length && !(block[i] === "*" && block[i + 1] === "/")) i++;
        i += 2;
        continue;
      }
      break;
    }
    if (i >= block.length) break;
    // 读 jsField
    const fieldStart = i;
    while (i < block.length && /\w/.test(block[i])) i++;
    const jsField = block.slice(fieldStart, i);
    if (!jsField) break;
    // 跳到 `:`
    while (i < block.length && block[i] !== ":") i++;
    if (i >= block.length) break;
    i++; // 跳过 `:`
    // 跳空白 + 注释
    while (i < block.length && /\s/.test(block[i])) i++;
    // 读 drizzle 类型名
    const typeStart = i;
    while (i < block.length && /\w/.test(block[i])) i++;
    const type = block.slice(typeStart, i);
    // 跳过空白
    while (i < block.length && /\s/.test(block[i])) i++;
    // 期望 `(`
    if (block[i] !== "(") {
      const next = findUnnested(block, i, ",");
      if (next === -1) break;
      i = next + 1;
      continue;
    }
    const callOpen = i;
    const callClose = findMatchingParen(block, callOpen);
    const callStr = block.slice(callOpen + 1, callClose);
    // 第一个字符串字面量参数是 SQL 列名
    const stringMatch = /^['"`]([^'"`]+)['"`]/.exec(callStr.trim());
    const sqlCol = stringMatch ? stringMatch[1] : null;
    const normalized = TYPE_NORMALIZE.get(type) ?? type;
    if (sqlCol) {
      out.set(sqlCol, { rawType: normalized, normalized });
    }
    // 跳到下一个逗号
    i = callClose + 1;
    const next = findUnnested(block, i, ",");
    if (next === -1) break;
    i = next + 1;
  }
  return out;
}

function parseIndexesFromSchema(block) {
  // 简化:`index("idx_name").on(...)` 一行一条。
  //
  // ⚠️ **`uniqueIndex` 也要认**(2026-09-23 修)。原先只匹配小写 `index`,而
  // `uniqueIndex` 里是大写 `I` —— 于是**所有 uniqueIndex 声明被静默跳过**,
  // 它们会被反向报成「SQL 建了、schema 没声明」这种**假漂移**。
  //
  // 这类假漂移的代价不是「多看一眼」:它会让人去补一个**已经存在**的声明,
  // 或者去改一个名字本来就对的索引。实测当时 10 条该类型漂移里有 4 条是这么来的
  // (`uq_followups_comment_day` / `uniq_tenant_alert_events_subs_key` 等全都在 schema 里写着)。
  //
  // `\b` 是为了不误match `fooIndex(` 这类以 index 结尾的标识符。
  const out = new Map();
  const re = /\b(?:unique)?index\s*\(\s*['"`]([^'"`]+)['"`]\s*\)\s*\.on\s*\(/gi;
  let m;
  while ((m = re.exec(block))) out.set(m[1], { declared: true });
  return out;
}

// ---- SQL 迁移解析 ----

function parseSqlMigrations(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const tables = new Map();

  for (const file of files) {
    const src = readFileSync(path.join(dir, file), "utf8");
    parseCreateTables(src, file, tables);
    parseAlterAddColumns(src, file, tables);
    parseCreateIndexes(src, file, tables);
  }
  return tables;
}

/** 处理 ALTER TABLE xxx ADD COLUMN IF NOT EXISTS col TYPE; 形式 */
function parseAlterAddColumns(src, _file, tables) {
  const re = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(\w+)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s+(\w+)/gi;
  let m;
  while ((m = re.exec(src))) {
    const [, tableName, colName, colType] = m;
    const t = tables.get(tableName) ?? { columns: new Map(), indexes: new Map() };
    const normalized = TYPE_NORMALIZE.get(colType.toLowerCase()) ?? colType.toLowerCase();
    t.columns.set(colName, { rawType: normalized, normalized });
    tables.set(tableName, t);
  }
}

function parseCreateTables(src, _file, tables) {
  // 不区分大小写匹配 CREATE TABLE [IF NOT EXISTS] name (...);
  // 用游标扫描
  let pos = 0;
  while (pos < src.length) {
    const idx = src.slice(pos).search(/CREATE\s+TABLE/i);
    if (idx === -1) break;
    let scan = pos + idx;
    // 跳过 CREATE TABLE 关键字
    scan = src.slice(scan).match(/CREATE\s+TABLE/i)[0].length + scan;
    // 跳过空白
    while (scan < src.length && /\s/.test(src[scan])) scan++;
    // 可选 IF NOT EXISTS
    const ifNotExists = /IF\s+NOT\s+EXISTS/i.test(src.slice(scan, scan + 16));
    if (ifNotExists) {
      scan += src.slice(scan).match(/IF\s+NOT\s+EXISTS/i)[0].length;
      while (scan < src.length && /\s/.test(src[scan])) scan++;
    }
    // 读表名
    const nameStart = scan;
    while (scan < src.length && /\w/.test(src[scan])) scan++;
    const tableName = src.slice(nameStart, scan);
    if (!tableName) { pos = scan; continue; }
    while (scan < src.length && /\s/.test(src[scan])) scan++;
    if (src[scan] !== "(") { pos = scan; continue; }
    const open = scan;
    const close = findMatchingParen(src, open);
    const colsBlock = src.slice(open + 1, close);
    const t = tables.get(tableName) ?? { columns: new Map(), indexes: new Map() };
    for (const line of colsBlock.split(/,\s*(?![^()]*\))/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CONSTRAINT|CHECK|INDEX)\b/i.test(trimmed)) continue;
      const cm = /^(\w+)\s+(\w+)/.exec(trimmed);
      if (!cm) continue;
      const [, colName, colType] = cm;
      const normalized = TYPE_NORMALIZE.get(colType.toLowerCase()) ?? colType.toLowerCase();
      t.columns.set(colName, { rawType: normalized, normalized });
    }
    tables.set(tableName, t);
    pos = close + 1;
  }
}

function parseCreateIndexes(src, _file, tables) {
  let pos = 0;
  while (pos < src.length) {
    const idx = src.slice(pos).search(/CREATE\s+(UNIQUE\s+)?INDEX/i);
    if (idx === -1) break;
    let scan = pos + idx;
    scan = src.slice(scan).match(/CREATE\s+(UNIQUE\s+)?INDEX/i)[0].length + scan;
    while (scan < src.length && /\s/.test(src[scan])) scan++;
    if (/IF\s+NOT\s+EXISTS/i.test(src.slice(scan, scan + 16))) {
      scan += src.slice(scan).match(/IF\s+NOT\s+EXISTS/i)[0].length;
      while (scan < src.length && /\s/.test(src[scan])) scan++;
    }
    const nameStart = scan;
    while (scan < src.length && /\w/.test(src[scan])) scan++;
    const idxName = src.slice(nameStart, scan);
    while (scan < src.length && src[scan] !== "O" && src[scan] !== "o") scan++;
    // 跳过 ON
    if (/^ON$/i.test(src.slice(scan, scan + 2))) scan += 2;
    while (scan < src.length && /\s/.test(src[scan])) scan++;
    const tblStart = scan;
    while (scan < src.length && /\w/.test(src[scan])) scan++;
    const tableName = src.slice(tblStart, scan);
    if (!idxName || !tableName) { pos = scan; continue; }
    const t = tables.get(tableName) ?? { columns: new Map(), indexes: new Map() };
    t.indexes.set(idxName, { declared: true });
    tables.set(tableName, t);
    pos = scan;
  }
}

// ---- Diff ----

function diff(schemaTables, sqlTables) {
  const drifts = [];
  const allNames = new Set([...schemaTables.keys(), ...sqlTables.keys()]);

  for (const tableName of allNames) {
    const inSchema = schemaTables.get(tableName);
    const inSql = sqlTables.get(tableName);

    if (inSchema && !inSql) {
      drifts.push({ kind: "TABLE_IN_SCHEMA_NO_SQL", table: tableName, detail: `drizzle 声明 ${tableName},SQL 没建` });
      continue;
    }
    if (!inSchema && inSql) {
      drifts.push({ kind: "TABLE_IN_SQL_NO_SCHEMA", table: tableName, detail: `${tableName} 在 SQL 建了,schema 没声明` });
      continue;
    }
    if (!inSchema || !inSql) continue;

    const cols = new Set([...inSchema.columns.keys(), ...inSql.columns.keys()]);
    for (const colName of cols) {
      const sc = inSchema.columns.get(colName);
      const qc = inSql.columns.get(colName);
      if (sc && !qc) drifts.push({ kind: "COL_IN_SCHEMA_NO_SQL", table: tableName, detail: `${tableName}.${colName} 在 schema 声明,SQL 没建` });
      else if (!sc && qc) drifts.push({ kind: "COL_IN_SQL_NO_SCHEMA", table: tableName, detail: `${tableName}.${colName} 在 SQL 建了,schema 没声明` });
      else if (sc && qc && sc.normalized !== qc.normalized) drifts.push({ kind: "COL_TYPE_MISMATCH", table: tableName, detail: `${tableName}.${colName} 类型不一致:schema=${sc.rawType} ↔ SQL=${qc.rawType}` });
    }

    const idxs = new Set([...inSchema.indexes.keys(), ...inSql.indexes.keys()]);
    for (const idxName of idxs) {
      const inSchemaIdx = inSchema.indexes.has(idxName);
      const inSqlIdx = inSql.indexes.has(idxName);
      if (inSchemaIdx && !inSqlIdx) drifts.push({ kind: "INDEX_IN_SCHEMA_NO_SQL", table: tableName, detail: `索引 ${idxName}(${tableName})在 schema 声明,SQL 没建` });
      else if (!inSchemaIdx && inSqlIdx) drifts.push({ kind: "INDEX_IN_SQL_NO_SCHEMA", table: tableName, detail: `索引 ${idxName}(${tableName})在 SQL 建了,schema 没声明` });
    }
  }
  return drifts;
}

function report(drifts) {
  if (drifts.length === 0) {
    console.log("✓ schema 与迁移文件一致(无漂移)");
    return;
  }
  console.error(`✗ 发现 ${drifts.length} 处 schema / SQL 漂移:\n`);
  const byKind = new Map();
  for (const d of drifts) {
    const list = byKind.get(d.kind) ?? [];
    list.push(d);
    byKind.set(d.kind, list);
  }
  for (const [kind, list] of byKind) {
    console.error(`[${kind}] (${list.length})`);
    for (const d of list) console.error(`  · ${d.detail}`);
    console.error("");
  }
  console.error("修复指引:");
  console.error("  · TABLE_IN_SCHEMA_NO_SQL   → 新表 schema 声明了但没 CREATE TABLE,加新迁移");
  console.error("  · TABLE_IN_SQL_NO_SCHEMA   → SQL 建了但 schema 没声明(可能是遗留表,补 drizzle 或删 SQL)");
  console.error("  · COL_IN_SCHEMA_NO_SQL     → 列只在 schema 声明,运行时不会建,加新迁移 ALTER TABLE");
  console.error("  · COL_IN_SQL_NO_SCHEMA     → 列只在 SQL 建,schema 没声明,新增列时易漏对齐");
  console.error("  · COL_TYPE_MISMATCH        → 类型不一致,改一边对齐另一边的精度/范围");
  console.error("  · INDEX_IN_SCHEMA_NO_SQL   → 索引只在 schema 声明,运行时 PG 不会建,会慢");
  console.error("  · INDEX_IN_SQL_NO_SCHEMA   → 索引在 SQL 里有,但 schema 没声明,新增时易漏");
}

function main() {
  const schemaSrc = readFileSync(SCHEMA_PATH, "utf8");
  const schemaTables = parseSchema(schemaSrc);
  const sqlTables = parseSqlMigrations(MIGRATIONS_DIR);

  console.error(`解析到 ${schemaTables.size} 张 schema 表 / ${sqlTables.size} 张 SQL 表`);
  const drifts = diff(schemaTables, sqlTables);
  report(drifts);
  process.exit(drifts.length === 0 ? 0 : 1);
}

main();
