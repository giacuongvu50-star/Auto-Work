import { writeFileSync, unlinkSync, accessSync } from 'node:fs';

export type Gate = 'brief' | 'image' | 'video';
export function gatePaused(accountFile:string, gate:Gate):boolean {
  try { accessSync(accountFile + '.' + gate + '.paused'); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code==='ENOENT') return false; throw error; }
}
export function setGate(accountFile:string,gate:Gate,paused:boolean) {
  accessSync(accountFile);
  const path=accountFile+'.'+gate+'.paused';
  if(paused) writeFileSync(path,'paused\n',{mode:0o600});
  else { try { unlinkSync(path); } catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; } }
}
export function assertSubmissionAllowed(accountFile:string,kind:'image'|'video'){
  if(gatePaused(accountFile,'brief') || gatePaused(accountFile,kind))
    throw Error('管理员已暂停本机'+(kind==='image'?'图片':'视频')+'新提交，请在恢复后重试');
}
