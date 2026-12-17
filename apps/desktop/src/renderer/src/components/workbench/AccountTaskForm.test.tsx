// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import AccountTaskForm from './AccountTaskForm';
const create=vi.fn(),created=vi.fn(),recommend=vi.fn();
const profile={id:'p',kind:'personal',background:'整理过作品集',resources:'已有截图'} as any;
beforeEach(()=>{localStorage.clear();vi.resetAllMocks();Object.defineProperty(window,'gravity',{configurable:true,value:{workbench:{createAccountTask:create},accountCoach:{run:recommend}}});create.mockResolvedValue({taskId:'new',profileId:'p',reused:false});});
afterEach(cleanup);
const next=()=>fireEvent.click(screen.getByRole('button',{name:'继续'}));
function fill(){next();fireEvent.click(screen.getByRole('button',{name:/15 分钟/}));fireEvent.change(screen.getByLabelText('这条具体讲什么'),{target:{value:'第一页怎么改'}});next();fireEvent.change(screen.getByLabelText('想帮助哪一类人'),{target:{value:'应届生'}});next();next();fireEvent.click(screen.getByRole('button',{name:/小红书 · 图文/}));}
it('首次只问一项，沿用背景，逐步确认后才创建真实任务',async()=>{
 render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);
 expect(screen.getAllByRole('textbox')).toHaveLength(1);expect(screen.queryByLabelText('这条具体讲什么')).toBeNull();expect((screen.getByLabelText('自己的真实经历') as HTMLTextAreaElement).value).toBe(profile.background);
 fill();expect(create).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));
 await waitFor(()=>expect(created).toHaveBeenCalledWith({taskId:'new',profileId:'p',reused:false},'xiaohongshu'));
 expect(create).toHaveBeenCalledWith(expect.objectContaining({minutes:15,experience:'整理过作品集',resources:'已有截图',topic:'第一页怎么改'}));
});
it('失败重试保持确认请求编号，不重复创建',async()=>{
 create.mockRejectedValueOnce(Error('网络中断'));render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);fill();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));await screen.findByRole('alert');
 expect(screen.getByText('第一页怎么改')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));await waitFor(()=>expect(created).toHaveBeenCalled());expect(create.mock.calls[0][0].requestId).toBe(create.mock.calls[1][0].requestId);
});
it('已有文案编辑保护和双击保护继续生效',async()=>{
 const stop=(e:Event)=>e.preventDefault();window.addEventListener('gravity:before-content-handoff',stop);render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);fill();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));expect(create).not.toHaveBeenCalled();window.removeEventListener('gravity:before-content-handoff',stop);
 let finish!:(v:any)=>void;create.mockImplementation(()=>new Promise(r=>finish=r));const button=screen.getByRole('button',{name:'确认这次试做，去找参考'});fireEvent.click(button);fireEvent.click(button);expect(create).toHaveBeenCalledTimes(1);finish({taskId:'new',profileId:'p',reused:false});await waitFor(()=>expect(created).toHaveBeenCalled());
});
it('重新打开停在原来的步骤，并保留失败请求编号',async()=>{
 create.mockRejectedValueOnce(Error('响应中断'));const view=render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);fill();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));await screen.findByRole('alert');const requestId=create.mock.calls[0][0].requestId;view.unmount();
 render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);expect(screen.getByText('这条就这样做，可以吗？')).toBeTruthy();expect(screen.getByText('第一页怎么改')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));await waitFor(()=>expect(created).toHaveBeenCalled());expect(create.mock.calls[1][0].requestId).toBe(requestId);expect(localStorage.getItem('gravity:workshop:account-draft:p:new')).toBe('');
});
it('不知道选题时调用真实接口，选中建议后带入受众和来源，但不直接创建',async()=>{
 recommend.mockResolvedValue({id:'idea',notices:[],sources:[],topics:[{title:'先整理封面',audience:'第一次做作品集的人',hook:'封面先删掉一半字',outline:['展示前后'],reason:'有现成素材',sourceIds:[]}]});render(<AccountTaskForm profileId="p" profile={profile} onCreated={created}/>);next();fireEvent.click(screen.getByRole('button',{name:/15 分钟/}));fireEvent.click(screen.getByRole('button',{name:'不知道，帮我想三个选题'}));fireEvent.click(await screen.findByRole('button',{name:'先试这个选题'}));expect((screen.getByLabelText('想帮助哪一类人') as HTMLTextAreaElement).value).toBe('第一次做作品集的人');expect(create).not.toHaveBeenCalled();next();next();fireEvent.click(screen.getByRole('button',{name:/小红书 · 图文/}));fireEvent.click(screen.getByRole('button',{name:'确认这次试做，去找参考'}));await waitFor(()=>expect(create).toHaveBeenCalledWith(expect.objectContaining({ideaSourceId:'idea',topic:'先整理封面'})));
});
it('空经历不放行，选视频才问出镜偏好',()=>{
 render(<AccountTaskForm profileId="p" onCreated={created}/>);next();expect(screen.getByRole('alert')).toBeTruthy();expect(screen.queryByText('今天愿意花多少时间？')).toBeNull();
 fireEvent.change(screen.getByLabelText('自己的真实经历'),{target:{value:'做过排班'}});next();fireEvent.click(screen.getByRole('button',{name:/30 分钟/}));fireEvent.change(screen.getByLabelText('这条具体讲什么'),{target:{value:'排班步骤'}});next();fireEvent.click(screen.getByRole('button',{name:'还不确定，先帮助遇到相似问题的人'}));fireEvent.click(screen.getByRole('button',{name:'目前只有经历，素材稍后补'}));fireEvent.click(screen.getByRole('button',{name:/抖音 · 视频/}));expect(screen.getByText('你愿意怎样表达？')).toBeTruthy();expect(create).not.toHaveBeenCalled();
});

it('确认页展示视频表达与来自上一条的观察、验证方向，允许逐项返回修改',()=>{
 render(<AccountTaskForm profileId="p" profile={profile} sourceTaskId="previous" observation="读者想先看结果" onCreated={created}/>);next();fireEvent.click(screen.getByRole('button',{name:/只改开头/}));fill();fireEvent.click(screen.getByRole('button',{name:'修改平台'}));fireEvent.click(screen.getByRole('button',{name:/抖音 · 视频/}));fireEvent.click(screen.getByRole('button',{name:/可以配音，不出镜/}));expect(screen.getByText('读者想先看结果')).toBeTruthy();expect(screen.getByText('只改开头')).toBeTruthy();expect(screen.getByText('可以配音，不出镜')).toBeTruthy();for(const name of ['修改观察','修改验证','修改表达','修改选题'])expect(screen.getByRole('button',{name})).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'修改表达'}));expect(screen.getByRole('heading',{name:'你愿意怎样表达？'})).toBeTruthy();expect(create).not.toHaveBeenCalled();
});
