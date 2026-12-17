import { describe, expect, it } from "vitest";
import { readRecordFilter, recordLink } from "./records";
import { DRAFT_TTL, readDraft } from "./drafts";
import { actionResultUrl, safeAdminReturnTo } from "./returnTo";
import { decodePreview, encodePreview, readPolicyInput } from "./operationPreview";

describe("管理员检索与草稿边界",()=>{
  it("拒绝无效日期与倒置范围，使用 UTC 的包含结束日区间",()=>{
    expect(readRecordFilter({paymentfrom:"2026-02-30"},"payment",[]).error).toBeTruthy();
    expect(readRecordFilter({paymentfrom:"2026-10-13",paymentto:"2026-10-12"},"payment",[]).error).toBeTruthy();
    const valid=readRecordFilter({paymentfrom:"2026-10-01",paymentto:"2026-10-13",paymentpage:"1e99"},"payment",[]);
    expect(valid.from?.toISOString()).toBe("2026-10-01T00:00:00.000Z");expect(valid.until?.toISOString()).toBe("2026-10-14T00:00:00.000Z");expect(valid.page).toBe(1);
  });
  it("重复查询参数统一取首值，避免数组导致页面崩溃",()=>{
    expect(readRecordFilter({paymentq:[" one ","two"],paymentpage:["2","3"],paymentstatus:["mock","live"]},"payment",["mock","live"])).toMatchObject({query:"one",page:2,status:"mock"});
  });
  it("两个列表独立保留筛选，翻页剔除操作反馈",()=>{
    const link=recordLink("/admin/billing",{invoiceq:"old",paymentstatus:"mock",ok:"saved",_form:"x"},{invoicepage:2},"#invoicerecords");
    expect(link).toContain("invoiceq=old");expect(link).toContain("paymentstatus=mock");expect(link).toContain("invoicepage=2");expect(link).not.toContain("ok=");
  });
  it("草稿只能恢复当前路径白名单字段，过期或损坏时拒绝",()=>{
    const draft={at:100,route:"/admin/plans",values:{value:"20",password:"secret"},baseline:{value:"10"},open:true};
    expect(readDraft(JSON.stringify(draft),"/admin/plans",["value"],200)?.values).toEqual({value:"20"});
    expect(readDraft(JSON.stringify(draft),"/admin/releases",["value"],200)).toBeNull();
    expect(readDraft(JSON.stringify(draft),"/admin/plans",["value"],101+DRAFT_TTL)).toBeNull();expect(readDraft("bad","/admin/plans",[],200)).toBeNull();
  });
  it("返回地址不可跳出控制台，结果保留业务筛选与锚点",()=>{
    for(const input of ["//evil.example/admin/users","/admin/users/../../outside","/admin/dashboard\\evil","/api/admin/logout","https://evil.example/admin/dashboard"])expect(safeAdminReturnTo(input)).toBe("/admin/dashboard#security");
    const form=new FormData();form.set("draftKey","policy");
    expect(actionResultUrl("/admin/releases?error=old#update-policy",{ok:"policy"},form)).toBe("/admin/releases?ok=policy&_form=policy#update-policy");
  });
});
describe("管理操作预览证明",()=>{
  const target={minimumSupportedVersion:"1.2.3",enforce:"hard" as const,message:"升级"};
  it("绑定会话、操作类型与完整目标，禁止篡改和过期",()=>{
    const token=encodePreview({kind:"policy",session:"session-one",target,fingerprint:"snapshot"},1000);
    expect(decodePreview(token,"session-one","policy",target,1001)?.fingerprint).toBe("snapshot");
    expect(decodePreview(token,"session-two","policy",target,1001)).toBeNull();
    expect(decodePreview(token,"session-one","dedupe",target,1001)).toBeNull();
    expect(decodePreview(token,"session-one","policy",{...target,enforce:"soft"},1001)).toBeNull();
    expect(decodePreview(token+"x","session-one","policy",target,1001)).toBeNull();
    expect(decodePreview(token,"session-one","policy",target,301000)).toBeNull();
  });
  it("完整版本号才可以进入预览，拒绝只通过前缀的版本",()=>{
    const form=new FormData();form.set("enforce","hard");
    for(const version of ["1.2.3garbage","1.2","01.2.3",""]){form.set("minimumSupportedVersion",version);expect(readPolicyInput(form)).toBeNull();}
    form.set("minimumSupportedVersion","1.2.3-beta.1");expect(readPolicyInput(form)?.minimumSupportedVersion).toBe("1.2.3-beta.1");
  });
});
