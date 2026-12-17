// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {useState} from 'react';
import {ReferenceRegionPicker} from './ReferenceRegionPicker';
import type {ReferenceRegion} from '@gravity/core';
afterEach(cleanup);
it('selects presets, keyboard-adjustable bounds and resets to the complete frame',async()=>{
 Object.assign(window,{gravity:{guidedVideo:{preview:vi.fn().mockResolvedValue('/preview.webm')}}});
 const change=vi.fn();function Fixture(){const [region,set]=useState<ReferenceRegion>();return <ReferenceRegionPicker taskId="t" assetId="a" region={region} disabled={false} onPosition={()=>{}} onChange={r=>{change(r);set(r);}}/>;}
 render(<Fixture/>);await screen.findByLabelText('原始参考画面');
 fireEvent.click(screen.getByRole('button',{name:'下半部分'}));expect(change).toHaveBeenLastCalledWith({x:0,y:.5,width:1,height:.5});
 expect(screen.getByRole('button',{name:'下半部分'}).getAttribute('aria-pressed')).toBe('true');
 fireEvent.change(screen.getByLabelText('选区宽度'),{target:{value:'.4'}});expect(change).toHaveBeenLastCalledWith({x:0,y:.5,width:.4,height:.5});
 fireEvent.click(screen.getByRole('button',{name:'整个画面'}));expect(change).toHaveBeenLastCalledWith(undefined);
 expect(screen.getByText(/声音仍保留原视频音轨/)).toBeTruthy();
});
