// Electron utility 进程的 IPC 会保持事件循环；命令完成后显式刷新输出并退出。
// 入口固定，禁止由用户指定模块、命令或执行脚本。
const { pathToFileURL } = require('node:url');
const { join, dirname } = require('node:path');
if (process.argv[2] !== 'capture-browser-scenario' || process.argv[4] !== '--format' || process.argv[5] !== 'json' || process.argv.length !== 6) {
  process.stderr.write('不支持的 REA 请求');
  process.exit(1);
}
const cli = join(dirname(require.resolve('rea-agents/package.json')), 'scripts', 'rea.mjs');
import(pathToFileURL(cli).href).then(() => {
  process.stdout.write('', () => process.exit(Number(process.exitCode ?? 0)));
}).catch(error => {
  process.stderr.write(String(error), () => process.exit(1));
});
