// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import LegacyCreativeArchive from './LegacyCreativeArchive';
afterEach(cleanup);
const work={id:'w',title:'钳多多存档',versions:[{id:'v1',title:'初稿',body:'初稿内容'},{id:'v2',title:'定稿',body:'最终脚本'}],media:[],messages:[]};
it('opens historical versions without restoring or generating content',async()=>{
 const list=vi.fn(async()=>[work]);Object.defineProperty(window,'gravity',{configurable:true,value:{creativeWorkspace:{list}}});
 render(<LegacyCreativeArchive profileId="p" query=""/>);fireEvent.click(await screen.findByRole('button',{name:'钳多多存档'}));expect(screen.getByText('最终脚本')).toBeTruthy();
 fireEvent.change(screen.getByLabelText('保存版本'),{target:{value:'v1'}});expect(screen.getByText('初稿内容')).toBeTruthy();expect(list).toHaveBeenCalledWith('p');
});
it('ignores an old profile response after switching profiles',async()=>{
 let finish!:(rows:unknown[])=>void;const list=vi.fn((profile)=>profile==='old'?new Promise(resolve=>{finish=resolve;}):Promise.resolve([]));
 Object.defineProperty(window,'gravity',{configurable:true,value:{creativeWorkspace:{list}}});
 const {rerender}=render(<LegacyCreativeArchive profileId="old" query=""/>);rerender(<LegacyCreativeArchive profileId="new" query=""/>);finish([work]);await waitFor(()=>expect(list).toHaveBeenCalledWith('new'));expect(screen.queryByText('钳多多存档')).toBeNull();
});
it('offers retry if archives cannot be read',async()=>{
 const list=vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue([work]);Object.defineProperty(window,'gravity',{configurable:true,value:{creativeWorkspace:{list}}});
 render(<LegacyCreativeArchive profileId="p" query=""/>);fireEvent.click(await screen.findByRole('button',{name:'重试'}));expect(await screen.findByRole('button',{name:'钳多多存档'})).toBeTruthy();
});
