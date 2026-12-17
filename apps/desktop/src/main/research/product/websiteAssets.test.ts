import {beforeEach,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({
  active:vi.fn(),save:vi.fn(),list:vi.fn(),id:vi.fn(),emit:vi.fn(),
}));
vi.mock('electron',()=>({app:{getPath:()=>'.'},BrowserWindow:vi.fn(),session:{}}));
vi.mock('../../events',()=>({emitToRenderer:mock.emit}));
vi.mock('../../repo',()=>({getActiveProfile:mock.active,getActiveProfileId:mock.id,listAssets:mock.list,addAsset:mock.save}));
import {finishProductAssets,saveStagedWebsite,stagedWebsite} from './websiteAssets';
import {invalidateSessionWork} from '../../sessionWork';

const url='https://example.org/';
const scan={profileId:'p',url,items:[{id:'a',type:'text' as const,title:'产品介绍',description:'说明',source:url}],expires:Date.now()+300000};
beforeEach(()=>{
  invalidateSessionWork();
  vi.clearAllMocks();
  mock.active.mockResolvedValue({id:'p',kind:'product',url});
  mock.id.mockReturnValue('p');
  mock.list.mockResolvedValue([]);
  mock.save.mockResolvedValue({inserted:true});
});

it('saves automatically after reading and skips an existing item',async()=>{
  expect(await finishProductAssets(scan)).toContain('新增 1');
  mock.list.mockResolvedValue([mock.save.mock.calls[0][0]]);
  expect(await finishProductAssets(scan)).toContain('已存在 1');
  expect(mock.save).toHaveBeenCalledTimes(1);
});
it('waits for a new product profile and consumes the staged page once',async()=>{
  mock.active.mockResolvedValueOnce(null);
  await finishProductAssets({...scan,profileId:''});
  expect(stagedWebsite()).toBe(url);
  expect(mock.save).not.toHaveBeenCalled();
  await saveStagedWebsite('p');
  await saveStagedWebsite('p');
  expect(mock.save).toHaveBeenCalledTimes(1);
});
it('never writes across sites, profiles or cancelled reads',async()=>{
  await finishProductAssets({...scan,url:'https://other.example.org/'});
  await finishProductAssets({...scan,profileId:'other'});
  await expect(finishProductAssets(scan,AbortSignal.abort())).rejects.toThrow();
  expect(mock.save).not.toHaveBeenCalled();
});
