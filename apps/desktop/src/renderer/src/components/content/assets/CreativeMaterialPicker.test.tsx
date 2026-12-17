// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import CreativeMaterialPicker from './CreativeMaterialPicker';
afterEach(cleanup);
const assets = [{id:'one',title:'产品截图',type:'image',filePath:'/assets/one.png'}, {id:'two',title:'演示视频',type:'video',filePath:'/assets/two.mp4'}] as any;
it('先从素材库勾选确认，取消不会写入；上传入口独立',async()=>{
  const save=vi.fn().mockResolvedValue(undefined),upload=vi.fn().mockResolvedValue(undefined);
  render(<CreativeMaterialPicker assets={assets} selected={[]} disabled={false} onSave={save} onUpload={upload}/>);
  fireEvent.click(screen.getByText('从素材库选择'));
  expect(upload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox',{name:/产品截图/}));
  fireEvent.click(screen.getByText('取消'));expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('从素材库选择'));
  fireEvent.click(screen.getByRole('checkbox',{name:/演示视频/}));
  fireEvent.click(screen.getByText('确认关联'));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(['two']));
  await waitFor(()=>expect(screen.queryByLabelText('素材库选择器')).toBeNull());
  fireEvent.click(screen.getByText('从素材库选择'));fireEvent.click(screen.getByText('上传新素材'));
  await waitFor(()=>expect(upload).toHaveBeenCalledTimes(1));
});
it('取消关联仅保存剩余编号，失败保留结果并提示',async()=>{
  const save=vi.fn().mockRejectedValue(Error('保存失败'));
  render(<CreativeMaterialPicker assets={assets} selected={['one','two']} disabled={false} onSave={save} onUpload={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'取消关联：产品截图'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(['two']));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','保存失败');
  expect(screen.getByText('产品截图')).toBeTruthy();
});

it('PPT 内容用途和所选页面一次确认，保留用户调整顺序',async()=>{
 const doc={id:'doc',title:'产品演示.pptx',type:'text',filePath:'/assets/doc.pptx',body:'第 1 页 功能介绍'} as any;
 const pages=[{id:'p1',title:'第1页',type:'screenshot',filePath:'/assets/p1.png',tags:['document-page']},{id:'p2',title:'第2页',type:'screenshot',filePath:'/assets/p2.png',tags:['document-page']}] as any;
 const preview=vi.fn().mockResolvedValue(pages);Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{documentPages:preview}}});
 const save=vi.fn().mockResolvedValue(undefined);
 render(<CreativeMaterialPicker assets={[]} selected={[]} disabled={false} onSave={save} onUpload={vi.fn()} documentConfig={{taskId:'t',kind:'image',documents:[doc],selected:[]}}/>);
 fireEvent.click(screen.getByText('从素材库选择'));fireEvent.click(screen.getByRole('checkbox',{name:'参考内容'}));
 fireEvent.click(screen.getByRole('button',{name:'使用页面画面'}));
 fireEvent.click(await screen.findByRole('checkbox',{name:/第 1 页$/}));fireEvent.click(screen.getByRole('checkbox',{name:/第 2 页$/}));
 fireEvent.click(screen.getByRole('button',{name:'上移画面 2'}));fireEvent.click(screen.getByText('确认关联'));
 await waitFor(()=>expect(save).toHaveBeenCalledWith(['p2','p1'],['doc']));
});

it('第七份素材可继续选择并保存，显示素材份数而非成品配额',async()=>{
 const many=Array.from({length:8},(_,i)=>({id:`m${i}`,title:`素材${i+1}`,type:'image',filePath:`/assets/${i}.png`})) as any;
 const save=vi.fn().mockResolvedValue(undefined);
 render(<CreativeMaterialPicker assets={many} selected={many.slice(0,6).map((a:any)=>a.id)} disabled={false} onSave={save} onUpload={vi.fn()}/>);
 fireEvent.click(screen.getByText('从素材库选择'));
 const seventh=screen.getByRole('checkbox',{name:/素材7/}) as HTMLInputElement;
 expect(seventh.disabled).toBe(false);fireEvent.click(seventh);
 expect(screen.getByRole('heading',{name:'选择本次创作素材 · 已选 7 份'})).toBeTruthy();
 fireEvent.click(screen.getByText('确认关联'));
 await waitFor(()=>expect(save).toHaveBeenCalledWith(many.slice(0,7).map((a:any)=>a.id)));
});

it('文档页面可以成为第七份素材，并与图片一起确认',async()=>{
 const many=Array.from({length:6},(_,i)=>({id:`m${i}`,title:`图片${i+1}`,type:'image',filePath:`/assets/${i}.png`})) as any;
 const doc={id:'doc',title:'说明.pdf',type:'text',filePath:'/assets/doc.pdf',body:'产品说明'} as any;
 const page={id:'page',title:'第1页',type:'screenshot',filePath:'/assets/page.png',tags:['document-page']};
 Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{documentPages:vi.fn().mockResolvedValue([page])}}});
 const save=vi.fn().mockResolvedValue(undefined),ids=many.map((a:any)=>a.id);
 render(<CreativeMaterialPicker assets={many} selected={ids} disabled={false} onSave={save} onUpload={vi.fn()} documentConfig={{taskId:'t',kind:'image',documents:[doc],selected:[]}}/>);
 fireEvent.click(screen.getByText('从素材库选择'));fireEvent.click(screen.getByRole('button',{name:'使用页面画面'}));
 const checkbox=await screen.findByRole('checkbox',{name:/第 1 页$/}) as HTMLInputElement;
 expect(checkbox.disabled).toBe(false);fireEvent.click(checkbox);fireEvent.click(screen.getByText('确认关联'));
 await waitFor(()=>expect(save).toHaveBeenCalledWith([...ids,'page'],[]));
});

it('素材池满时明确提示原因，取消一项后可继续选择',()=>{
 const many=Array.from({length:31},(_,i)=>({id:`m${i}`,title:`素材${i+1}`,type:'image'})) as any;
 render(<CreativeMaterialPicker assets={many} selected={many.slice(0,30).map((a:any)=>a.id)} disabled={false} onSave={vi.fn()} onUpload={vi.fn()}/>);
 fireEvent.click(screen.getByText('从素材库选择'));
 const next=screen.getByRole('checkbox',{name:/^素材31\s*图片$/}) as HTMLInputElement;
 expect(next.disabled).toBe(true);expect(screen.getByRole('status').textContent).toContain('素材池容量');
 fireEvent.click(screen.getByRole('checkbox',{name:/^素材1\s*图片$/}));expect(next.disabled).toBe(false);fireEvent.click(next);
 expect(screen.getByRole('heading',{name:'选择本次创作素材 · 已选 30 份'})).toBeTruthy();
});
