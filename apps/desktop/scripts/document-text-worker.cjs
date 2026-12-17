// 独立线程解析，主进程可在超时后终止；不执行宏、不启用 OCR。
const { parentPort, workerData } = require('node:worker_threads');
const { OfficeParser, OfficeGenerator } = require('officeparser');
(async () => {
  const ast = await OfficeParser.parseOffice(Buffer.from(workerData.bytes), {
    fileType: workerData.ext, ocr: false, extractAttachments: false,
    ignoreNotes: true, ignoreComments: true, ignoreSlideMasters: true,
    decompressionLimits: { maxUncompressedBytes: 100 * 1024 * 1024, maxZipEntries: 3000, maxXmlElements: 300000 },
  });
  const pages = ast.content.filter(node => node.type === 'slide' || node.type === 'page');
  const warnings = workerData.ext === 'pptx' ? ['空白或纯图片页面可能没有可提取文字，请对照原演示稿核对'] : [];
  let text = '';
  if (pages.length) {
    for (const [index, page] of pages.entries()) {
      const result = await OfficeGenerator.generate({ ...ast, content: [page], auxiliary: {} }, 'text');
      const body = String(result.value).trim();
      const number = page.metadata?.slideNumber ?? page.metadata?.pageNumber ?? index + 1;
      text += `第 ${number} 页\n${body || '［本页未提取到文字，可能是图片或空白页］'}\n\n`;
      if (!body) warnings.push(`第 ${number} 页未提取到文字`);
      if (text.length > 80000) { warnings.push('正文超过 80,000 字，已截断；后续内容未读取'); break; }
    }
  } else {
    text = String((await ast.to('text')).value).trim();
  }
  if (ast.warnings.length) warnings.push('部分文档元素未能完整提取，请对照原文件核对');
  if (text.length > 80000 && !warnings.some(w => w.includes('截断'))) warnings.push('正文超过 80,000 字，已截断');
  parentPort.postMessage({ text: text.slice(0, 80000), warnings: warnings.length > 20 ? [...warnings.slice(0, 20), '还有其他页面未能提取，请对照原文件核对'] : warnings });
})().catch(() => parentPort.postMessage({ error: '无法读取文档，请确认文件未损坏或加密；可另存为 PPTX、DOCX 或文字版 PDF 后重试。' }));
