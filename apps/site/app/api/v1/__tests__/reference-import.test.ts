import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from "vitest";
import {isPgAvailable} from "@/lib/db/__tests__/setup";
import {setupApiTests,teardownApiTests,cleanDb,seedUser,setActiveProfile,authedRequest} from "./helpers";
import {POST,GET} from "../assets/route";
const context=vi.hoisted(()=>({token:"",profile:"p-a"}));
// 只替换桌面传输层，真实导入逻辑、API 校验和 PostgreSQL 保存一起执行。
vi.mock("../../../../../desktop/src/main/repo",()=>({
  getActiveProfileId:()=>context.profile,
  addAsset:async(asset:unknown)=>{
    const response=await POST(authedRequest("http://localhost/api/v1/assets",{method:"POST",body:JSON.stringify({asset})},context.token));
    const body=await response.json();if(!response.ok)throw new Error(body.error);return body;
  },
}));
const suite=isPgAvailable()?describe:describe.skip;
suite("参考导入完整保存链路",()=>{
  beforeAll(setupApiTests);afterAll(teardownApiTests);beforeEach(cleanDb);
  it("导入后读回来源、同空间去重、跨空间独立保存",async()=>{
    const {token,userId}=await seedUser();context.token=token;context.profile="p-a";await setActiveProfile(userId,context.profile);
    const manager=await import("../../../../../desktop/src/main/collection/referenceManager");
    const note={platformNoteId:"a".repeat(24),platformUrl:"https://www.xiaohongshu.com/explore/"+"a".repeat(24),title:"收藏标题",authorName:"作者",thumbnailUrl:"https://example.com/cover.jpg",collectedAt:1};
    manager.setReferenceCollectorForAdapters({list:async()=>({items:[note],nextCursor:null})} as unknown as Parameters<typeof manager.setReferenceCollectorForAdapters>[0]);
    const read=async()=> (await(await GET(authedRequest("http://localhost/api/v1/assets",{},token))).json()).assets;
    expect(await manager.collectReferences("xiaohongshu","account",[note.platformNoteId])).toEqual({inserted:1,skipped:0,errors:[]});
    const first=await read();expect(first).toHaveLength(1);expect(first[0]).toMatchObject({source:"reference",filePath:null,profileId:"p-a",sourceMeta:{platformUrl:note.platformUrl,authorName:"作者",thumbnailUrl:note.thumbnailUrl}});
    expect(await manager.collectReferences("xiaohongshu","account",[note.platformNoteId])).toEqual({inserted:0,skipped:1,errors:[]});
    context.profile="p-b";await setActiveProfile(userId,context.profile);
    expect(await manager.collectReferences("xiaohongshu","account",[note.platformNoteId])).toEqual({inserted:1,skipped:0,errors:[]});
    const second=await read();expect(second).toHaveLength(1);expect(second[0].profileId).toBe("p-b");expect(second[0].id).not.toBe(first[0].id);
  });
});
