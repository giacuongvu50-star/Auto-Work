const { cpSync, existsSync, rmSync } = require('node:fs');
const { verifyDocumentRuntime } = require('./verify-document-runtime.cjs');
const { verifyReaRuntime } = require('./verify-rea-runtime.cjs');
const { dirname, join, basename } = require('node:path');
// pnpm hoisted 模式下 builder 会漏掉 REA 的隔离版本（如 plist 5 与宿主的 plist 3）。
// 保留包管理器已解析的嵌套目录，避免用宿主版本替换 REA 的运行依赖。
module.exports = async function bundleReaDependencies(context) {
  const source = join(dirname(require.resolve('rea-agents/package.json')), 'node_modules');
  const app = context.electronPlatformName === 'darwin'
    ? join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources', 'app')
    : join(context.appOutDir, 'resources', 'app');
  const target = join(app, 'node_modules', 'rea-agents', 'node_modules');
  // CLI 由固定入口启动，不分发 pnpm 指向开发机的 .bin 软链接。
  rmSync(join(target, '.bin'), { recursive: true, force: true });
  if (existsSync(source)) cpSync(source, target, { recursive: true, dereference: true, filter: path => basename(path) !== '.bin' });
  verifyReaRuntime(app, context.electronPlatformName);
  const arch = typeof context.arch === 'string' ? context.arch : require('builder-util').Arch[context.arch];
  verifyDocumentRuntime(app, context.electronPlatformName, arch);
};
