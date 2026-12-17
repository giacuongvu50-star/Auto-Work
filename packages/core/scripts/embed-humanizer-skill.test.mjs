import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("中文含空格路径及 Windows CRLF 原文生成相同提示词", () => {
  const root = mkdtempSync(join(tmpdir(), "gravity 文案 "));
  try {
    const scripts = join(root, "scripts");
    const source = join(root, "src", "prompts", "humanizer-zh");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(source, { recursive: true });
    const script = join(scripts, "embed-humanizer-skill.mjs");
    copyFileSync(new URL("./embed-humanizer-skill.mjs", import.meta.url), script);
    const text = readFileSync(new URL("../src/prompts/humanizer-zh/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const expected = readFileSync(new URL("../src/prompts/humanizer-zh/skillContent.generated.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    for (const newline of ["\n", "\r\n"]) {
      writeFileSync(join(source, "SKILL.md"), text.replace(/\n/g, newline));
      execFileSync(process.execPath, [script], { cwd: root });
      assert.equal(readFileSync(join(source, "skillContent.generated.ts"), "utf8"), expected);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
