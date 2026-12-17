// @vitest-environment jsdom
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import CreativeWorksPanel from './CreativeWorksPanel';
const guidance={purpose:'product' as const,platform:'xiaohongshu' as const,background:'收纳架',audience:'',goal:'了解',resources:'照片',presence:'hands' as const,direction:'demonstrate' as const,effect:'result' as const,preferences:''};
const set={id:'s',taskId:'t',kind:'video',guidance,topic:'收纳',createdAt:1,notices:[],items:[{work:{id:'w',title:'具体作品',kind:'video',source:'search',readStatus:'待读取',fetchedAt:1,summary:''},fit:'同一场景',borrow:'可尝试步骤',avoid:'不复制结论',needs:'补操作素材',evidenceLevel:'metadata'}]};
const api={workState:vi.fn(),recommendWorks:vi.fn(),chooseWork:vi.fn(),previewWork:vi.fn(),clearWork:vi.fn().mockResolvedValue(undefined)};
beforeEach(()=>{vi.clearAllMocks();api.workState.mockResolvedValue({});api.previewWork.mockResolvedValue({...set.items[0].work,localFile:"/tmp/video.mp4",referenceId:"ref"});api.recommendWorks.mockResolvedValue(set);api.chooseWork.mockImplementation(async(_t,_k,setId,_id,borrow)=>({setId,guidance,topic:'收纳',advice:set.items[0],borrow}));Object.defineProperty(window,'gravity',{configurable:true,value:{creative:api}});});
afterEach(cleanup);
it('不自动调用推荐，显示未验证状态，选择借鉴部分才保存',async()=>{
 const selected=vi.fn();render(<CreativeWorksPanel taskId="t" kind="video" guidance={guidance} disabled={false} onSelected={selected}/>);
 await waitFor(()=>expect(api.workState).toHaveBeenCalled());expect(api.recommendWorks).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'推荐具体作品'}));await screen.findByText('具体作品');expect(screen.getByText(/热度未验证：/)).toBeTruthy();
 expect((screen.getByText('选择这份参考') as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByText('在 App 内查看参考'));const player=await screen.findByLabelText('参考视频：具体作品');fireEvent.play(player);fireEvent.click(screen.getByLabelText('我已播放并看过这段视频，想借鉴它的表达'));
 fireEvent.change(screen.getByLabelText('你想先借鉴哪一部分？'),{target:{value:'visual'}});fireEvent.click(screen.getByText('选择这份参考'));
 await waitFor(()=>expect(api.chooseWork).toHaveBeenCalledWith('t','video','s','w','visual'));expect(selected).toHaveBeenLastCalledWith(expect.objectContaining({borrow:'visual'}));
});
it('推荐失败保留可恢复的错误而不显示假作品',async()=>{api.recommendWorks.mockRejectedValue(Error('搜索失败'));render(<CreativeWorksPanel taskId="t" kind="video" guidance={guidance} disabled={false} onSelected={()=>{}}/>);fireEvent.click(screen.getByRole('button',{name:'推荐具体作品'}));expect((await screen.findByRole('alert')).textContent).toBe('搜索失败');expect(screen.queryByText('具体作品')).toBeNull();});

it('网页预览不伪造原文件，用户确认看过后才允许选择',async()=>{
 api.previewWork.mockResolvedValue({...set.items[0].work,webPreviewOpened:true} as any);
 render(<CreativeWorksPanel taskId="t" kind="image" guidance={guidance} disabled={false} onSelected={()=>{}}/>);
 fireEvent.click(screen.getByText('推荐具体作品'));fireEvent.click(await screen.findByText('在 App 内查看参考'));
 const checkbox=await screen.findByLabelText('我已在参考窗口看过原作品，想借鉴它的表达');expect((screen.getByText('选择这份参考') as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(checkbox);expect((screen.getByText('选择这份参考') as HTMLButtonElement).disabled).toBe(false);
});

it('用户可取消已选参考，回到不依赖参考的创作流程',async()=>{
 const choice={setId:'s',guidance,topic:'收纳',advice:set.items[0],borrow:'visual'};
 api.workState.mockResolvedValue({choice});const selected=vi.fn();
 render(<CreativeWorksPanel taskId="t" kind="video" guidance={guidance} disabled={false} onSelected={selected}/>);
 fireEvent.click(await screen.findByRole('button',{name:'这次不使用参考'}));
 await waitFor(()=>expect(api.clearWork).toHaveBeenCalledWith('t','video'));
 await waitFor(()=>expect(selected).toHaveBeenLastCalledWith(undefined));
 expect(screen.queryByText('已选作品：具体作品')).toBeNull();
});
