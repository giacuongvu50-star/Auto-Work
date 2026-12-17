import {afterEach,expect,it,vi} from 'vitest';
import {searchCreativeReferences} from './creativeSearch';
afterEach(()=>vi.unstubAllGlobals());
it('只保留真实有效来源并去重，不编造媒体或热度',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({organic:[{title:'实例',link:'https://example.com',snippet:'作品简介'},{title:'重复',link:'https://example.com'},{title:'伪链接',link:'javascript:alert(1)'}]})}));
  expect(await searchCreativeReferences('test-only','产品 演示')).toEqual([{title:'实例',url:'https://example.com/',snippet:'作品简介'}]);
});
it('服务错误不能返回假参考',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({base_resp:{status_code:1004}})}));await expect(searchCreativeReferences('test-only','产品')).rejects.toThrow('搜索权限');});
