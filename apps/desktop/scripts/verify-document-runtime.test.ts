import {afterEach,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
const {verifyDocumentRuntime}=createRequire(import.meta.url)('./verify-document-runtime.cjs');
const dirs:string[]=[];afterEach(()=>dirs.splice(0).forEach(d=>rmSync(d,{recursive:true,force:true})));
function fixture(arch:'x64'|'arm64'){
 const app=mkdtempSync(join(tmpdir(),'文档 Windows 空格-'));dirs.push(app);
 const put=(p:string,v:string|Buffer)=>{mkdirSync(dirname(join(app,p)),{recursive:true});writeFileSync(join(app,p),v);};
 put('package.json','{}');for(const name of ['document-text-worker','document-pages-worker'])put(`out/main/${name}.cjs`,'worker');
 for(const name of ['officeparser','@napi-rs/canvas']){put(`node_modules/${name}/package.json`,JSON.stringify({main:'index.js'}));put(`node_modules/${name}/index.js`,'module.exports={}');}
 for(const p of ['legacy/build/pdf.mjs','legacy/build/pdf.worker.mjs','standard_fonts/FoxitSerif.pfb','cmaps/UniGB-UTF16-H.bcmap'])put('node_modules/pdfjs-dist/'+p,'fixture');
 const native=`node_modules/@napi-rs/canvas-win32-${arch}-msvc`;put(native+'/package.json',JSON.stringify({main:'canvas.node'}));const bytes=Buffer.alloc(256);bytes.write('MZ');bytes.writeUInt32LE(128,60);bytes.write('PE\0\0',128);bytes.writeUInt16LE(arch==='x64'?0x8664:0xaa64,132);put(native+'/canvas.node',bytes);
 return{app,put,native};
}
it.each(['x64','arm64'] as const)('中文空格安装目录核对 %s 原生依赖和字体资源',arch=>{const f=fixture(arch);expect(()=>verifyDocumentRuntime(f.app,'win32',arch)).not.toThrow();});
it('缺少文档 worker 或 PDF 字体阻止出包',()=>{const f=fixture('x64');rmSync(join(f.app,'out/main/document-pages-worker.cjs'));expect(()=>verifyDocumentRuntime(f.app,'win32','x64')).toThrow();const g=fixture('x64');rmSync(join(g.app,'node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb'));expect(()=>verifyDocumentRuntime(g.app,'win32','x64')).toThrow();});
it('拒绝误打包为其他架构的 Windows canvas',()=>{const f=fixture('arm64');const bytes=Buffer.alloc(256);bytes.write('MZ');bytes.writeUInt32LE(128,60);bytes.write('PE\0\0',128);bytes.writeUInt16LE(0x8664,132);f.put(f.native+'/canvas.node',bytes);expect(()=>verifyDocumentRuntime(f.app,'win32','arm64')).toThrow('架构不匹配');});
