const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync, writeFileSync } = require('node:fs');
const { join, dirname } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
// 使用文档解析器的依赖树，开发及安装包采用同一解析路径。
const req = createRequire(require.resolve('officeparser'));
(async () => {
  const pdfModule = req.resolve('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfRoot = dirname(dirname(dirname(pdfModule)));
  const { createCanvas } = req('@napi-rs/canvas');
  const pdfjs = await import(pathToFileURL(pdfModule).href);
  const loading = pdfjs.getDocument({data:new Uint8Array(readFileSync(workerData.pdf)),isEvalSupported:false,
    useSystemFonts:true,standardFontDataUrl:join(pdfRoot,'standard_fonts')+'/',cMapUrl:join(pdfRoot,'cmaps')+'/',cMapPacked:true});
  const doc = await loading.promise;
  try {
    if(doc.numPages>40)throw Error('文档超过 40 页，请拆分后再生成页面预览。');
    const pages=[];
    for(let number=1;number<=doc.numPages;number++){
      const page=await doc.getPage(number),size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:1600/Math.max(size.width,size.height)});
      const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      const filePath=join(workerData.dir,`page-${number}.png`);
      writeFileSync(filePath,canvas.toBuffer('image/png'));
      pages.push({number,filePath});page.cleanup();
    }
    parentPort.postMessage({pages});
  } finally {await doc.destroy();}
})().catch(error=>parentPort.postMessage({error:String(error.message||'页面渲染失败')}));
