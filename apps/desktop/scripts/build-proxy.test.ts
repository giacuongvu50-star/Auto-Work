import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

it("打包下载器升级代理依赖后，真实 bootstrap 与 HTTP 转发仍兼容", () => {
  const require = createRequire(import.meta.url);
  const downloader = createRequire(require.resolve("app-builder-lib/package.json")).resolve("@electron/get");
  const code = `
    const http = require('node:http');
    const assert = require('node:assert/strict');
    const server = http.createServer((req, res) => res.end(req.url));
    server.listen(0, '127.0.0.1', () => {
      process.env.GLOBAL_AGENT_HTTP_PROXY = 'http://127.0.0.1:' + server.address().port;
      process.env.GLOBAL_AGENT_NO_PROXY = '';
      require(process.argv[1]).initializeProxy();
      assert.ok(global.GLOBAL_AGENT, '代理必须成功初始化，不能吞错回退');
      http.get('http://gravity-proxy-check.invalid/smoke', res => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          assert.equal(body, 'http://gravity-proxy-check.invalid/smoke');
          server.close();
          process.stdout.write('proxy-ok');
        });
      }).on('error', error => { console.error(error); process.exit(1); });
    });
  `;
  const output = execFileSync(process.execPath, ["-e", code, downloader], { encoding: "utf8", timeout: 10000 });
  expect(output).toContain("proxy-ok");
});
