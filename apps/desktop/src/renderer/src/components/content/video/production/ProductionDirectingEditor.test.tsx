// @vitest-environment jsdom
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {emptyDirecting} from '@gravity/core';
import Editor from './ProductionDirectingEditor';
const api={state:vi.fn(),save:vi.fn(),character:vi.fn(),draft:vi.fn(),frame:vi.fn()};
const saved=vi.fn(),dirty=vi.fn();
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();api.state.mockResolvedValue({record:null,characters:[],images:[]});Object.defineProperty(window,'gravity',{configurable:true,value:{productionStudio:api}});});afterEach(cleanup);
function open(){render(<Editor taskId="t" profileId="p" intent="小林开门" mode="idea" ratio="9:16" disabled={false} onSaved={saved} onDirty={dirty}/>);fireEvent.click(screen.getByText('人物、剧本与分镜预览'));}
it('编辑保存到任务资料，不自动调用图片或视频生成',async()=>{
 open();await screen.findByRole('textbox',{name:'故事梗概'});fireEvent.change(screen.getByRole('textbox',{name:'故事梗概'}),{target:{value:'小林出门遇见朋友'}});
 api.save.mockResolvedValue({revision:'r',plan:{...emptyDirecting(),synopsis:'小林出门遇见朋友'},previews:{}});
 fireEvent.click(screen.getByRole('button',{name:'保存人物、剧本与分镜'}));await waitFor(()=>expect(saved).toHaveBeenCalled());
 expect(api.save).toHaveBeenCalledWith('t',null,expect.objectContaining({synopsis:'小林出门遇见朋友'}));expect(api.frame).not.toHaveBeenCalled();
});
it('保存失败保留草稿；辅助剧本不自动保存',async()=>{
 open();await screen.findByRole('textbox',{name:'故事梗概'});fireEvent.change(screen.getByRole('textbox',{name:'故事梗概'}),{target:{value:'自己的剧情'}});
 api.save.mockRejectedValue(Error('网络中断'));fireEvent.click(screen.getByRole('button',{name:'保存人物、剧本与分镜'}));await screen.findByRole('alert');expect(screen.getByDisplayValue('自己的剧情')).toBeTruthy();
 api.draft.mockResolvedValue({...emptyDirecting(),synopsis:'新草稿'});fireEvent.click(screen.getByRole('button',{name:'根据想法完善人物与剧本'}));await screen.findByDisplayValue('新草稿');expect(api.save).toHaveBeenCalledTimes(1);
});
