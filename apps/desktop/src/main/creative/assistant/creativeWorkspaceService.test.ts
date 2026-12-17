import { describe,it,expect,vi } from 'vitest';
import type { LLMProvider,LLMResponse } from '@gravity/core';
import type { CreativeWork } from '../../../shared/creativeWorkspace';
import { CreativeWorkspaceService, productUrlFromMessage } from './creativeWorkspaceService';
function setup(research?:any){const rows=new Map<string,CreativeWork>();const complete=vi.fn(),generate=vi.fn().mockResolvedValue({ok:true,assetId:'asset'}),check=vi.fn();const s=new CreativeWorkspaceService({research,store:{list:async()=>structuredClone([...rows.values()]),save:async w=>{rows.set(w.id,structuredClone(w));}},provider:()=>({name:'test',complete} as LLMProvider),generate,check});return {s,rows,complete,generate,check};}
const reply=(content='已完成',calls:LLMResponse['toolCalls']=[]):LLMResponse=>({content,toolCalls:calls,finishReason:'stop'});
const call=(name:string,args:unknown)=>({id:'call',name,argumentsJson:JSON.stringify(args)});
describe('独立作品',()=>{
 it('不要求计划策略日期平台即可保存第一稿，并持续精确改稿',async()=>{const {s,complete}=setup();let w=await s.create();expect(w).not.toHaveProperty('date');expect(w).not.toHaveProperty('channel');complete.mockResolvedValueOnce(reply('',[call('save_draft',{title:'旅行',body:'开头。\n原声保留。\n结尾。'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'写一个旅行脚本');complete.mockResolvedValueOnce(reply('',[call('replace_passage',{before:'开头。',after:'新的开头。'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,w.revision,'只改开头');expect(w.versions).toHaveLength(2);expect(w.versions[0].body).toBe('开头。\n原声保留。\n结尾。');expect(w.versions[1].body).toBe('新的开头。\n原声保留。\n结尾。');});
 it('重复段落不能模糊替换',async()=>{const {s,complete}=setup();let w=await s.create();complete.mockResolvedValueOnce(reply('',[call('save_draft',{title:'稿',body:'你好。你好。'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'写稿');complete.mockResolvedValueOnce(reply('',[call('replace_passage',{before:'你好',after:'再见'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,w.revision,'修改');expect(w.versions).toHaveLength(1);expect(complete.mock.calls.at(-1)![0].messages.at(-1).content).toContain('唯一匹配');});
 it('提议不启动生成，确认后只能提交一次',async()=>{const {s,complete,generate}=setup();let w=await s.create();complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'video',prompt:'雨落在窗上',ratio:'16:9',duration:5,audio:{music:false,narration:false,ambient:true}})])).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'生成一个雨景镜头');expect(generate).not.toHaveBeenCalled();w=await s.generate(w.id,w.revision,w.media[0].id);expect(w.media[0].state).toBe('succeeded');await expect(s.generate(w.id,w.revision,w.media[0].id)).rejects.toThrow('不会重复');expect(generate).toHaveBeenCalledTimes(1);});
 it('新正文使旧生成方案失效，恢复旧版不会删除历史',async()=>{const {s,complete,generate}=setup();let w=await s.create();complete.mockResolvedValueOnce(reply('',[call('save_draft',{title:'稿',body:'雨'}),call('propose_media',{kind:'image',prompt:'下雨',ratio:'16:9'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'写稿配图');const first=w.versions[0].id;complete.mockResolvedValueOnce(reply('',[call('replace_passage',{before:'雨',after:'晴'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,w.revision,'改为晴');await expect(s.generate(w.id,w.revision,w.media[0].id)).rejects.toThrow('正文已变化');expect(generate).not.toHaveBeenCalled();w=await s.restore(w.id,w.revision,first);expect(w.versions).toHaveLength(3);expect(w.versions.at(-1)?.body).toBe('雨');});
 it('超时保留输入，未确认的失败不重发，拒绝过期写入',async()=>{const {s,complete}=setup();const w=await s.create();complete.mockRejectedValueOnce(Error('网络中断'));await expect(s.send(w.id,0,'不要弄丢这段话')).rejects.toThrow('网络');const saved=(await s.list())[0];expect(saved.messages[0].content).toBe('不要弄丢这段话');await expect(s.send(w.id,0,'旧窗口写入')).rejects.toThrow('已更新');});
 it('生成失败和占位产物不得当作成片',async()=>{const {s,complete,generate}=setup();let w=await s.create();complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'image',prompt:'树',ratio:'9:16'})])).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'画树');generate.mockResolvedValueOnce({ok:true,placeholder:true,assetId:'mock'});w=await s.generate(w.id,w.revision,w.media[0].id);expect(w.media[0].state).toBe('uncertain');expect(w.media[0].assetId).toBeUndefined();await expect(s.generate(w.id,w.revision,w.media[0].id)).rejects.toThrow('不会重复');});
 it('停止时不应用迟到的模型修改',async()=>{const {s,complete}=setup();const w=await s.create(),controller=new AbortController();complete.mockImplementationOnce(async()=>{controller.abort();return reply('',[call('save_draft',{title:'不该写入',body:'迟到'} )]);});await expect(s.send(w.id,0,'写稿',controller.signal)).resolves.toMatchObject({messages:expect.arrayContaining([expect.objectContaining({content:expect.stringContaining('已停止')})])});expect((await s.list())[0].versions).toHaveLength(0);});
});

it('声音要求进入实际生成参数，保留环境声但禁止配乐和人声',async()=>{
 const {s,complete,generate}=setup();let w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'video',prompt:'雨窗',ratio:'16:9',duration:5,audio:{music:false,narration:false,ambient:true}})])).mockResolvedValueOnce(reply());
 w=await s.send(w.id,0,'无配乐无旁白，保留雨声');
 expect(w.media[0].prompt).toContain('No music');expect(w.media[0].prompt).toContain('No narration');expect(w.media[0].prompt).toContain('自然环境声');
 await s.generate(w.id,w.revision,w.media[0].id);
 expect(generate).toHaveBeenCalledWith(expect.objectContaining({audio:{music:false,narration:false,ambient:true},prompt:expect.stringContaining('No music')}),w.createdAt);
});
it('缺失或错误的声音设置不能静默变成带配乐的视频方案',async()=>{
 const {s,complete,generate}=setup();const w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'video',prompt:'雨',ratio:'16:9',audio:{music:'false',narration:false,ambient:true}})])).mockResolvedValueOnce(reply());
 const saved=await s.send(w.id,0,'只要雨声');expect(saved.media).toHaveLength(0);expect(generate).not.toHaveBeenCalled();expect(complete.mock.calls.at(-1)![0].messages.at(-1).content).toContain('视频必须明确声音要求');
});
it('旧待生成视频缺少声音设置时不收费，已成功素材不受影响',async()=>{
 const {s,rows,generate}=setup();const w=await s.create();w.media=[{id:'old',kind:'video',prompt:'雨',ratio:'16:9',duration:5,revisionId:'',state:'proposed'}];rows.set(w.id,w);
 await expect(s.generate(w.id,w.revision,'old')).rejects.toThrow('声音要求');expect(generate).not.toHaveBeenCalled();expect((await s.list())[0].media[0].state).toBe('proposed');
});
it.each(['user','timeout'])('中止原因 %s 本地化并正常返回，可继续对话',async reason=>{
 const {s,complete}=setup();const w=await s.create(),controller=new AbortController();
 complete.mockImplementationOnce(async()=>{controller.abort(reason);throw new DOMException('This operation was aborted','AbortError');});
 const saved=await s.send(w.id,0,'讨论',controller.signal);
 expect(saved.messages.at(-1)?.content).toContain(reason==='timeout'?'超时':'已停止');expect(JSON.stringify(saved)).not.toContain('AbortError');
 complete.mockResolvedValueOnce(reply('可以继续'));const next=await s.send(w.id,saved.revision,'继续');expect(next.messages.at(-1)?.content).toBe('可以继续');
});

it('503 隐藏内部响应，保留已写版本和输入，恢复后可继续且不自动重试',async()=>{
 const {s,complete}=setup();let w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_draft',{title:'保留稿',body:'已完成段落'})])).mockRejectedValueOnce(Error('proxy 503: {"error":"private upstream detail"}'));
 await expect(s.send(w.id,0,'写稿')).rejects.toThrow('创作服务暂不可用');
 w=(await s.list())[0];expect(w.versions[0].body).toBe('已完成段落');expect(w.messages[0].content).toBe('写稿');expect(JSON.stringify(w)).not.toMatch(/proxy|private upstream/);expect(complete).toHaveBeenCalledTimes(2);
 complete.mockResolvedValueOnce(reply('已恢复'));w=await s.send(w.id,w.revision,'继续');expect(w.messages.at(-1)?.content).toBe('已恢复');
});


it('reads a supplied product URL before answering and keeps sourced evidence for follow-up',async()=>{
 const research=vi.fn().mockResolvedValue({ok:true,text:'工具支持资料整理',sources:[{url:'https://example.com/'}],gaps:[]});
 const {s,complete}=setup(research);let w=await s.create();complete.mockResolvedValue(reply('已读取产品官网'));
 w=await s.send(w.id,0,'https://example.com/');expect(research).toHaveBeenCalledExactlyOnceWith('https://example.com/',undefined);
 expect(w.productResearch?.sources).toEqual(['https://example.com/']);
 expect(complete.mock.calls[0][0].messages.some((m:any)=>m.role==='user'&&m.content.includes('工具支持资料整理'))).toBe(true);
 await s.send(w.id,w.revision,'用这些资料写个开头');expect(research).toHaveBeenCalledTimes(1);
});
it('failed product reads do not present previous site evidence as the new website',async()=>{
 const research=vi.fn().mockResolvedValueOnce({ok:true,text:'旧网站资料',sources:[{url:'https://example.com/'}],gaps:[]}).mockResolvedValueOnce({ok:false,gaps:['需要完成网站验证']});
 const {s,complete}=setup(research);let w=await s.create();complete.mockResolvedValue(reply());
 w=await s.send(w.id,0,'https://example.com/');w=await s.send(w.id,w.revision,'https://other.example/');expect(w.productResearch).toBeUndefined();
 expect(complete.mock.calls.at(-1)![0].messages.some((m:any)=>m.content.includes('本次网址读取失败'))).toBe(true);
});
it.each(['不要打开 https://example.com/','把文末链接换成 https://example.com/','https://user:secret@example.com/'])('does not fetch a URL without website-reading intent: %s',input=>expect(productUrlFromMessage(input)).toBeNull());

it('recognizes Chinese punctuation in a pasted product URL',()=>{
 expect(productUrlFromMessage('我的产品叫钳多多，他的地址在https：//glodclaw.vip,你去整个页面获取它的内容')).toBe('https://glodclaw.vip/');
 expect(productUrlFromMessage('https：//example.com/')).toBe('https://example.com/');
});

const videoDraft=()=>({title:'任务来了',idea:'把需求交代清楚',audience:'需要做汇报的人',duration:10,ratio:'9:16',hook:'临时来了汇报任务',continuity:'同一工位，右侧自然光',claims:[],shots:[{id:'s1',duration:10,purpose:'提出需求',visual:'小林坐在电脑前',action:'点击上传文件',camera:'固定近景',endState:'手指离开触控板',speech:'帮我整理这份资料。',sound:'键盘声',route:'composite',source:'真实录屏待提供',composite:'录屏后期透视贴合屏幕',imagePrompt:'食指停在触控板上方，屏幕留空'}],copy:{title:'任务来了',cover:'交代清楚',body:'把需求说清楚，结果仍需核对。',cta:''},pendingAssets:['角色关键帧待审核']});
it('视频初稿经过结构和独立内容核对才保存，不调用媒体生成',async()=>{
 const {s,complete,generate}=setup();const w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":true,"issues":[]}')).mockResolvedValueOnce(reply());
 const saved=await s.send(w.id,0,'写视频脚本和图片提示词，只要文字');
 expect(saved.versions[0].videoPlan?.shots[0].id).toBe('s1');expect(saved.versions[0].body).toContain('s1｜0–10秒');expect(saved.media).toHaveLength(0);expect(generate).not.toHaveBeenCalled();expect(complete.mock.calls[1][0].tools).toBeUndefined();
});
it('发现上传文件与推纸不一致后修正一次，拒绝稿不进入版本历史',async()=>{
 const {s,complete}=setup();const w=await s.create(),bad=videoDraft();bad.shots[0].imagePrompt='把纸推向电脑';
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',bad)])).mockResolvedValueOnce(reply('{"ok":false,"issues":["s1上传文件变成推纸"]}'))
 .mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":true,"issues":[]}')).mockResolvedValueOnce(reply());
 const saved=await s.send(w.id,0,'写视频脚本');expect(saved.versions).toHaveLength(1);expect(saved.versions[0].body).not.toContain('推向');
});
it('核对未通过不能由完成回复伪装成功，旧稿保持原样',async()=>{
 const {s,complete}=setup();const w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":false,"issues":["s1动作不一致"]}')).mockResolvedValueOnce(reply('已完成'));
 await expect(s.send(w.id,0,'写视频脚本')).rejects.toThrow('需要调整');expect((await s.list())[0].versions).toHaveLength(0);
});
it('台词硬超量在调用内容审核前拦截，也不能用普通保存绕过',async()=>{
 const {s,complete}=setup();const w=await s.create(),bad=videoDraft();bad.duration=1;bad.shots[0].duration=1;
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',bad)])).mockResolvedValueOnce(reply('',[call('save_draft',{title:'绕过',body:'问题稿'})])).mockResolvedValueOnce(reply());
 await expect(s.send(w.id,0,'写视频脚本')).rejects.toThrow('需要调整');expect((await s.list())[0].versions).toHaveLength(0);expect(complete).toHaveBeenCalledTimes(3);
});
it('核对期间取消不会保存迟到的审核结果',async()=>{
 const {s,complete}=setup();const w=await s.create(),controller=new AbortController();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockImplementationOnce(async()=>{controller.abort('user');return reply('{"ok":true,"issues":[]}');});
 await s.send(w.id,0,'写视频脚本',controller.signal);expect((await s.list())[0].versions).toHaveLength(0);
});
it('已核对分镜不能被普通文本替换破坏镜号绑定，也不自动生成单镜代替全片',async()=>{
 const {s,complete,generate}=setup();let w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":true,"issues":[]}')).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'写视频脚本');
 complete.mockResolvedValueOnce(reply('',[call('replace_passage',{before:'点击上传文件',after:'推纸'})])).mockResolvedValueOnce(reply());await expect(s.send(w.id,w.revision,'只改动作')).rejects.toThrow('需要调整');w=(await s.list())[0];expect(w.versions).toHaveLength(1);
 complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'image',prompt:'场景',ratio:'9:16'})])).mockResolvedValueOnce(reply('请使用制作流程'));w=await s.send(w.id,w.revision,'看看图片方案');expect(w.media).toHaveLength(0);expect(generate).not.toHaveBeenCalled();
});
it('已有视频作品仍可自由讨论，不强迫每次聊天重写分镜',async()=>{
 const {s,complete}=setup();let w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":true,"issues":[]}')).mockResolvedValueOnce(reply());w=await s.send(w.id,0,'写视频脚本');
 complete.mockResolvedValueOnce(reply('这里用录屏是为了准确展示产品界面。'));w=await s.send(w.id,w.revision,'为什么这一镜用录屏？');expect(w.versions).toHaveLength(1);expect(w.messages.at(-1)?.content).toContain('准确展示');
});
it('无效核对响应不能作为通过记录',async()=>{
 const {s,complete}=setup();const w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('save_video_draft',videoDraft())])).mockResolvedValueOnce(reply('{"ok":"true","issues":[]}')).mockResolvedValueOnce(reply());
 await expect(s.send(w.id,0,'写视频脚本')).rejects.toThrow('需要调整');expect((await s.list())[0].versions).toHaveLength(0);
});
it('文字视频请求在方案保存前也不能创建媒体任务',async()=>{
 const {s,complete,generate}=setup();const w=await s.create();
 complete.mockResolvedValueOnce(reply('',[call('propose_media',{kind:'image',prompt:'办公室',ratio:'9:16'})])).mockResolvedValueOnce(reply('已完成'));
 await expect(s.send(w.id,0,'写视频脚本，不生成图片')).rejects.toThrow('需要调整');expect((await s.list())[0].media).toHaveLength(0);expect(generate).not.toHaveBeenCalled();
});
