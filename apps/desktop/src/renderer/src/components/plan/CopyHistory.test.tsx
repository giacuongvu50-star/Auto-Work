// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import CopyHistory from './CopyHistory';
afterEach(cleanup);
it('文案历史只显示当前方案；点击恢复只载入草稿',async()=>{
 const current={id:'r',variantId:'v',savedAt:1,title:'旧标题',body:'旧正文',hashtags:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{history:async()=>[current,{...current,id:'other',variantId:'other',title:'其他方案'}]}}});
 const restore=vi.fn();render(<CopyHistory contentId="c" variantId="v" revision="now" onRestore={restore}/>);
 await screen.findByText('文案历史 · 1 版');expect(screen.queryByText(/其他方案/)).toBeNull();expect(restore).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('文案历史 · 1 版'));fireEvent.click(screen.getByText(/旧标题/, {selector:"summary"}));
 fireEvent.click(screen.getByRole('button',{name:'以此版本继续编辑'}));expect(restore).toHaveBeenCalledWith(current);
});
it('选择对比并排显示差异，不自动保存或恢复',async()=>{
 const copy={id:'r2',variantId:'v',savedAt:1,title:'之前标题',body:'旧正文',hashtags:[]};Object.defineProperty(window,'gravity',{configurable:true,value:{content:{history:async()=>[copy]}}});const restore=vi.fn();render(<CopyHistory contentId="c" variantId="v" revision={JSON.stringify(['新标题','新正文',[]])} onRestore={restore}/>);
 await screen.findByText('文案历史 · 1 版');fireEvent.click(screen.getByText('文案历史 · 1 版'));fireEvent.change(screen.getByLabelText('选择对比文案'),{target:{value:'r2'}});expect(screen.getByRole('region',{name:'历史版本'})).toHaveTextContent('旧正文');expect(screen.getByRole('region',{name:'当前版本'})).toHaveTextContent('新正文');expect(restore).not.toHaveBeenCalled();
});
