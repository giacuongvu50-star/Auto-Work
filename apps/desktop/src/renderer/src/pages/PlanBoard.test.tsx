// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PlanBoard from './PlanBoard';
vi.mock('@/components/plan/TaskDetail',()=>({default:()=> <p>任务详情</p>}));
vi.mock('@/components/plan/UsageGuide',()=>({default:()=>null}));
const task = {id:'t1',planId:'plan',channel:'douyin',format:'video_script',topic:'已安排的视频',date:'2026-10-29',status:'todo',goal:'曝光'};
const addTask=vi.fn();
beforeEach(()=>{
 vi.clearAllMocks();addTask.mockResolvedValue({...task,id:'new'});
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{get:vi.fn().mockResolvedValue({plan:{id:'plan',startDate:'2026-10-29'},tasks:[task]}),onEvent:()=>()=>{},addTask},publish:{subscribe:()=>()=>{}}}});
});
afterEach(cleanup);
async function openForm(){render(<PlanBoard embedded/>);fireEvent.click(await screen.findByRole('button',{name:'新增任务'}));}
it('通用入口参考当前视频形式，所有平台可选，切换后仅提供兼容形式',async()=>{
 await openForm();
 expect(screen.queryByRole('button',{name:'新增抖音多图'})).toBeNull();
 expect(screen.getByRole('radio',{name:'抖音'})).toBeChecked();
 expect(screen.getByRole('radio',{name:'视频'})).toBeChecked();
 for(const channel of ['小红书','B站']){
  fireEvent.click(screen.getByRole('radio',{name:channel}));
  expect(screen.getByRole('radio',{name:'视频'})).toBeChecked();
  expect(screen.getByRole('radio',{name:'多图'})).toBeInTheDocument();
 }
 fireEvent.click(screen.getByRole('radio',{name:'知乎'}));
 expect(screen.getByRole('radio',{name:'长文'})).toBeChecked();
 expect(screen.queryByRole('radio',{name:'视频'})).toBeNull();
 expect(screen.queryByRole('radio',{name:'问答'})).toBeNull();
 expect(screen.getByRole('radio',{name:'长文'}).closest('label')).toHaveAttribute('data-format','article');
 expect(screen.getAllByRole('img',{name:'小红书'})[0]).toHaveAttribute('src','./brands/xiaohongshu.png');
});
it('明确取消收起表单、不保存，重新打开不带上次未提交内容',async()=>{
 await openForm();fireEvent.change(screen.getByLabelText('任务选题'),{target:{value:'未提交'}});
 expect(screen.queryByRole('button',{name:'新增任务'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'取消'}));
 expect(screen.queryByRole('form',{name:'新增任务'})).toBeNull();expect(addTask).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'新增任务'}));
 expect(screen.getByLabelText('任务选题')).toHaveValue('');
 fireEvent.keyDown(screen.getByLabelText('任务选题'),{key:'Escape'});
 expect(screen.queryByRole('form',{name:'新增任务'})).toBeNull();
});
it('按选择创建小红书视频，成功打开任务，不写测试用途',async()=>{
 const onOpenTask=vi.fn();render(<PlanBoard embedded onOpenTask={onOpenTask}/>);
 fireEvent.click(await screen.findByRole('button',{name:'新增任务'}));
 fireEvent.click(screen.getByRole('radio',{name:'小红书'}));
 fireEvent.change(screen.getByLabelText('任务选题'),{target:{value:'  下班后的一天  '}});
 fireEvent.change(screen.getByLabelText('任务日期'),{target:{value:'2026-10-30'}});
 fireEvent.click(screen.getByRole('button',{name:'创建任务'}));
 await waitFor(()=>expect(onOpenTask).toHaveBeenCalledOnce());
 expect(addTask).toHaveBeenCalledWith({date:'2026-10-30',channel:'xiaohongshu',format:'video_script',topic:'下班后的一天',angle:'',goal:'内容创作'});
});
it('失败保留表单内容，重试成功才关闭',async()=>{
 addTask.mockRejectedValueOnce(new Error('暂时离线'));
 await openForm();fireEvent.change(screen.getByLabelText('任务选题'),{target:{value:'我的选题'}});
 fireEvent.click(screen.getByRole('button',{name:'创建任务'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('暂时离线');
 expect(screen.getByLabelText('任务选题')).toHaveValue('我的选题');
 fireEvent.click(screen.getByRole('button',{name:'创建任务'}));
 expect(await screen.findByText('任务详情')).toBeInTheDocument();
});
it('创建期间禁用取消与重复提交，空白选题不能提交',async()=>{
 addTask.mockImplementation(()=>new Promise(()=>{}));await openForm();
 expect(screen.getByRole('button',{name:'创建任务'})).toBeDisabled();
 fireEvent.change(screen.getByLabelText('任务选题'),{target:{value:'选题'}});
 fireEvent.click(screen.getByRole('button',{name:'创建任务'}));
 expect(screen.getByRole('button',{name:'取消'})).toBeDisabled();
 expect(screen.getByRole('radio',{name:'小红书'})).toBeDisabled();
 fireEvent.submit(screen.getByRole('form',{name:'新增任务'}));
 expect(addTask).toHaveBeenCalledOnce();
});
