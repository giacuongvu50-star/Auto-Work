import {afterEach,expect,it} from 'vitest';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ContentHistory} from './contentHistory';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs)rmSync(dir,{recursive:true,force:true});dirs.length=0;});
const copy={id:'v',title:'原稿',body:'正文',hashtags:['开发']};
const content={id:'c',variants:[copy]} as never;
function fixture(){const dir=mkdtempSync(join(tmpdir(),'gravity-copy-history-'));dirs.push(dir);const file=join(dir,'history.json');return {file,history:new ContentHistory(file)};}
it('修改前保存原文，重开可读且工作空间隔离；重试不会重复保存',()=>{
 const {history,file}=fixture();const next=[{...copy,body:'新正文'}];history.capture('profile',content,next);history.capture('profile',content,next);
 expect(new ContentHistory(file).list('profile','c')).toMatchObject([{title:'原稿',body:'正文',hashtags:['开发'],variantId:'v'}]);
 expect(history.list('other','c')).toEqual([]);expect(history.list('profile','other')).toEqual([]);
});
it('每个方案只保留最近20次，素材绑定变动不会增加文案版本',()=>{
 const {history}=fixture();history.capture('profile',content,[{...copy,coverAssetId:'asset'}]);expect(history.list('profile','c')).toEqual([]);
 for(let i=0;i<25;i++)history.capture('profile',{id:'c',variants:[{...copy,body:`版本${i}`}]} as never,[{...copy,body:`版本${i+1}`}]);
 expect(history.list('profile','c')).toHaveLength(20);expect(history.list('profile','c')[0].body).toBe('版本24');expect(history.list('profile','c').at(-1)?.body).toBe('版本5');
});
it('损坏记录不会被新的保存静默覆盖',()=>{const {history,file}=fixture();writeFileSync(file,'invalid');expect(()=>history.capture('p',content,[{...copy,body:'新'}])).toThrow();});
it('重新生成改了内容ID后仍可在同一任务找回此前文案，其他任务不能读取',()=>{
 const {history}=fixture();history.capture('p',{id:'old-content',taskId:'t',variants:[copy]} as never,[],'regenerate');
 expect(history.list('p','new-content','t')).toMatchObject([{body:'正文',contentId:'old-content',reason:'regenerate'}]);
 expect(history.list('p','new-content','other-task')).toEqual([]);
});
