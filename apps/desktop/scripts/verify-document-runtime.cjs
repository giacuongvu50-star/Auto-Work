const { createRequire } = require('node:module');
const { readFileSync, realpathSync, statSync } = require('node:fs');
const { join, dirname, relative, isAbsolute, sep } = require('node:path');

/** 从安装包自身解析，拒绝意外回退到开发目录的依赖。 */
function verifyDocumentRuntime(app, platform, arch) {
  const root = realpathSync(app);
  const file = path => {
    const actual = realpathSync(path), rel = relative(root, actual);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || !statSync(actual).isFile() || !statSync(actual).size) throw Error('文档运行依赖不在安装包内：' + path);
    return actual;
  };
  for (const name of ['document-text-worker.cjs', 'document-pages-worker.cjs']) file(join(app, 'out', 'main', name));
  const fromApp = createRequire(join(app, 'package.json'));
  const office = file(fromApp.resolve('officeparser')), fromOffice = createRequire(office);
  const pdf = file(fromOffice.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const pdfRoot = dirname(dirname(dirname(pdf)));
  file(join(pdfRoot, 'legacy', 'build', 'pdf.worker.mjs'));
  file(join(pdfRoot, 'standard_fonts', 'FoxitSerif.pfb'));
  file(join(pdfRoot, 'cmaps', 'UniGB-UTF16-H.bcmap'));
  const canvas = file(fromOffice.resolve('@napi-rs/canvas'));
  if (platform === 'win32') {
    if (!['x64', 'arm64'].includes(arch)) throw Error('文档渲染不支持此 Windows 架构：' + arch);
    const native = file(createRequire(canvas).resolve(`@napi-rs/canvas-win32-${arch}-msvc`));
    const bytes = readFileSync(native);
    const offset = bytes.length >= 64 ? bytes.readUInt32LE(60) : -1;
    if (bytes.toString('ascii',0,2) !== 'MZ' || offset < 64 || offset + 6 > bytes.length || bytes.toString('ascii',offset,offset+4) !== 'PE\0\0' || bytes.readUInt16LE(offset+4) !== (arch === 'x64' ? 0x8664 : 0xaa64)) throw Error('Windows 文档渲染模块架构不匹配');
  }
}
module.exports = { verifyDocumentRuntime };
