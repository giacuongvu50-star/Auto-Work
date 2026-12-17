// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import SequenceVideoPanel from './SequenceVideoPanel';
vi.mock('../../generation/OpenInPlayer',()=>({default:()=> <span>播放</span>}));
afterEach(()=>{cleanup();localStorage.clear();});
const task={id:'task',topic:'旅行故事',format:'video_script',channel:'douyin',status:'ready'} as never;
const source={id:'variant',title:'旅行故事',body:'清晨出发，傍晚抵达。',hashtags:[]};
function setup(jobs:unknown[]=[]){const start=vi.fn().mockResolvedValue({id:'job'}),composeStory=vi.fn().mockResolvedValue({ok:true,filePath:'/story.mp4'});
 Object.defineProperty(window,'gravity',{configurable:true,value:{settings:{minimaxKeyStatus:async()=>({configured:true})},video:{composeStory},mediaJobs:{list:async()=>jobs,onChanged:()=>()=>{},start},content:{get:vi.fn()}}});return {start,composeStory};}
it('解说使用原文与配音入口，不附带人物参数',async()=>{
 const {start}=setup();render(<SequenceVideoPanel mode="narrated" tasks={[task]} sourceVariant={source}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue(source.body));
 fireEvent.click(screen.getByRole('button',{name:'生成配音解说视频'}));
 await waitFor(()=>expect(start).toHaveBeenCalled());
 expect(start.mock.calls[0][0]).toMatchObject({taskId:'task',variantId:'variant',kind:'explain',scope:'narrated',pages:[{index:0,input:{script:source.body,voice:'male'}}]});
 expect(start.mock.calls[0][0].pages[0].input).not.toHaveProperty('presenter');
});
it('分镜保留独立草稿，按顺序提交统一设定与质量，拒绝空镜头',async()=>{
 const {start}=setup();const view=render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 await screen.findByRole('heading',{name:source.title});await waitFor(()=>expect(screen.getByRole('button',{name:'生成 3 个分镜'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'生成 3 个分镜'}));await screen.findByRole('alert');expect(start).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('全片统一设定'),{target:{value:'同一位蓝衣旅人'}});
 for(let i=1;i<=3;i++)fireEvent.change(screen.getByLabelText(`镜头 ${i}`,{exact:true}),{target:{value:`画面${i}`}});
 fireEvent.change(screen.getByLabelText('视频模型'),{target:{value:'MiniMax-H3'}});
 fireEvent.change(screen.getByLabelText('生成质量'),{target:{value:'ultra'}});
 view.unmount();render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 expect(screen.getByLabelText('镜头 2',{exact:true})).toHaveValue('画面2');
 await waitFor(()=>expect(screen.getByRole('button',{name:'生成 3 个分镜'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'生成 3 个分镜'}));
 await waitFor(()=>expect(start).toHaveBeenCalledTimes(1));const request=start.mock.calls[0][0];expect(request.scope).toBe('story');expect(request.pages).toHaveLength(3);
 expect(request.pages[1]).toMatchObject({index:1,input:{taskId:'task',modelId:'MiniMax-H3',resolution:'2K',ratio:'9:16',duration:5}});expect(request.pages[1].input.prompt).toContain('同一位蓝衣旅人');expect(request.pages[1].input.prompt).toContain('画面2');
});
it('只拼接当前任务当前方案的已完成故事批次',async()=>{
 const base={variantId:'variant',kind:'video',scope:'story',state:'succeeded',pages:[0,1].map(index=>({index,state:'succeeded',input:{},result:{ok:true,assetId:'a'+index,filePath:'/clip.mp4'}}))};
 const {composeStory}=setup([{...base,id:'own',taskId:'task'},{...base,id:'other',taskId:'different'}]);
 render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 fireEvent.click(await screen.findByRole('button',{name:'按镜头顺序拼接成片'}));
 await waitFor(()=>expect(composeStory).toHaveBeenCalledWith('own'));await screen.findByText('成片已保存至当前任务素材库。');
});
it('同一任务更换实际脚本方案时隔离草稿，切回恢复原稿',async()=>{
 setup();const view=render(<SequenceVideoPanel mode="narrated" tasks={[task]} sourceVariant={source}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue(source.body));
 fireEvent.change(screen.getByLabelText('解说文案'),{target:{value:'方案一修改'}});
 view.rerender(<SequenceVideoPanel mode="narrated" tasks={[task]} sourceVariant={{...source,id:'v2',body:'方案二原文'}}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue('方案二原文'));
 view.rerender(<SequenceVideoPanel mode="narrated" tasks={[task]} sourceVariant={source}/>);
 expect(screen.getByLabelText('解说文案')).toHaveValue('方案一修改');
});
it('损坏的本地草稿与设置回落为可编辑表单',async()=>{
 setup();localStorage.setItem('gravity:workshop:video-draft:story:task:variant','null');localStorage.setItem('gravity:workshop:video-settings:story:task','[]');
 render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 await waitFor(()=>expect(screen.getByLabelText('镜头 1',{exact:true})).toBeEnabled());
 expect(screen.getByLabelText('每镜时长')).toHaveValue('5');
});
it('从任务异步载入的方案也分别保存草稿',async()=>{
 setup();let current=source;
 window.gravity.content.get=vi.fn(async()=>({variants:[current]})) as never;
 const view=render(<SequenceVideoPanel mode="narrated" tasks={[{...task as object,contentId:'c1'} as never]}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue(source.body));
 fireEvent.change(screen.getByLabelText('解说文案'),{target:{value:'第一版草稿'}});
 current={...source,id:'v2',body:'第二版原文'};
 view.rerender(<SequenceVideoPanel mode="narrated" tasks={[{...task as object,contentId:'c2'} as never]}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue('第二版原文'));
 current=source;view.rerender(<SequenceVideoPanel mode="narrated" tasks={[{...task as object,contentId:'c1'} as never]}/>);
 await waitFor(()=>expect(screen.getByLabelText('解说文案')).toHaveValue('第一版草稿'));
});
it('密钥检查期间切换任务，不提交旧任务',async()=>{
 const {start}=setup();let resolve!:(value:unknown)=>void;
 window.gravity.settings.minimaxKeyStatus=vi.fn(()=>new Promise(r=>{resolve=r;})) as never;
 const view=render(<SequenceVideoPanel mode="narrated" tasks={[task]} sourceVariant={source}/>);
 await waitFor(()=>expect(screen.getByRole('button',{name:'生成配音解说视频'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'生成配音解说视频'}));
 view.rerender(<SequenceVideoPanel mode="narrated" tasks={[{...task as object,id:'other'} as never]} sourceVariant={source}/>);
 resolve({configured:true});
 await waitFor(()=>expect(screen.getByRole('button',{name:'生成配音解说视频'})).toBeEnabled());expect(start).not.toHaveBeenCalled();
});
it('故事助手按镜头数和时长编写，确认后保存并用于实际分镜请求',async()=>{
 const {start}=setup();
 const generateScript=vi.fn().mockResolvedValue({variantId:'variant',draft:{type:'story',script:'',continuity:'同一位旅人和同一只行李箱',scenes:['清晨从车站出发','午后经过田野','傍晚抵达山脚']}});
 Object.assign(window.gravity.video,{generateScript});
 const view=render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 await waitFor(()=>expect(screen.getByText('生成分镜故事脚本')).toBeEnabled());
 fireEvent.click(screen.getByText('生成分镜故事脚本'));await screen.findByText('使用这版脚本');
 expect(screen.getByLabelText('镜头 1',{exact:true})).toHaveValue('');
 expect(generateScript).toHaveBeenCalledWith(expect.objectContaining({type:'story',shotCount:3,duration:5}));
 fireEvent.click(screen.getByText('使用这版脚本'));view.unmount();
 render(<SequenceVideoPanel mode="story" tasks={[task]} sourceVariant={source}/>);
 expect(screen.getByLabelText('镜头 1',{exact:true})).toHaveValue('清晨从车站出发');
 await waitFor(()=>expect(screen.getByText('生成 3 个分镜')).toBeEnabled());fireEvent.click(screen.getByText('生成 3 个分镜'));
 await waitFor(()=>expect(start).toHaveBeenCalled());expect(start.mock.calls[0][0].pages[0].input.prompt).toContain('同一只行李箱');expect(start.mock.calls[0][0].pages[0].input.prompt).toContain('清晨从车站出发');
});
