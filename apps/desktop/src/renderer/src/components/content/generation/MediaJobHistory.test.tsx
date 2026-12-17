// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import MediaJobHistory from './MediaJobHistory';
afterEach(cleanup);
it('查看旧批次不修改当前描述，只有显式恢复或交接才回调，保持图片页序',async()=>{
 const original={id:'old',createdAt:1,state:'succeeded',kind:'image',pages:[{index:1,input:{prompt:'旧第二张'},state:'succeeded',result:{ok:true,filePath:'/two.png'}},{index:0,input:{prompt:'旧第一张'},state:'succeeded',result:{ok:true,filePath:'/one.png'}}]};
 const restore=vi.fn(),use=vi.fn();render(<MediaJobHistory jobs={[original,{...original,id:'new',createdAt:2} ] as never} disabled={false} onRestore={restore} onUseMedia={use}/>);
 fireEvent.click(screen.getByText('制作历史 · 2 批'));
 const select=await screen.findByLabelText('历史生成批次');fireEvent.change(select,{target:{value:'old'}});
 expect(restore).not.toHaveBeenCalled();expect(use).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'恢复这批画面描述'}));expect(restore).toHaveBeenCalledWith(original);
 fireEvent.click(screen.getByRole('button',{name:'使用这批已完成素材准备发布'}));expect(use).toHaveBeenCalledWith(['/one.png','/two.png'],'image');
});
it('历史试片和占位图片不提供发布交接',async()=>{
 render(<MediaJobHistory jobs={[{id:'trial',createdAt:1,state:'succeeded',kind:'explain',pages:[{index:0,input:{presenter:{preview:true}},state:'succeeded',result:{filePath:'/preview.mp4',ok:true}}]}] as never} disabled={false} onUseMedia={vi.fn()}/>);
 fireEvent.click(screen.getByText('制作历史 · 1 批'));await screen.findByLabelText('历史生成批次');expect(screen.queryByRole('button',{name:'使用这批已完成素材准备发布'})).toBeNull();
});
it('两个版本并排查看，选择整批保留正确顺序',async()=>{
 const old={id:'a',createdAt:1,state:'succeeded',kind:'image',pages:[{index:0,input:{prompt:'旧描述'},state:'succeeded',result:{ok:true,filePath:'/a.png'}}]};const next={...old,id:'b',createdAt:2,pages:[{...old.pages[0],result:{ok:true,filePath:'/b.png'}}]};const use=vi.fn();render(<MediaJobHistory jobs={[old,next] as never} disabled={false} onUseMedia={use}/>);fireEvent.click(screen.getByText('制作历史 · 2 批'));fireEvent.change(await screen.findByLabelText('对比生成批次'),{target:{value:'a'}});expect(screen.getByLabelText('素材版本对比')).toBeTruthy();expect(use).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'使用右侧这批素材准备发布'}));expect(use).toHaveBeenCalledWith(['/a.png'],'image');
});
