import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

/** 独立于站点和数据库的告警入口；配置为支持 JSON webhook 的运维接收端。 */
export async function notifyBackupFailure(env=process.env, send=fetch) {
  const url=new URL(env.BACKUP_ALERT_URL??'');
  if(url.protocol!=='https:' || url.username || url.password)throw new Error('备份告警须配置 HTTPS 接收地址');
  const response=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15_000),headers:{'Content-Type':'application/json',...(env.BACKUP_ALERT_TOKEN?{Authorization:`Bearer ${env.BACKUP_ALERT_TOKEN}`}:{})},body:JSON.stringify({event:'gravity.backup.failed',service:'gravity-db-backup',occurredAt:new Date().toISOString(),message:'数据库备份失败，请检查备份服务日志及最近一次异地备份。'})});
  if(!response.ok)throw new Error('备份失败通知未送达');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{await notifyBackupFailure();console.log('备份失败通知已提交');}
  catch{console.error('备份失败通知未送达，请检查独立告警配置与服务状态');process.exitCode=1;}
}
