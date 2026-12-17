// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import VedmaxGraph from './VedmaxGraph';
import {publishWorkflow} from '@/lib/admin/vedmaxActions';
import {initial,parseWorkflow,resolveInputs} from '../../../../packages/core/src/admin/vedmaxWorkflow';
vi.mock('@/lib/admin/vedmaxActions',()=>({publishWorkflow:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks();});

it('rewires a branch as a draft, publishes explicitly, and reports stale revisions',async()=>{
  vi.mocked(publishWorkflow).mockResolvedValue(false);
  render(<VedmaxGraph published={{revision:4,graph:initial}}/>);
  fireEvent.click(screen.getByLabelText('提示词组装输出端口'));
  fireEvent.click(screen.getByLabelText('分镜生成输入端口'));
  fireEvent.change(screen.getByLabelText('默认画面比例'),{target:{value:'9:16'}});
  expect(publishWorkflow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'发布工作流'}));
  await screen.findByText('已有新版本，请刷新后重新编辑。');
  expect(publishWorkflow).toHaveBeenCalledWith(4,{...initial,video:{input:'prepared',ratio:'9:16'}});
  fireEvent.click(screen.getByRole('button',{name:'撤销修改'}));
  expect(screen.getByText('与已发布版本一致')).toBeTruthy();
});

it('preserves explicit inputs, resolves the selected edge and rejects unsupported values',()=>{
  const graph=parseWorkflow({...initial,whitespace:'trim',video:{input:'prepared',ratio:'9:16'}});
  expect(resolveInputs(graph,'image',' a ')).toEqual({prompt:' a ',aspect_ratio:'1:1'});
  expect(resolveInputs(graph,'video',' a ')).toEqual({prompt:'a',aspect_ratio:'9:16'});
  expect(resolveInputs(graph,'video',' a ','16:9').aspect_ratio).toBe('16:9');
  expect(()=>parseWorkflow({...graph,image:{input:'video',ratio:'1:1'}})).toThrow();
});

it('edits branch requirements in order and previews the same prompt used for generation',()=>{
  render(<VedmaxGraph published={{revision:0,graph:initial}}/>);
  const add=screen.getByRole('button',{name:'添加生成要求'});
  fireEvent.click(add);
  expect((screen.getByRole('button',{name:'发布工作流'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('要求 1'),{target:{value:'自然光'}});
  fireEvent.click(add);
  fireEvent.change(screen.getByLabelText('要求 2'),{target:{value:'中景'}});
  fireEvent.click(screen.getAllByRole('button',{name:'上移'})[1]);
  fireEvent.change(screen.getByLabelText('测试用提示词'),{target:{value:'街角'}});
  expect(document.querySelector('output')?.textContent).toBe('街角\n\n中景\n\n自然光');
  fireEvent.click(screen.getByRole('button',{name:'移除要求 1'}));
  expect(document.querySelector('output')?.textContent).toBe('街角\n\n自然光');
});

it('previews mixed references per shot and blocks publishing incompatible mappings', () => {
  render(<VedmaxGraph published={{revision:0,graph:initial}}/>);
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*分镜编排/}));
  fireEvent.change(screen.getByLabelText('后续分镜'),{target:{value:'previous'}});
  const preview = () => JSON.parse(document.querySelector('output')!.textContent!);
  expect(preview()).toMatchObject({duration_seconds:6, reference_image_urls:['人物参考图','上一镜尾帧'], reference_video_url:'上传的参考视频'});
  fireEvent.change(screen.getByLabelText('预览分镜'),{target:{value:'1'}});
  expect(preview().reference_image_urls).toEqual(['人物参考图']);
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*参考素材映射/}));
  fireEvent.change(screen.getByLabelText('视频图片输入'),{target:{value:'first'}});
  expect(screen.getByRole('alert').textContent).toContain('参考视频');
  expect((screen.getByRole('button',{name:'发布工作流'}) as HTMLButtonElement).disabled).toBe(true);
  expect(publishWorkflow).not.toHaveBeenCalled();
});

it('publishes the initial definition and undoes subsequent edits to the confirmed version',async()=>{
  vi.mocked(publishWorkflow).mockResolvedValue(true);
  render(<VedmaxGraph published={{revision:0,graph:initial}}/>);
  fireEvent.click(screen.getByRole('button',{name:'发布工作流'}));
  await screen.findByText('已发布 v1');
  expect(publishWorkflow).toHaveBeenCalledWith(0,initial);
  fireEvent.change(screen.getByLabelText('默认画面比例'),{target:{value:'9:16'}});
  fireEvent.click(screen.getByRole('button',{name:'撤销修改'}));
  expect((screen.getByLabelText('默认画面比例') as HTMLSelectElement).value).toBe('1:1');
  fireEvent.click(screen.getByRole('button',{name:'发布工作流'}));
  expect(publishWorkflow).toHaveBeenCalledTimes(1);
});

it('switches production paths and opens the corresponding settings without losing the draft',()=>{
  render(<VedmaxGraph published={{revision:2,graph:initial}}/>);
  fireEvent.change(screen.getByLabelText('默认画面比例'),{target:{value:'9:16'}});
  fireEvent.click(screen.getByRole('button',{name:'视频制作向导'}));
  fireEvent.click(screen.getByRole('button',{name:/生成并核对试片/}));
  expect(screen.getByRole('link',{name:'查看生成请求'}).getAttribute('href')).toBe('/admin/production');
  fireEvent.click(screen.getByRole('button',{name:'Vedmax 分镜队列'}));
  fireEvent.click(screen.getByRole('button',{name:/编排逐镜请求/}));
  fireEvent.click(screen.getByRole('button',{name:'参考素材映射'}));
  expect(screen.getByLabelText('视频图片输入')).toBeTruthy();
  expect(screen.getByText('有未发布修改')).toBeTruthy();
  expect(publishWorkflow).not.toHaveBeenCalled();
});

it('keeps sample media across mapping and shot previews without changing the workflow',()=>{
  render(<VedmaxGraph published={{revision:2,graph:initial}}/>);
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*参考素材映射/}));
  const preview=screen.getByText(/^预览素材映射/).closest('details')!;
  expect(preview.open).toBe(false);
  fireEvent.click(screen.getByText(/^预览素材映射/));
  fireEvent.click(screen.getByLabelText('示例视频'));
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*分镜编排/}));
  expect((screen.getByLabelText('示例视频') as HTMLInputElement).checked).toBe(false);
  expect(document.querySelector('output')!.textContent).not.toContain('reference_video_url');
  expect(screen.getByText('与已发布版本一致')).toBeTruthy();
});

it('returns to clean when implicit defaults are restored manually',()=>{
  render(<VedmaxGraph published={{revision:3,graph:initial}}/>);
  const model=screen.getByLabelText('默认模型');
  fireEvent.change(model,{target:{value:'codex-image'}});
  expect(screen.getByText('有未发布修改')).toBeTruthy();
  fireEvent.change(model,{target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'添加生成要求'}));
  fireEvent.click(screen.getByRole('button',{name:'移除要求 1'}));
  expect(screen.getByText('与已发布版本一致')).toBeTruthy();
});

it('retains preview inputs across read-only nodes and shows the ordered input mapping',()=>{
  render(<VedmaxGraph published={{revision:3,graph:initial}}/>);
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*参考素材映射/}));
  fireEvent.click(screen.getByText(/^预览素材映射/));
  fireEvent.click(screen.getByLabelText('示例风格图'));
  expect(screen.getByRole('region',{name:'节点设置'}).querySelector('dl')?.textContent).toContain('参考图 1风格参考图参考图 2人物参考图');
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*结果交付/}));
  fireEvent.click(screen.getByRole('button',{name:/Gravity.*参考素材映射/}));
  expect((screen.getByLabelText('示例风格图') as HTMLInputElement).checked).toBe(true);
});

it('restores unfinished edits on reload and clears the saved draft on discard',()=>{
  const props={draftScope:'reload-test',published:{revision:2,graph:initial}};
  const first=render(<VedmaxGraph {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'添加生成要求'}));
  first.unmount();
  const second=render(<VedmaxGraph {...props}/>);
  expect(screen.getByLabelText('要求 1')).toBeTruthy();
  expect((screen.getByRole('button',{name:'发布工作流'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'撤销修改'}));
  second.unmount();
  render(<VedmaxGraph {...props}/>);
  expect(screen.queryByLabelText('要求 1')).toBeNull();
});

it('keeps a restored older draft available for inspection without allowing it to overwrite a new revision',()=>{
  const props={draftScope:'conflict-test',published:{revision:1,graph:initial}};
  const first=render(<VedmaxGraph {...props}/>);
  fireEvent.change(screen.getByLabelText('默认画面比例'),{target:{value:'9:16'}});
  first.unmount();
  render(<VedmaxGraph {...props} published={{revision:2,graph:initial}}/>);
  expect((screen.getByLabelText('默认画面比例') as HTMLSelectElement).value).toBe('9:16');
  expect(screen.getByRole('alert').textContent).toContain('基于 v1');
  expect((screen.getByRole('button',{name:'发布工作流'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'撤销修改'}));
  expect(screen.queryByRole('alert')).toBeNull();
});
