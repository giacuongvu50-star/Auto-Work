import {afterEach,expect,it,vi} from 'vitest';
const query=vi.hoisted(()=>vi.fn());vi.mock('@/lib/db/client',()=>({getPool:()=>({query})}));
import {GET} from './route';
afterEach(()=>vi.resetAllMocks());
it('数据库可用才就绪，失败不暴露连接信息',async()=>{
 query.mockResolvedValueOnce({rows:[]});expect((await GET()).status).toBe(200);
 query.mockRejectedValueOnce(new Error('private-db-credential'));const response=await GET();expect(response.status).toBe(503);expect(await response.text()).not.toContain('credential');
});
