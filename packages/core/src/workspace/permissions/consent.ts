// 引力场 Gravity · 自动发布知情同意的文书标识与版本判定
//
// **为什么这份常量在 core,不在渲染层**:它原先定义在
// `renderer/.../RiskNoticeDocument.tsx`(文书正文就在那儿),但版本号有**三个**用武之地,
// 其中一个在主进程:
//   - `main/publisher.ts` 发布前的硬门禁(账号同意的是不是现行版本)
//   - 渲染层的弹窗拦截与列表 Badge(`ReviewCenter` / `AccountsCenter`)
//   - 文书落款(显示**当时签署**的版本)
// 主进程 import 不到渲染层。常量留在那儿,主进程就只能各自抄一份 —— 「抄一份」
// 在这个仓库是已知的坏味道(见 `autoPublishSettings.ts` 开头:键名抄三份,
// 结果读写的键从来没对上过)。
//
// core 必须零 Electron / Node 依赖,这里只有纯常量与纯函数。

/**
 * 告知书标识 —— 标题、落款、版本比对都取它,是唯一来源。
 *
 * **改文书正文就必须改 `version`**,这不是形式主义:v2.0 的文本已经被人签过,
 * 换了文本却不换号,等于让两段不同的文字共用一个版本号 —— 那「版本号」本身
 * 就成了假的凭据。改了号,签过旧版的账号才会被判过期、重新征求。
 *
 * 这条链路上唯一会提醒你的地方是 `consent.test.ts` 里钉住 ref 格式的那条用例:
 * 它会在改版本号时变红,提醒你「改版本 = 要求全体重签」,以及去更新对应断言。
 */
export const RISK_NOTICE = {
  id: "GRAVITY-AUTOPUB-RA-001",
  /** v2.0 → v2.1:第六条(四)写入了「修订后重新征求同意」的承诺(同 2026-09-22 修订) */
  version: "v2.1",
  effectiveDate: "2026-09-22",
} as const;

/**
 * 落库用的同意凭据:`<文书编号>@<版本>`。
 *
 * 为什么合成一个字符串,而不是拆成 `notice_id` + `notice_version` 两列:
 * 同意记录要回答的只有一个问题 ——「当时签的,和我现在要你签的,是不是同一份」。
 * 合成串一次相等比较就够;而带上编号后,将来真出现第二份告知书(比如数据处理同意)
 * 也不会出现「两份文书的 v1.0 分不清」这种事。
 *
 * **两种写法都别用**:别在别处手拼这个串(会漏改),也别用 `RISK_NOTICE.version`
 * 单比较(丢了编号的区分度)。统一走这个函数。
 */
export function riskNoticeRef(): string {
  return `${RISK_NOTICE.id}@${RISK_NOTICE.version}`;
}

/**
 * 这条同意记录**是否需要重新征求同意**(签的不是现行版本)。
 *
 * `null` / `undefined` = **版本未知**,一律**不算**过期。
 *
 * 为什么:版本号是 2026-09-22 才开始记的,之前那批账号只有时间戳。他们当年看到的
 * 就是当时的文书 —— 不能因为我们现在开始记版本了,就把已有账号全拦一次弹窗。
 * 只有**存了版本、且与现行不符**才需要重新征求。这也让「老数据」的语义是明确的
 * 「未知」而不是被我们猜成某个版本。
 *
 * 注意它**不**判断「有没有同意过」—— 那是 `consentAt === null` 的事。调用方
 * 通常要两个一起判:`!account.consentAt || isConsentStale(account.consentVersion)`。
 */
export function isConsentStale(consentVersion: string | null | undefined): boolean {
  if (!consentVersion) return false;
  return consentVersion !== riskNoticeRef();
}

/**
 * 同意的三种状态。**为什么要分三态而不是一个 boolean**:
 * 「从未同意」和「告知书已更新过、需要重新确认」对用户是**完全不同的两件事** ——
 * 前者是准入问题(还没资格用),后者是重新确认问题(用得好好的,文书改版了)。
 * 提示文案、Badge 颜色、按钮都得分开。判定却只该有一份实现,于是把状态拆出来,
 * 让三处调用方各自去映射文案。
 */
export type ConsentState = "ok" | "never" | "stale";

/**
 * 只用结构类型入参,不 import `MediaAccount` —— 这样主进程(preload 之前的
 * 那一层)、渲染层、甚至未来的服务端都能直接传手里的对象,不必先凑出一个
 * 完整的 MediaAccount。
 *
 * `consentAt === null` 用**严格 null**:现有三处旧写法并不一致
 * (`publisher.ts` 是 `!account.consentAt`、`ReviewCenter.tsx` 是 `=== null`、
 * `AccountsCenter.tsx` 是 `!== null`),两边在 `consentAt = 0` 上会给出相反的结论。
 * 0 实际不会出现,但口径得写死一处,别留给下一个人猜。
 */
export function consentState(account: {
  consentAt: number | null;
  consentVersion?: string | null;
}): ConsentState {
  if (account.consentAt === null) return "never";
  return isConsentStale(account.consentVersion) ? "stale" : "ok";
}

/**
 * 要不要征求(或重新征求)同意 —— **三处闸门一律调它**,不要再各自写
 * `!account.consentAt` 之类的判断。`publisher.ts` 的发布硬拦、
 * `ReviewCenter` 的弹窗拦截、`AccountsCenter` 的 Badge 都走这里。
 */
export function needsConsent(account: {
  consentAt: number | null;
  consentVersion?: string | null;
}): boolean {
  return consentState(account) !== "ok";
}

/**
 * 展示用:把 `编号@版本` 拆回两段。解析契约(`@` 是分隔符)**只在 core 存在一份** ——
 * 渲染层自己去 `split("@")` 的话,今天一份、明天三份,而比较逻辑只认 `riskNoticeRef()`,
 * 迟早出现「同一个串被两处拆出不同结果」。解析不了就返 `null`,由调用方决定怎么显示。
 */
export function parseNoticeRef(ref: string): { id: string; version: string } | null {
  const at = ref.indexOf("@");
  if (at <= 0 || at === ref.length - 1) return null;
  return { id: ref.slice(0, at), version: ref.slice(at + 1) };
}

/** 一条同意记录:签的时间 + **当时签的是哪一版** */
export interface ConsentRecord {
  /** 同意时间(ms) */
  at: number;
  /** 文书版本(`编号@版本`)。null = 版本未知 */
  version: string | null;
}

/** 落库格式:`<ISO 时间>|<文书编号>@<版本>` */
const CONSENT_SEP = "|";

/**
 * 组装一条同意记录。**时间与版本必须一起写** ——
 * 分开写会出现「有戳无版本」的中间态,而那个状态按 `isConsentStale` 的规则
 * 是「版本未知」= **不会被重新征求**,用户以为签成功了其实没有。
 */
export function formatConsentRecord(at: number, version: string): string {
  return `${new Date(at).toISOString()}${CONSENT_SEP}${version}`;
}

/**
 * 解析同意记录。解析不了返 `null`(= 当作没同意过,宁严勿松)。
 *
 * 老值是**裸 ISO 字符串**(那时还不记版本)→ `version: null`,与账号侧
 * `consent_version IS NULL` 同口径:版本未知 ≠ 过期,不重新征求。
 */
export function parseConsentRecord(raw: string | null | undefined): ConsentRecord | null {
  if (!raw) return null;
  const sep = raw.indexOf(CONSENT_SEP);
  const atPart = sep === -1 ? raw : raw.slice(0, sep);
  const at = Date.parse(atPart);
  if (Number.isNaN(at)) return null;
  const version = sep === -1 ? "" : raw.slice(sep + 1);
  return { at, version: version || null };
}
