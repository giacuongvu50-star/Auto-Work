import { expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { findReaBrowser, reaVideoTimes, reaVideoScenario, saveReaFrames } from './reaVideoCapture';
const dirs:string[]=[];
afterEach(()=>dirs.splice(0).forEach(p=>rmSync(p,{recursive:true,force:true})));
function fixture(){const dir=mkdtempSync(join(tmpdir(),'gravity-rea-test-'));dirs.push(dir);const bytes=Buffer.from('89504e470d0a1a0a','hex');const raw={operation:'capture_browser_scenario',evidence_id:'ev_test',normalized_result:{steps:[{step_id:'frame-0',status:'completed',artifacts:{screenshot:{state:'captured',value:{media_type:'image/png',data_base64:bytes.toString('base64'),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}},dom:{state:'captured',value:{text:'<canvas data-frame="0" data-time="1.5"></canvas>'}}}}]}};return {dir,raw};}
it('只构造受控播放器动作，Windows 支持 Edge 且不使用 shell',()=>{
 const browser=findReaBrowser('win32',{LOCALAPPDATA:'C:\\Users\\test user\\AppData\\Local'},p=>String(p).endsWith('msedge.exe'));
 expect(browser).toContain('Microsoft\\Edge');
 const scenario=reaVideoScenario('http://127.0.0.1:1234/token',browser,[0,1]);expect(scenario.browser.mode).toBe('launch');expect(scenario.actions.map(a=>a.action)).toEqual(['click','wait_for','click','wait_for']);
 expect(()=>findReaBrowser('darwin',{},()=>false)).toThrow('未找到');expect(()=>reaVideoTimes(301)).toThrow('5分钟');
});
it('只接受对应时间点的完整截图并保留原始证据',()=>{const {dir,raw}=fixture();const text=JSON.stringify(raw);const result=saveReaFrames(text,[1.5],dir,'hash');expect(result.frames[0].time).toBe(1.5);expect(readFileSync(result.evidence.recordPath,'utf8')).toBe(text);});
it('拒绝部分采样、篡改截图和错误时间点',()=>{const {dir,raw}=fixture();expect(()=>saveReaFrames(JSON.stringify(raw),[1.5,2],dir,'hash')).toThrow('第 2');expect(()=>saveReaFrames(JSON.stringify(raw),[2],dir,'hash')).toThrow('时间');raw.normalized_result.steps[0].artifacts.screenshot.value.sha256='bad';expect(()=>saveReaFrames(JSON.stringify(raw),[1.5],dir,'hash')).toThrow('校验');expect(()=>saveReaFrames('{}',[1.5],dir,'hash')).toThrow('未完成');});

it('只密集读取用户选定片段，不越过边界',()=>{
 const times=reaVideoTimes(30,{start:12,end:18});expect(times).toHaveLength(12);expect(times[0]).toBe(12);expect(times.at(-1)).toBeLessThan(18);
 expect(()=>reaVideoTimes(5,{start:4,end:6})).toThrow();expect(()=>reaVideoTimes(20,{start:3,end:4})).toThrow();
});

it.each(['ProgramFiles','ProgramW6432','LOCALAPPDATA'])('Windows %s 支持混合大小写变量和中文空格安装路径',key=>{
 const root=String.raw`D:\用户\张 三\程序`,browser=root+String.raw`\Microsoft\Edge\Application\msedge.exe`;
 expect(findReaBrowser('win32',{[key]:root},path=>path===browser)).toBe(browser);
});
