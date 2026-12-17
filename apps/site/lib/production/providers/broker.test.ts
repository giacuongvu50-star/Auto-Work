import {beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),previous:vi.fn()}));
vi.mock('@/lib/db/client',()=>({getPool:()=>({query:mock.query})}));
vi.mock('@/lib/ai/executeMiniMax',()=>({executeMiniMax:mock.execute}));
vi.mock('@/lib/ai/mediaUsage',()=>({previousMediaRequest:mock.previous}));
vi.mock('../config',()=>({seal:()=>'',unseal:()=>({shots:[{path:'/v2/video_generation',body:{}}]})}));
import {brokerOperation} from './broker';
const job={id:'job',user_id:'user',kind:'trial',status:'running',round_id:'round',payload_encrypted:''} as any;
describe('production provider failure evidence',()=>{
 beforeEach(()=>{vi.clearAllMocks();mock.query.mockResolvedValue({rows:[],rowCount:1});});
 it('retains a safe balance reason and definitive rejection behind the proxy 502',async()=>{
  mock.execute.mockResolvedValue(Response.json({code:'MEDIA_PROVIDER_BALANCE',error:'fixed message'},{status:502}));
  mock.previous.mockResolvedValue({status:'rejected',task_id:null});
  await expect(brokerOperation(job,0,'submit')).rejects.toThrow('MEDIA_PROVIDER_BALANCE');
  expect(mock.query.mock.calls.some(([sql])=>sql.includes("status='rejected'"))).toBe(true);
  expect(mock.query).toHaveBeenCalledWith(expect.stringContaining('SET error_code=$2'),['job','MEDIA_PROVIDER_BALANCE']);
 });
 it('keeps an ambiguous submission unresolved and never stores arbitrary provider text',async()=>{
  mock.execute.mockResolvedValue(Response.json({code:'raw secret or URL',error:'private'},{status:502}));
  mock.previous.mockResolvedValue({status:'pending',task_id:null});
  await expect(brokerOperation(job,0,'submit')).rejects.toThrow('PROVIDER_OPERATION_FAILED');
  expect(mock.query.mock.calls.some(([sql])=>sql.includes("status='rejected'"))).toBe(false);
  expect(JSON.stringify(mock.query.mock.calls)).not.toContain('private');
  expect(JSON.stringify(mock.query.mock.calls)).not.toContain('raw secret');
 });
});
