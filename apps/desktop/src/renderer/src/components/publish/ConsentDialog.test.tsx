// @vitest-environment jsdom
//
// 盯的是**告知书里的每一处都必须是这一份、对这个人、按这套配置** ——
// 一份抬头写错平台的文书,比没有文书更糟:它会让人以为已经合规了。
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConsentDialog } from "./ConsentDialog";

afterEach(cleanup);

const base = {
  channel: "zhihu",
  freqPerDay: 2,
  humanizeMin: 45000,
  humanizeMax: 90000,
  onConfirm: () => {},
  onCancel: () => {},
};

/** 正文里数字被 <strong> 切开了,按整棵树取文本比逐个 getByText 稳 */
const docText = () => document.body.textContent ?? "";
const openNotice = () =>
  fireEvent.click(screen.getByRole("button", { name: "《自动发布风险告知及知情同意书》" }));

it("告知书写的是传入渠道 —— 不能拿小红书的文书让知乎用户签", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  expect(docText()).toContain("自动发布风险告知及知情同意书");
  // 抬头「适用渠道」与落款各出现一次
  expect(screen.getAllByText("知乎").length).toBeGreaterThanOrEqual(2);
  expect(docText()).not.toContain("小红书");
});

it("文书里的频率来自 props —— 换渠道换配置时,数字必须跟着换", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  expect(docText()).toContain("每日最多 2 条");
  // 毫秒要换算成秒:文书写「45~90 秒」,不写「45000~90000ms」
  expect(docText()).toContain("45~90 秒");
  expect(docText()).not.toContain("45000");
});

it("落款照实填:账号还没有、也还没签署时,留空栏而不是编一个", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  expect(docText()).toContain("知悉人(账号)");
  expect(docText()).toContain("———");
  expect(docText()).toContain("待确认");
});

it("已签署的账号回看时,落款给出账号与签署时间", () => {
  render(
    <ConsentDialog
      {...base}
      mode="view"
      accountName="我的知乎账号 1"
      consentedAt={new Date(2026, 8, 22, 10, 46).getTime()}
    />,
  );
  openNotice();
  expect(docText()).toContain("我的知乎账号 1");
  expect(docText()).toContain("2026-09-22 10:46");
  expect(docText()).not.toContain("待确认");
});

it("落款显示的是**当时签的那一版**,不是当前版本", () => {
  // 这是 issue #340 的核心修复点:原先落款恒显示 RISK_NOTICE.version(当前版本),
  // 于是一个签过 v1.0 的账号,回看时落款赫然写着当前版本 —— 落款是凭据,填错就是伪证。
  render(
    <ConsentDialog
      {...base}
      mode="view"
      accountName="我的知乎账号 1"
      consentedAt={new Date(2026, 8, 22, 10, 46).getTime()}
      consentedVersion="GRAVITY-AUTOPUB-RA-001@v1.0"
    />,
  );
  openNotice();
  expect(docText()).toContain("v1.0");
  // 当前版本是 v2.1,不能出现在落款里
  expect(docText()).not.toContain("GRAVITY-AUTOPUB-RA-001 · v2.1");
});

it("老账号有签署时间但没记版本 → 落款写「未记录」,不替它填当前版本", () => {
  render(
    <ConsentDialog
      {...base}
      mode="view"
      accountName="我的知乎账号 1"
      consentedAt={new Date(2026, 8, 22, 10, 46).getTime()}
      consentedVersion={null}
    />,
  );
  openNotice();
  expect(docText()).toContain("未记录");
  expect(docText()).not.toContain("GRAVITY-AUTOPUB-RA-001 · v1.0");
});

it("未签署时落款显示的是**即将签的**那一版", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  // 还没签 → 显示当前版本,因为这正是它马上要签的那一版(纸质表格也是预先印好版本号的)
  expect(docText()).toContain("GRAVITY-AUTOPUB-RA-001 · v2.1");
  expect(docText()).toContain("待确认");
});

it("第六条(四)承诺了修订后重新征求同意 —— 这句现在兑现得了", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  // 原先这里只能写到「将在产品内公布」,因为 consent_at 存不了版本(#340)。
  // 现在同意记录带上了版本,这句话才敢写。
  expect(docText()).toContain("重新征求您的同意");
});

it("法律适用与争议解决写进文书 —— 且不点名还没定的主体", () => {
  render(<ConsentDialog {...base} />);
  openNotice();
  expect(docText()).toContain("第七条【法律适用与争议解决】");
  expect(docText()).toContain("适用中华人民共和国法律");
  expect(docText()).toContain("运营方所在地有管辖权的人民法院");
  // 当前主体是个体工商户(docs/24 §6.1.9),还没升公司 —— 文书里不能出现具体主体名
  expect(docText()).not.toContain("有限公司");
});

it("只读回看没有确认按钮 —— 点不出任何副作用(评审 #180 M7)", () => {
  render(<ConsentDialog {...base} mode="view" />);
  expect(screen.queryByRole("button", { name: "同意并继续" })).toBeNull();
  expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
});

it("勾满三条之前不能确认 —— 知情同意的准入条件", () => {
  render(<ConsentDialog {...base} />);
  const confirm = screen.getByRole("button", { name: "同意并继续" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  for (const id of ["consent-a", "consent-b", "consent-c"]) {
    fireEvent.click(document.getElementById(id) as HTMLElement);
  }
  expect(confirm.disabled).toBe(false);
});
