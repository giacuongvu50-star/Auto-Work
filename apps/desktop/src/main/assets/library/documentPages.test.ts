import { it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {loadImage,createCanvas}=createRequire(require.resolve('officeparser'))('@napi-rs/canvas');
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { renderDocumentPages, findOfficeRenderer, officeRendererCandidates } from './documentPages';
const officeAvailable=await findOfficeRenderer().then(()=>true,()=>false);
const worker=resolve('apps/desktop/scripts/document-pages-worker.cjs');
const fixture=(ext:string)=>resolve(`apps/desktop/src/main/__fixtures__/documents/sample.${ext}`);
it('实际渲染 PDF 两页为 PNG，不只返回文本',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gravity-pages-test-'));
 try{const pages=await renderDocumentPages(fixture('pdf'),dir,worker);expect(pages.map(p=>p.number)).toEqual([1,2]);for(const p of pages)expect((await readFile(p.filePath)).subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));}
 finally{await rm(dir,{recursive:true,force:true});}
},30000);
it.skipIf(!officeAvailable)('实际转换 PPT 并保留三页（包括空白页）',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'gravity-ppt-pages-test-'));
 try{const pages=await renderDocumentPages(resolve('apps/desktop/src/main/__fixtures__/documents/render.pptx'),dir,worker);expect(pages.map(p=>p.number)).toEqual([1,2,3]);
   const image=await loadImage(pages[0].filePath),canvas=createCanvas(image.width,image.height),ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
   const pixels=ctx.getImageData(100,120,600,100).data;
   let ink=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<100&&pixels[i+1]<120&&pixels[i+2]<150)ink++;
   expect(ink).toBeGreaterThan(200); // 中文标题区域必须存在字形，不能只检查 PNG 文件签名。
}
 finally{await rm(dir,{recursive:true,force:true});}
},120000);

it('Windows 按实际目录寻找控制台和桌面版 Office，不拼入 macOS 路径',()=>{
 const paths=officeRendererCandidates('win32',{ProgramW6432:'D:\\应用程序',ProgramFiles:'C:\\Program Files',GRAVITY_LIBREOFFICE_PATH:'E:\\工具\\soffice.exe'});
 expect(paths[0]).toBe('E:\\工具\\soffice.exe');
 expect(paths).toContain('D:\\应用程序\\LibreOffice\\program\\soffice.com');
 expect(paths).toContain('C:\\Program Files\\LibreOffice\\program\\soffice.exe');
 expect(paths.some(p=>p.startsWith('/Applications'))).toBe(false);
});
