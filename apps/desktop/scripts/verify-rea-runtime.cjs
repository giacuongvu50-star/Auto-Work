const { existsSync, readFileSync, statSync, openSync, readSync, closeSync } = require('node:fs');
const { dirname, join } = require('node:path');

function requireFile(path) {
  if (!existsSync(path) || !statSync(path).isFile() || !statSync(path).size) throw Error('安装包缺少运行文件：' + path);
}
function requireWindowsBinary(path) {
  requireFile(path);
  const fd = openSync(path, 'r'), header = Buffer.alloc(2);
  try { readSync(fd, header, 0, 2, 0); } finally { closeSync(fd); }
  if (header.toString('ascii') !== 'MZ') throw Error('Windows 运行文件格式无效：' + path);
}
/** 在打包目录中解析依赖，不能误用开发机上的同名包。 */
function verifyReaRuntime(app, platform) {
  const rea = join(app, 'node_modules', 'rea-agents');
  requireFile(join(app, 'out', 'main', 'rea-video-worker.cjs'));
  requireFile(join(rea, 'scripts', 'rea.mjs'));
  const meta = JSON.parse(readFileSync(join(rea, 'package.json'), 'utf8'));
  if (meta.version !== '6.5.0') throw Error('REA 版本与内置观察协议不一致');
  // plist 5 为 import-only，不能使用 CommonJS require.resolve 验证其入口。
  // 这两个冲突依赖必须在 REA 的隔离目录中，不能回退到宿主的其他版本。
  for (const name of ['plist', 'playwright-core']) {
    const path = join(rea, 'node_modules', name, 'package.json');
    requireFile(path);
    const dep = JSON.parse(readFileSync(path, 'utf8'));
    if (dep.name !== name || dep.version !== meta.dependencies[name]) throw Error('REA 运行依赖版本不匹配：' + name);
    const entry = name === 'plist' ? 'dist/index.js' : 'index.mjs';
    requireFile(join(dirname(path), entry));
  }
  if (platform === 'win32') {
    requireWindowsBinary(join(dirname(app), 'ffmpeg', 'ffmpeg.exe'));
    requireWindowsBinary(join(dirname(app), 'native-host', 'gravity-collector.exe'));
  }
}
module.exports = { verifyReaRuntime };
