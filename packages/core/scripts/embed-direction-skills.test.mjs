import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

for (const kind of ['image', 'video']) {
  test(`${kind} skill supports Chinese/space/# paths and CRLF while rejecting stale bundles`, () => {
    const root = mkdtempSync(join(tmpdir(), 'gravity 技能 #1 '));
    try {
      const scriptName = `embed-${kind}-direction-skill.mjs`;
      const source = join(root, 'src', 'prompts', `gravity-${kind}-direction`);
      mkdirSync(join(root, 'scripts'), { recursive: true });
      cpSync(new URL(scriptName, import.meta.url), join(root, 'scripts', scriptName));
      cpSync(new URL(`../src/prompts/gravity-${kind}-direction/`, import.meta.url), source, { recursive: true });
      const output = join(source, 'skillContent.generated.ts');
      const expected = readFileSync(output, 'utf8').replace(/\r\n/g, '\n');
      const reference = kind === 'image' ? 'portrait' : 'continuity';
      for (const file of ['SKILL.md', `references/${reference}.md`, 'skillContent.generated.ts']) {
        const target = join(source, file);
        writeFileSync(target, readFileSync(target, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
      }
      const run = (...args) => execFileSync(process.execPath, [join(root, 'scripts', scriptName), ...args], { cwd: tmpdir(), stdio: 'pipe' });
      run('--check');
      run();
      assert.equal(readFileSync(output, 'utf8'), expected);
      writeFileSync(join(source, 'SKILL.md'), readFileSync(join(source, 'SKILL.md'), 'utf8') + '\r\nChanged source.\r\n');
      assert.throws(() => run('--check'), /skill bundle is stale/);
      run();
      run('--check');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
