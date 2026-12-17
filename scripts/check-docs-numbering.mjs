#!/usr/bin/env node
/**
 * docs 取号查重 —— 防止再撞出第 6 组同号文档(issue #335)。
 *
 * 背景:`docs/` 的数字前缀没有分配机制,谁新建谁随手取,已经撞了 5 组
 * (05 / 17 / 18 / 28 / 29)—— 每组是**两份不同文档共用一个号**,不是
 * 同一文件的两个版本。撞号的代价不是「看着乱」:`docs/28`、`docs/29`
 * 这类号出现在**代码注释**里,事后换号就得连代码一起动。
 *
 * 用法:`pnpm check:docs-numbering`(在仓库根)
 * 退出码:0 = 无冲突;1 = 有冲突(并打印冲突组与建议空号)
 *
 * ## 判重规则
 *
 * 只看 `docs/` **顶层的 `NN-*.md` 文件**。两种同号不算冲突:
 *
 *   1. **目录** —— `26-eval-appendix/` 与 `26-real-video-model-evaluation.md`
 *      同号,但前者是后者的附录,不是另一份文档;
 *   2. **伴生文件** —— 名字以同组主文件的名字为前缀,如
 *      `31-marketplace-feasibility.md` + `31-marketplace-feasibility-report.md`
 *      (后者是前者这一 spec 的产出物,预留了这个名字)。
 *
 * 换句话说:同号的几份里,除最短的那个「主文件」外,其余**必须**以它开头。
 * `05-协作流程.md` + `05-发布流程.md` 不满足 —— 两个名字谁也不以谁开头,
 * 那才是真冲突。
 *
 * 这也是为什么不用 `git ls-tree | grep -oE '^docs/[0-9]+' | sort | uniq -d`
 * 一条命令了事:那条命令会把上面两种**合法的**同号一起报出来。
 */

import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = path.resolve(__dirname, "../docs");

/** 数到多少号就够用来提示「下一个空号」。取号没有上限,只是为了别打印 200 个数字 */
const SUGGEST_SCAN_LIMIT = 60;

const entries = readdirSync(DOCS_DIR);

/**
 * `2026-09-15-正文段落与回读校验.md` 这类**日期前缀**是另一套命名
 * (哪天做的就直接写在名字里),不占号,天然也不参与查重。
 * 不排掉它的话,11 份文档会被当成共用「2026」号 —— 第一次跑就报了这 11 条假冲突。
 */
const DATE_PREFIXED = /^\d{4}-\d{2}-\d{2}-/;

// 只认顶层文件:目录(26-eval-appendix/)不参与,理由见文件头
const docs = [];
for (const name of entries) {
  if (name.startsWith(".")) continue;
  if (DATE_PREFIXED.test(name)) continue;
  if (!/^\d{1,3}-.+\.md$/.test(name)) continue;
  if (!statSync(path.join(DOCS_DIR, name)).isFile()) continue;
  docs.push(name);
}

/** 号 → 该号下的全部文件名 */
const byNumber = new Map();
for (const name of docs) {
  const num = name.match(/^(\d+)-/)[1];
  if (!byNumber.has(num)) byNumber.set(num, []);
  byNumber.get(num).push(name);
}

const conflicts = [];
for (const [num, names] of byNumber) {
  if (names.length < 2) continue;
  // 主文件 = 名字最短的那个;其余必须都是它的伴生(以它开头)
  const primary = names.reduce((a, b) => (a.length <= b.length ? a : b));
  const strangers = names.filter(
    (n) => n !== primary && !n.startsWith(primary.replace(/\.md$/, "")),
  );
  if (strangers.length > 0) conflicts.push({ num, names, primary, strangers });
}

if (conflicts.length === 0) {
  console.log(`✓ docs 取号无冲突(共 ${docs.length} 份带号文档,${byNumber.size} 个号)`);
  process.exit(0);
}

// ---- 有冲突:打印冲突组 + 建议空号(取号规则见 CONTRIBUTING.md) ----

const used = new Set([...byNumber.keys()].map((n) => Number(n)));
const free = [];
for (let i = 1; i <= SUGGEST_SCAN_LIMIT && free.length < 8; i++) {
  if (!used.has(i)) free.push(i);
}

console.error(`✗ docs 取号冲突 ${conflicts.length} 组:\n`);
for (const { num, names, primary, strangers } of conflicts) {
  console.error(`  docs/${num} —— ${names.length} 份文档共用一个号:`);
  for (const n of names) {
    console.error(`    ${n === primary ? "  " : "⚠️"} docs/${n}${n === primary ? "(主文件)" : "  ← 要换号"}`);
  }
  console.error("");
}
console.error(`  建议空号:${free.length > 0 ? free.join(" / ") : "(低号段已满,从更大的号往后取)"}`);
console.error("  换号时记得同步全仓引用(含代码注释):git grep 'docs/<旧号>-'");
console.error("  规则见 CONTRIBUTING.md「docs 取号」一节。\n");
process.exit(1);
