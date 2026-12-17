import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const io = vi.hoisted(() => ({ run: vi.fn(), end: vi.fn(), read: vi.fn(() => '# native Windows OCR') }));
vi.mock('node:child_process', () => ({ execFile: io.run }));
vi.mock('node:fs', () => ({ readFileSync: io.read }));
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
beforeEach(() => { io.end.mockClear(); io.run.mockReset(); io.run.mockImplementation((_file, _args, _opts, callback) => { queueMicrotask(() => callback(null, '[]')); return { stdin: { on: vi.fn(), end: io.end } }; }); });
afterEach(() => { Object.defineProperty(process, 'platform', originalPlatform); vi.unstubAllEnvs(); });
import { containsGeneratedText, assertNoGeneratedText } from './imageTextInspection';
it('拦截英文、中文或有连续字母的乱码底图',()=>{
 for(const text of ['Generated requirements','Ranan sher inap pe','这是模型生成文字'])expect(containsGeneratedText([{text,confidence:0.8}])).toBe(true);
});
it('低置信噪点和单个图标不作为文字失败',()=>{
 expect(containsGeneratedText([{text:'ABC',confidence:0.1},{text:'+',confidence:0.9},{text:'口',confidence:0.9}])).toBe(false);
});
it('用户软件示意图中多行0.30置信度英文乱码不能漏检',()=>{
 const words=['Scope detillliionInterfao','Flad o lolfber','Plrdcvile /oto arg loletfnod','aoomtnt','swts leoldes','MIO','Aw farteovtbe','sodse ina betyodn','dao'];
 expect(containsGeneratedText(words.map(text=>({text,confidence:0.30000001192092896})))).toBe(true);
 expect(containsGeneratedText([{text:'ABC',confidence:0.3}])).toBe(false);
 expect(containsGeneratedText(words.map(text=>({text,confidence:0.1})))).toBe(false);
});
it('真实参考图不按无字底图规则误拦截',async()=>{
 await expect(assertNoGeneratedText(new Uint8Array(),true)).resolves.toBeUndefined();
});

it('Windows dispatches bundled OCR with stdin and no console',async()=>{
 Object.defineProperty(process,'platform',{value:'win32'});
 vi.stubEnv('SystemRoot','C:/Windows');
 await assertNoGeneratedText(new Uint8Array([1,2,3]),false);
 expect(io.run.mock.calls[0][0]).toBe(['C:', 'Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'].join(String.fromCharCode(92)));
 expect(io.run.mock.calls[0][1]).toContain('# native Windows OCR');
 expect(io.run.mock.calls[0][2]).toMatchObject({windowsHide:true,timeout:30000});
 expect(io.end).toHaveBeenCalledWith('AQID');
});
it('macOS keeps binary stdin for native Vision',async()=>{
 Object.defineProperty(process,'platform',{value:'darwin'});
 await assertNoGeneratedText(new Uint8Array([1,2,3]),false);
 expect(io.run.mock.calls[0][0]).toMatch(/image-text-check$/);
 expect(io.run.mock.calls[0][1]).toEqual([]);
 expect(io.end).toHaveBeenCalledWith(Buffer.from([1,2,3]));
});
it('Windows OCR text also prevents saving a text-heavy background',async()=>{
 Object.defineProperty(process,'platform',{value:'win32'});
 io.run.mockImplementation((_file,_args,_opts,callback)=>{queueMicrotask(()=>callback(null,JSON.stringify([{text:'Invalid words',confidence:1}])));return {stdin:{on:vi.fn(),end:io.end}};});
 await expect(assertNoGeneratedText(new Uint8Array([1]),false)).rejects.toThrow();
});
