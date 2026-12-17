import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({request:vi.fn(),submitted:vi.fn()}));
vi.mock('../media/providers/minimaxTransport',()=>({platformMediaRequest:m.request}));
vi.mock('../media/usage/videoBilling',()=>({videoBillingScope:{getStore:()=>({key:'round:standalone',phase:'standalone',requestKey:'req-1'})}}));
import {createWanVideoProvider} from './wan';
import {WAN_CREATE_PATH,WAN_QUERY_PATH} from '../../../../../packages/core/src/providers/wan';
beforeEach(()=>{vi.clearAllMocks();const bytes=Buffer.alloc(16);bytes.write('ftyp',4);vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(bytes)));});
afterEach(()=>vi.unstubAllGlobals());
it('submits once and persists task ID before polling and downloads the actual result',async()=>{
 m.request.mockResolvedValueOnce(Response.json({task_id:'task-1'})).mockResolvedValueOnce(Response.json({task:{status:'succeeded',content:{url:'https://cdn.example/v.mp4'},duration:5,resolution:'480P'}}));
 const r=await createWanVideoProvider({pollIntervalMs:0,onSubmitted:m.submitted}).generate({prompt:'窗边的猫',modelId:'wan3.0-video',resolution:'480P',duration:5});
 expect(m.request.mock.calls[0][0]).toMatchObject({path:WAN_CREATE_PATH,requestKey:'req-1',body:{parameters:{resolution:'480P',duration:5}}});expect(m.request.mock.calls[0][4]).toBe('wan');expect(m.submitted).toHaveBeenCalledWith('task-1');expect(m.submitted.mock.invocationCallOrder[0]).toBeLessThan(m.request.mock.invocationCallOrder[1]!);expect(r).toMatchObject({taskId:'task-1',durationSec:5,resolution:'480P'});expect(r.buffer.length).toBe(16);
});
it('resumes a saved task without a second paid submission',async()=>{
 m.request.mockResolvedValueOnce(Response.json({task:{status:'succeeded',content:{url:'https://cdn.example/v.mp4'}}}));
 await createWanVideoProvider({resumeTaskId:'task-old',pollIntervalMs:0,onSubmitted:m.submitted}).generate({prompt:'猫'});
 expect(m.request).toHaveBeenCalledTimes(1);expect(m.request.mock.calls[0][0]).toMatchObject({method:'GET',path:WAN_QUERY_PATH+'task-old'});expect(m.submitted).not.toHaveBeenCalled();
});
it('rejects invalid downloads without claiming a successful video',async()=>{
 m.request.mockResolvedValueOnce(Response.json({task:{status:'succeeded',content:{url:'https://cdn.example/v.mp4'}}}));vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('<html>Error</html>')));
 await expect(createWanVideoProvider({resumeTaskId:'task-old',pollIntervalMs:0}).generate({prompt:'猫'})).rejects.toThrow('MP4');
});

it.each([false,true])('forwards explicit audio=%s to the paid request',async audio=>{
 m.request.mockResolvedValueOnce(Response.json({task_id:'audio-task'})).mockResolvedValueOnce(Response.json({task:{status:'succeeded',content:{url:'https://cdn.example/v.mp4'}}}));
 await createWanVideoProvider({pollIntervalMs:0}).generate({prompt:'雨窗',audio,duration:5});
 expect(m.request.mock.calls[0][0].body.parameters.audio).toBe(audio);
});
