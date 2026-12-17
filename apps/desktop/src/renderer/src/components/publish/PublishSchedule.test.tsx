// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {useState} from 'react';
import {PublishSchedule,ScheduleActions,readSchedule,localDateTime} from './PublishSchedule';
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('默认立即排队，切换定时后使用本地日期，并拒绝空值与过去时间',()=>{
 function Harness(){const [v,setV]=useState<string|null>(null);return <PublishSchedule value={v} onChange={setV}/>;}
 render(<Harness/>);
 expect((screen.getByLabelText('立即排队') as HTMLInputElement).checked).toBe(true);
 fireEvent.click(screen.getByLabelText('定时发布'));
 expect((screen.getByLabelText(/日期与时间/) as HTMLInputElement).value).toBeTruthy();
 expect(readSchedule(null)).toBeUndefined();
 expect(()=>readSchedule('')).toThrow('未来');
 expect(()=>readSchedule('2000-01-01T00:00')).toThrow('未来');
 const future=localDateTime(Date.now()+3600000);expect(readSchedule(future)).toBe(new Date(future).getTime());
});
it('改期发送时间戳，取消需二次确认且只取消本条排期',async()=>{
 const changeSchedule=vi.fn().mockResolvedValue({ok:true}),onChanged=vi.fn().mockResolvedValue(undefined);
 Object.defineProperty(window,'gravity',{configurable:true,value:{publish:{changeSchedule}}});
 render(<ScheduleActions id="job" at={Date.now()+7200000} onChanged={onChanged}/>);
 fireEvent.click(screen.getByText('修改时间'));
 fireEvent.click(screen.getByText('保存时间'));
 await waitFor(()=>expect(onChanged).toHaveBeenCalledTimes(1));
 expect(changeSchedule.mock.calls[0][0]).toBe('job');expect(changeSchedule.mock.calls[0][1]).toBeGreaterThan(Date.now());
 fireEvent.click(screen.getByText('取消排期'));expect(changeSchedule).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByText('确认取消排期'));
 await waitFor(()=>expect(changeSchedule).toHaveBeenLastCalledWith('job',null));
});
it('服务端拒绝时保留编辑状态并显示原因',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{publish:{changeSchedule:vi.fn().mockRejectedValue(new Error('任务已开始执行'))}}});
 render(<ScheduleActions id="job" at={Date.now()+7200000} onChanged={vi.fn()}/>);
 fireEvent.click(screen.getByText('修改时间'));fireEvent.click(screen.getByText('保存时间'));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('任务已开始'));
 expect(screen.getByText('保存时间')).toBeTruthy();
});
