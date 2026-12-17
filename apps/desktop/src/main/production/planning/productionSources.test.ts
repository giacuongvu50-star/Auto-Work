import {expect,it,vi} from 'vitest';
import {productionSources} from './productionSources';

vi.mock('../../repo',()=>({
  getActiveProfile:async()=>({kind:'product',name:'钳多多'}),
  listAssets:async()=>[],
}));
vi.mock('../../creative/drafts/creativeWorks',()=>({recommendTaskWorks:vi.fn()}));

it.each([undefined,'chosen-video'])('制作剧本只使用任务指定的参考 %s',async reference=>{
  const {recommendTaskWorks}=await import('../../creative/drafts/creativeWorks');
  expect(await productionSources(reference,()=>{})).toEqual({
    sourceNotes:'钳多多',referenceId:reference,inspirationOnly:false,
  });
  expect(recommendTaskWorks).not.toHaveBeenCalled();
});
