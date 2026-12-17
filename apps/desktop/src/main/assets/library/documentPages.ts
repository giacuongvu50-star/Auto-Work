import { access, mkdir, mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join, extname, win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
const execute = promisify(execFile);
export interface DocumentPage {number:number;filePath:string}

export function officeRendererCandidates(platform: string, env: NodeJS.ProcessEnv): string[] {
  const windowsRoots=[env.ProgramW6432,env.ProgramFiles??'C:\\Program Files',env['ProgramFiles(x86)']??'C:\\Program Files (x86)'];
  return [...new Set([env.GRAVITY_LIBREOFFICE_PATH,
    ...(platform==='darwin'?['/Applications/LibreOffice.app/Contents/MacOS/soffice']:
      platform==='win32'?windowsRoots.filter((root):root is string=>!!root).flatMap(root=>['soffice.com','soffice.exe'].map(name=>win32.join(root,'LibreOffice','program',name))):['/usr/bin/libreoffice','/usr/bin/soffice'])].filter((path):path is string=>!!path))];
}
export async function findOfficeRenderer():Promise<string> {
  const candidates=officeRendererCandidates(process.platform,process.env);
  for(const path of candidates)if(path){try{await access(path);return path;}catch{/* 继续检查标准位置 */}}
  throw Error('PPT 页面转换需要 LibreOffice。请安装后重试，或把 PPT 导出为 PDF，再导入素材库。文字引用仍可使用。');
}

export async function renderDocumentPages(source:string,dir:string,workerPath:string):Promise<DocumentPage[]> {
  const extension=extname(source).toLowerCase();
  if(!['.pptx','.pdf'].includes(extension))throw Error('页面预览支持 PPTX 和 PDF；其他文档可作为内容依据。');
  if((await stat(source)).size>30*1024*1024)throw Error('文档超过 30 MB，请拆分后重试。');
  await mkdir(dir,{recursive:true});
  const temp=await mkdtemp(join(tmpdir(),'gravity-document-pages-'));
  try {
    let pdf=source;
    if(extension==='.pptx'){
      const executable=await findOfficeRenderer();
      const profile=join(temp,'profile');await mkdir(join(profile,'user'),{recursive:true});
      await writeFile(join(profile,'user','registrymodifications.xcu'),'<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item></oor:items>');
      const env={...process.env};
      if(process.platform==='darwin'){
        const fonts=join(temp,'fonts.conf');
        await writeFile(fonts,'<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><dir>/System/Library/Fonts</dir><dir>/Library/Fonts</dir><dir>~/Library/Fonts</dir><dir>/Applications/LibreOffice.app/Contents/Resources/fonts/truetype</dir><cachedir>'+temp.replaceAll('&','&amp;').replaceAll('<','&lt;')+'/font-cache</cachedir></fontconfig>');
        env.FONTCONFIG_FILE=fonts;
      }
      // 固定文件名避免将用户文件名解释为参数；独立配置不接管用户的 Office 会话。
      await writeFile(join(temp,'source.pptx'),await readFile(source));
      try {await execute(executable,[`-env:UserInstallation=${pathToFileURL(profile).href}`,'--headless','--norestore','--nodefault','--convert-to','pdf:impress_pdf_Export','--outdir',temp,join(temp,'source.pptx')],{env,timeout:90000,killSignal:'SIGKILL',maxBuffer:1024*1024,windowsHide:true});}
      catch {throw Error('PPT 转换失败或超时，请检查文件是否加密，或导出为 PDF 后重新导入。');}
      pdf=join(temp,'source.pdf');
      try{await access(pdf);}catch{throw Error('PPT 未能生成页面，请用办公软件另存为 PPTX 或 PDF 后重试。');}
    }
    return await new Promise<DocumentPage[]>((resolve,reject)=>{
      const worker=new Worker(workerPath,{workerData:{pdf,dir},resourceLimits:{maxOldGenerationSizeMb:512}});
      let settled=false;
      const finish=(error?:Error,pages:DocumentPage[]=[])=>{
        if(settled)return;settled=true;clearTimeout(timer);
        // Windows 上必须等 worker 释放 PDF 文件句柄，再清理临时目录。
        void worker.terminate().then(()=>error?reject(error):resolve(pages),()=>reject(error??Error('页面渲染清理失败，请重试。')));
      };
      const timer=setTimeout(()=>finish(Error('页面渲染超时，请拆分文档后重试。')),90000);
      worker.once('message',(result:{pages?:DocumentPage[];error?:string})=>finish(result.error?Error(result.error):undefined,result.pages));
      worker.once('error',()=>finish(Error('页面渲染失败，请导出为 PDF 后重试。')));
      worker.once('exit',()=>finish(Error('页面渲染已中断，请重试。')));
    });
  } finally {await rm(temp,{recursive:true,force:true});}
}
