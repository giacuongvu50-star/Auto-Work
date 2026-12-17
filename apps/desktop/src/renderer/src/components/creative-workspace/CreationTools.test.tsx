// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import IndependentCreationPage from './IndependentCreationPage';
import CreationTools,{CreationToolPage} from './CreationTools';
const panels=vi.hoisted(()=>({image:vi.fn(),video:vi.fn(),draft:vi.fn()}));
vi.mock('../content/video/studio/StudioPanel',()=>({default:(props:any)=>{panels.image(props);return <div>原有图片完整流程</div>;}}));
vi.mock('../content/workspace/conversation/AssistedCreativePanel',()=>({default:(props:any)=>{panels.video(props);return <div>原有视频完整流程</div>;}}));
vi.mock('../content/workspace/drafts/WorkshopDraft',()=>({default:(props:any)=>{panels.draft(props);return <div>原有文案脚本编辑器</div>;}}));
let api:any;
beforeEach(()=>{vi.clearAllMocks();api={list:vi.fn(async()=>[]),create:vi.fn(async(input:any)=>{const task={...input,id:'work1',planId:'creation:p',status:'todo',date:''};api.list.mockResolvedValue([task]);return task;})};Object.defineProperty(window,'gravity',{configurable:true,value:{creations:api,content:{list:async()=>[]},creative:{saveIntent:vi.fn(async()=>{})},plan:{onEvent:()=>()=>{}},creativeWorkspace:{list:async()=>[]}}});});
afterEach(cleanup);
it('选择渠道前提示缺少文本模型，并提供设置入口，不阻止保存想法', async () => {
 const onOpenSettings=vi.fn();
 Object.assign(window.gravity,{settings:{creationAccess:async()=>({text:'mock',minimax:true})}});
 render(<CreationToolPage profileId="p" initialMode="copy" active onBack={()=>{}} onCreated={()=>{}} onOpenSettings={onOpenSettings}/>);
 await screen.findByText(/配置 DeepSeek/);
 fireEvent.click(screen.getByRole('button',{name:'模型设置'}));
 expect(onOpenSettings).toHaveBeenCalledOnce();
 expect(api.create).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:/小红书/}));
 fireEvent.change(screen.getByLabelText(/你打算做什么/),{target:{value:'咖啡店上新'}});
 fireEvent.click(screen.getByRole('button',{name:'开始创作'}));
 await screen.findByText('原有文案脚本编辑器');
 expect(panels.draft.mock.calls.at(-1)![0].textModelMissing).toBe(true);
});
it('从设置回来重新检查模型，不将文本模型与生图服务混为一谈',async()=>{
 const creationAccess=vi.fn().mockResolvedValueOnce({text:'deepseek',minimax:false}).mockResolvedValue({text:'proxy',minimax:true});
 Object.assign(window.gravity,{settings:{creationAccess}});
 const page=(active:boolean)=><IndependentCreationPage profileId="p" mode="image" active={active} onBack={()=>{}}/>;
 const view=render(page(true));
 await screen.findByText(/生图需要 MiniMax/);
 expect(screen.queryByText(/配置 DeepSeek/)).toBeNull();
 view.rerender(page(false));view.rerender(page(true));
 await waitFor(()=>expect(screen.queryByText(/生图需要 MiniMax/)).toBeNull());
});
it('toolbar only navigates and never calls generation',()=>{
 const onOpen=vi.fn();render(<CreationTools onOpen={onOpen}/>);fireEvent.click(screen.getByRole('button',{name:'生成图片'}));expect(onOpen).toHaveBeenCalledWith('image');expect(screen.queryByRole('textbox')).toBeNull();expect(screen.queryByRole('button',{name:'已有作品'})).toBeNull();expect(api.create).not.toHaveBeenCalled();
});
it.each([['image','原有图片完整流程'],['video','原有视频完整流程'],['copy','原有文案脚本编辑器'],['script','原有文案脚本编辑器']] as const)('%s opens the existing production tool without a plan',async(mode,text)=>{
 render(<CreationToolPage profileId="p" initialMode={mode} active onBack={()=>{}} onCreated={()=>{}}/>);
 expect(screen.getByRole('heading',{name:'准备发布到哪里？'})).toBeTruthy();expect(api.create).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:/抖音/}));expect(api.create).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText(/你打算做什么/),{target:{value:'钳多多办公室小剧场'}});fireEvent.click(screen.getByRole('button',{name:'开始创作'}));
 await screen.findByText(text);expect(api.create).toHaveBeenCalledOnce();expect(api.create.mock.calls[0][0]).not.toHaveProperty('date');expect(api.create.mock.calls[0][0].channel).toBe('douyin');expect(screen.queryByRole('button',{name:'生成并保存'})).toBeNull();
 const props=(mode==='image'?panels.image:mode==='video'?panels.video:panels.draft).mock.calls.at(-1)![0];expect(props.tasks[0].planId).toBe('creation:p');if(mode==='copy'||mode==='script'){expect(props.independent).toBe(true);expect(props.memoryKey).toBe('independent:p:work1');}
});
it('reopens the saved work instead of creating another',async()=>{
 api.list.mockResolvedValue([{id:'old',planId:'creation:p',goal:'[video] 自主创作',topic:'旧作品',format:'video_script',channel:'xiaohongshu',status:'todo'}]);
 render(<IndependentCreationPage profileId="p" mode="video" initialTaskId="old" active onBack={()=>{}}/>);
 await screen.findByText('原有视频完整流程');await waitFor(()=>expect(panels.video.mock.calls.at(-1)![0].tasks[0].id).toBe('old'));expect(api.create).not.toHaveBeenCalled();
});
it('inactive retained pages do not create work',async()=>{
 render(<CreationToolPage profileId="p" initialMode="script" active={false} onBack={()=>{}} onCreated={()=>{}}/>);await waitFor(()=>expect(api.list).toHaveBeenCalled());expect(api.create).not.toHaveBeenCalled();
});

it('new work returns to the channel choice without automatically creating another',async()=>{
 render(<CreationToolPage profileId="p" initialMode="copy" active onBack={()=>{}} onCreated={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:/知乎/}));fireEvent.change(screen.getByLabelText(/你打算做什么/),{target:{value:'钳多多宣传文案'}});fireEvent.click(screen.getByRole('button',{name:'开始创作'}));await screen.findByText('原有文案脚本编辑器');expect(api.create.mock.calls[0][0]).toMatchObject({channel:'zhihu',format:'article'});
 fireEvent.click(screen.getByRole('button',{name:'新建作品'}));expect(screen.getByRole('heading',{name:'准备发布到哪里？'})).toBeTruthy();expect(api.create).toHaveBeenCalledOnce();
});
it('an existing work does not skip channel choice for a new creation',async()=>{
 api.list.mockResolvedValue([{id:'old',planId:'creation:p',goal:'[copy] 旧想法',topic:'旧作品',channel:'zhihu',format:'article',status:'todo'}]);
 render(<CreationToolPage profileId="p" initialMode="copy" active onBack={()=>{}} onCreated={()=>{}}/>);
 await waitFor(()=>expect(api.list).toHaveBeenCalled());expect(screen.getByRole('heading',{name:'准备发布到哪里？'})).toBeTruthy();expect(api.create).not.toHaveBeenCalled();
});

it('renames the current work without creating or generating a replacement',async()=>{
 const task={id:'old',planId:'creation:p',goal:'[image]',topic:'未命名图片',channel:'douyin',format:'note',status:'todo'};
 api.list.mockResolvedValue([task]);api.rename=vi.fn(async(id,title)=>({...task,id,topic:title}));
 render(<IndependentCreationPage profileId="p" mode="image" initialTaskId="old" active onBack={()=>{}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'重命名'}));
 fireEvent.change(screen.getByLabelText('作品名称'),{target:{value:'钳多多宣传海报'}});
 fireEvent.click(screen.getByRole('button',{name:'保存名称'}));
 await waitFor(()=>expect(api.rename).toHaveBeenCalledWith('old','钳多多宣传海报'));
 await waitFor(()=>expect(panels.image.mock.calls.at(-1)![0].tasks[0].topic).toBe('钳多多宣传海报'));
 expect(api.create).not.toHaveBeenCalled();
});

it('Chinese IME confirmation does not submit the rename form',async()=>{
 const task={id:'ime',planId:'creation:p',goal:'[copy]',topic:'自主文案',channel:'douyin',format:'note',status:'todo'};
 api.list.mockResolvedValue([task]);api.rename=vi.fn(async(id,title)=>({...task,id,topic:title}));
 render(<IndependentCreationPage profileId="p" mode="copy" initialTaskId="ime" active onBack={()=>{}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'重命名'}));
 const input=screen.getByLabelText('作品名称');fireEvent.compositionStart(input);
 fireEvent.change(input,{target:{value:'钳多多宣传文案'}});
 expect(fireEvent.keyDown(input,{key:'Enter',isComposing:true,keyCode:229})).toBe(false);
 fireEvent.submit(input.closest('form')!);expect(api.rename).not.toHaveBeenCalled();
 fireEvent.compositionEnd(input);fireEvent.click(screen.getByRole('button',{name:'保存名称'}));
 await waitFor(()=>expect(api.rename).toHaveBeenCalledWith('ime','钳多多宣传文案'));
});

it('switching away from an unsaved draft requires an explicit discard',async()=>{
 api.list.mockResolvedValue([{id:'old',planId:'creation:p',goal:'[script]',topic:'小剧场',format:'video_script',channel:'douyin',status:'todo'}]);
 render(<IndependentCreationPage profileId="p" mode="script" initialTaskId="old" active onBack={()=>{}}/>);
 await screen.findByText('原有文案脚本编辑器');
 act(()=>panels.draft.mock.calls.at(-1)![0].onUnsavedChange(true));
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 fireEvent.click(screen.getByRole('button',{name:'新建作品'}));expect(confirm).toHaveBeenCalledOnce();expect(screen.getByText('原有文案脚本编辑器')).toBeTruthy();
 fireEvent.change(screen.getByLabelText('当前作品'),{target:{value:''}});expect(screen.getByText('原有文案脚本编辑器')).toBeTruthy();
 confirm.mockReturnValue(true);fireEvent.click(screen.getByRole('button',{name:'新建作品'}));expect(await screen.findByRole('heading',{name:'准备发布到哪里？'})).toBeTruthy();confirm.mockRestore();
});
it('retrying an initial intent save does not create another work',async()=>{
 window.gravity.creative.saveIntent=vi.fn().mockRejectedValueOnce(Error('保存失败')).mockResolvedValue(undefined);
 render(<IndependentCreationPage profileId="p" mode="script" active onBack={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:/抖音/}));fireEvent.change(screen.getByLabelText(/你打算做什么/),{target:{value:'办公室小剧场'}});fireEvent.click(screen.getByRole('button',{name:'开始创作'}));
 await screen.findByText('保存失败');fireEvent.click(screen.getByRole('button',{name:'重试保存想法'}));await screen.findByText('原有文案脚本编辑器');expect(api.create).toHaveBeenCalledOnce();expect(api.create.mock.calls[0][0].topic).toBe('办公室小剧场');
});
