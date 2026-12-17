import {test} from 'node:test';
import assert from 'node:assert/strict';
import {notifyBackupFailure} from '../deploy/database/notify-backup-failure.mjs';
test('独立备份通知限制 HTTPS、禁止重定向，失败显式上报',async()=>{
 let calls=0;
 const send=async(url,opts)=>{calls++;assert.equal(url.hostname,'ops.example.com');assert.equal(opts.redirect,'error');assert.equal(JSON.parse(opts.body).event,'gravity.backup.failed');return {ok:true};};
 await assert.rejects(notifyBackupFailure({BACKUP_ALERT_URL:'http://ops.example.com'},send));assert.equal(calls,0);
 await notifyBackupFailure({BACKUP_ALERT_URL:'https://ops.example.com'},send);assert.equal(calls,1);
 await assert.rejects(notifyBackupFailure({BACKUP_ALERT_URL:'https://ops.example.com'},async()=>({ok:false})));
});
