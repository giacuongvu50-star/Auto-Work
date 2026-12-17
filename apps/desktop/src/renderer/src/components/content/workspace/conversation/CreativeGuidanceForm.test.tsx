// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import CreativeGuidanceForm from './CreativeGuidanceForm';
afterEach(cleanup);
it('新用户先补充条件，不在点击继续时调用生成',()=>{const save=vi.fn();render(<CreativeGuidanceForm disabled={false} onSave={save}/>);fireEvent.click(screen.getByText('继续'));expect(screen.getByRole('alert').textContent).toContain('真实背景');expect(save).not.toHaveBeenCalled();});
it('解释选项并经过三步确认后保存；跟随任务平台',async()=>{const save=vi.fn().mockResolvedValue(undefined);render(<CreativeGuidanceForm platform="douyin" disabled={false} onSave={save}/>);fireEvent.change(screen.getByLabelText('你平时做什么，有哪些真实经历或作品？'),{target:{value:'上班族学做饭'}});fireEvent.change(screen.getByLabelText('做这个账号或这次内容，你希望得到什么？'),{target:{value:'分享真实过程'}});fireEvent.change(screen.getByLabelText('有哪些现成素材？每周能花多少时间？'),{target:{value:'手机，每周两晚'}});fireEvent.click(screen.getByText('继续'));expect(screen.queryByText('展示产品怎样解决问题')).toBeNull();fireEvent.click(screen.getByText('把一件事讲明白'));fireEvent.click(screen.getByText('继续'));expect(save).not.toHaveBeenCalled();fireEvent.click(screen.getByText('保存这次创作方向'));expect(save).toHaveBeenCalledWith(expect.objectContaining({purpose:'account',platform:'douyin',direction:'teach',presence:'hands'}));});
it('任务改平台后保留其他已确认条件，但保存跟随新任务平台',()=>{
 const saved={purpose:'account' as const,platform:'xiaohongshu' as const,background:'学做饭',audience:'',goal:'记录过程',resources:'手机',presence:'hands' as const,direction:'record' as const,effect:'result' as const,preferences:''};const save=vi.fn().mockResolvedValue(undefined);
 render(<CreativeGuidanceForm saved={saved} platform="douyin" disabled={false} onSave={save}/>);expect((screen.getByLabelText('这次发布到') as HTMLSelectElement).value).toBe('douyin');fireEvent.click(screen.getByText('继续'));fireEvent.click(screen.getByText('继续'));fireEvent.click(screen.getByText('保存这次创作方向'));expect(save).toHaveBeenCalledWith({...saved,platform:'douyin'});
});

it('产品引导收集场景、卖点、证据并提供独立表达方向',()=>{
 const save=vi.fn().mockResolvedValue(undefined);render(<CreativeGuidanceForm disabled={false} onSave={save}/>);
 fireEvent.change(screen.getByLabelText('这次的目标'),{target:{value:'product'}});
 fireEvent.change(screen.getByLabelText('你要介绍什么产品，有哪些可核实的信息？'),{target:{value:'收纳架'}});
 fireEvent.change(screen.getByLabelText('做这个账号或这次内容，你希望得到什么？'),{target:{value:'了解使用方法'}});
 fireEvent.change(screen.getByLabelText('有哪些产品照片、操作视频或证明材料？能补拍什么？'),{target:{value:'操作视频'}});
 fireEvent.click(screen.getByText('继续'));fireEvent.click(screen.getByText('继续'));expect(screen.getByRole('alert').textContent).toContain('证据');
 fireEvent.change(screen.getByLabelText('用户会在什么具体场景用它？'),{target:{value:'厨房整理'}});
 fireEvent.change(screen.getByLabelText('这次只讲清哪一个产品特点？'),{target:{value:'分层'}});
 fireEvent.change(screen.getByLabelText('有什么材料能证明？没有也可以写待补充'),{target:{value:'实拍照片'}});
 fireEvent.click(screen.getByText('继续'));expect(screen.queryByText('分享一个有依据的看法')).toBeNull();
 fireEvent.click(screen.getByText('讲清一项关键差别'));fireEvent.click(screen.getByText('继续'));fireEvent.click(screen.getByText('保存这次创作方向'));
 expect(save).toHaveBeenCalledWith(expect.objectContaining({purpose:'product',product:expect.objectContaining({approach:'compare',scene:'厨房整理',proof:'实拍照片'})}));
});
it.each(['zhihu','bilibili'])('创作条件保留%s渠道，不错误回退小红书',platform=>{
 render(<CreativeGuidanceForm platform={platform} disabled={false} onSave={vi.fn()}/>);
 expect((screen.getByLabelText('这次发布到') as HTMLSelectElement).value).toBe(platform);
});
