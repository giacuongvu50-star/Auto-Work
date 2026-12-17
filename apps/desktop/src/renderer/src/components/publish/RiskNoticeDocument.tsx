// 引力场 Gravity ·《自动发布风险告知及知情同意书》正文
//
// 为什么单独一个文件:它是一份**文书**,不是一段 UI 文案。写成用户会认真读的样子
// 是有实际作用的 —— PRD §6 把「首次开启的知情同意」列为自动发布的准入条件之一,
// 而同意要成立,前提是告知是**真实、可理解的**(见 docs/18-real-account-dogfooding-sop.md B.1)。
//
// 文书体例参考了同类自动化工具与 RPA 产品的风险揭示条款(账号封禁风险明示知悉、
// 操作视为本人真实意思表示、平台不作保证、免责情形列举、用户不绕过风控的承诺),
// 按中国文书习惯组织为「条 — (一)(二)」结构 + 落款确认栏。
//
// **每一条都必须是真的。** 里面写的实现细节(复用真实登录态、不绕过验证、失败自动停用、
// 关闭即停)都能在代码里找到对应:见 main/publisher.ts 的 isAutoPublishEnabled /
// readConfig clamp / 连续失败 autoDisabled,以及 ensureSession 的 needsUserAction 分支。
// 写进正式文书的承诺若与实现不符,比不写更糟。

import type { ReactNode } from "react";
// 文书标识与版本判定住在 core —— 主进程的发布门禁也要用它比对版本,
// 常量留在渲染层主进程就 import 不到(原委见 core/src/consent.ts 开头)
import { RISK_NOTICE, riskNoticeRef, parseNoticeRef } from "@gravity/core";

/**
 * 落款里把 `id@version` 显示成 `id · version`(横排比 `@` 好读,但不改存储格式)。
 *
 * 只做排版,不自己 `split("@")` —— 分隔符的契约住在 core 的 `parseNoticeRef`,
 * 各处各拆一份的话,解析规则会和 `riskNoticeRef()` 漂开。解析不了就原样显示,
 * 不假装看懂了。
 */
function formatNoticeRef(ref: string): string {
  const parsed = parseNoticeRef(ref);
  return parsed ? `${parsed.id} · ${parsed.version}` : ref;
}

interface RiskNoticeDocumentProps {
  /** 渠道名(小红书 / 知乎 …)。由调用方给 —— 写死会让知乎用户签一份小红书的文书 */
  channelLabel: string;
  freqPerDay: number;
  /** 毫秒。文书中换算成秒展示:读者关心的是「多久一条」,不是 120000 */
  humanizeMin: number;
  humanizeMax: number;
  /** 落款用。绑定流程里账号还没建出来时为 undefined —— 留空栏,不编一个名字出来 */
  accountName?: string;
  /** 已签署时间。有值展示签署记录,无值展示「待确认」的空栏 */
  consentedAt?: number | null;
  /**
   * **当时签署**的文书版本(`<编号>@<版本>`,见 core 的 `riskNoticeRef`)。
   *
   * 传 `null` 而 `consentedAt` 有值 = 2026-09-22 之前签的老账号,当时还没记版本。
   * 落款这时写「未记录」而不是替它填上当前版本 —— 落款是**凭据**,
   * 把「签署版本」显示成用户根本没签过的那一版,比留空更糟。
   */
  consentedVersion?: string | null;
  onClose: () => void;
}

/** 一条。条名用【】括起来是中国法条的写法,一眼能看出这不是产品提示语 */
function Clause({ no, title, children }: { no: string; title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h4 className="text-foreground text-[13px] font-semibold">
        {no}【{title}】
      </h4>
      <div className="text-foreground/85 mt-1 space-y-1 text-[13px] leading-7">{children}</div>
    </section>
  );
}

/** 项。悬挂缩进 —— 换行不顶格,和公文排版一致(用任意值,免得踩 Tailwind 生成与否) */
function Item({ children }: { children: ReactNode }) {
  return <p className="pl-5 [text-indent:-1.25rem]">{children}</p>;
}

/** 落款表格的一行 */
function SignRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <th className="text-muted-foreground border-foreground/30 bg-muted/40 w-[34%] border px-3 py-1.5 text-left font-normal">
        {label}
      </th>
      <td className="text-foreground border-foreground/30 border px-3 py-1.5">{children}</td>
    </tr>
  );
}

function formatConsentTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function RiskNoticeDocument({
  channelLabel,
  freqPerDay,
  humanizeMin,
  humanizeMax,
  accountName,
  consentedAt,
  consentedVersion,
  onClose,
}: RiskNoticeDocumentProps) {
  // 毫秒换算成秒:文书写「30~120 秒」,不写「30000~120000ms」
  const secMin = Math.round(humanizeMin / 1000);
  const secMax = Math.round(humanizeMax / 1000);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
      <div className="border-border bg-card flex max-h-[88vh] w-[640px] flex-col rounded-lg border shadow-xl">
        {/* 正文区可滚,落款与按钮随正文一起 —— 签署栏在一份文书的末尾,
            要够到它就得先划过后面的条款,这与纸质表格的阅读顺序一致 */}
        <div className="overflow-y-auto px-8 py-6">
          <h3 className="text-foreground border-foreground/60 border-b-2 pb-3 text-center font-serif text-lg font-semibold tracking-[0.15em]">
            自动发布风险告知及知情同意书
          </h3>

          {/* 抬头。编号 / 版本 / 生效日期 / 适用渠道四项 —— 让「这是哪份文书、管哪个平台」
              没有歧义,也是文书里唯一能证明「你签的是这一版」的地方 */}
          <dl className="border-border bg-muted/30 mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded border px-4 py-2.5 text-[11px]">
            <dt className="text-muted-foreground">文档编号</dt>
            <dd className="text-foreground font-mono">{RISK_NOTICE.id}</dd>
            <dt className="text-muted-foreground">文书版本</dt>
            <dd className="text-foreground">
              {RISK_NOTICE.version}({RISK_NOTICE.effectiveDate} 生效)
            </dd>
            <dt className="text-muted-foreground">适用渠道</dt>
            <dd className="text-foreground font-medium">{channelLabel}</dd>
          </dl>

          <p className="text-foreground/85 mt-4 text-[13px] leading-7">
            为保障您的知情权与选择权,在您启用「自动发布」前,引力场
            Gravity(以下简称「本产品」)特就本功能的实现方式、固有风险与责任划分,
            向您书面告知如下。请您在充分阅读并理解全部条款后,再决定是否同意。
          </p>

          {/* 特别提示单独框出来 —— 知情同意的成立要件是「用户知道自己在同意什么」,
              这句话是整个弹窗里最不能只当正文一行小字的部分 */}
          <div className="border-foreground/40 mt-4 border-l-4 px-4 py-2.5">
            <p className="text-foreground text-[13px] leading-7">
              勾选本告知书并点击「同意并继续」,
              <strong>即表示您已完整阅读、理解并自愿接受本告知书的全部内容。</strong>
              若您不同意其中任何一条,请勿启用自动发布。
            </p>
          </div>

          <Clause no="第一条" title="定义">
            <Item>
              (一)「自动发布」:指本产品接管您本机浏览器的登录态,在无需您逐次手动操作的情况下,
              按您已确认的内容与计划,向平台提交发布请求的功能。
            </Item>
            <Item>
              (二)「平台」:指本告知书抬头「适用渠道」所载的网络服务提供者及其关联服务。
            </Item>
            <Item>
              (三)「风控措施」:指平台为识别、限制或处置非人工操作而设置的验证、限流、审核与处罚机制。
            </Item>
          </Clause>

          <Clause no="第二条" title="功能如何实现">
            <Item>
              (一)本产品复用您本机浏览器中的
              <strong className="text-foreground">真实登录态与真实浏览器环境</strong>
              ,不破解、不伪造您的身份凭证,不修改平台客户端。
            </Item>
            <Item>
              (二)发布节奏由您确认的「拟人化设置」控制:默认
              <strong className="text-foreground">每个账号</strong>每日最多 {freqPerDay}{" "}
              条,发布间隔 {secMin}~{secMax} 秒随机抖动,且不并发操作同一平台。
            </Item>
            <Item>
              (三)需要人工验证时(如登录态失效、平台要求扫码),
              本产品将<strong className="text-foreground">中断发布并交由您本人处理</strong>
              ,不提供绕过平台验证的能力。
            </Item>
            <Item>
              (四)连续失败达到阈值时,本产品将
              <strong className="text-foreground">自动停用该账号的自动发布</strong>
              并转为人工确认,不会持续重试。
            </Item>
          </Clause>

          <Clause no="第三条" title="风险告知">
            <p>
              您理解并确认,使用本功能存在下列固有风险。这些风险源于平台规则与自动化操作的客观冲突,
              <strong className="text-foreground">无法通过技术手段完全消除</strong>:
            </p>
            <Item>(一)平台可能将自动化操作识别为机器行为,导致您的内容被限流、降权或不获推荐;</Item>
            <Item>(二)您的内容可能被下架、折叠或删除,账号的发布、评论、私信等功能可能被限制;</Item>
            <Item>(三)账号可能被短期限制或永久封禁,账号内的粉丝、内容与历史数据可能一并无法取回;</Item>
            <Item>(四)若平台以实名信息为处置维度,同一实名下的其他账号可能受到关联影响;</Item>
            <Item>(五)平台规则、接口或风控策略变更时,本功能可能失效、中断或产生非预期行为;</Item>
            <Item>
              (六)上述情形造成的粉丝流失、商机损失、已投入的内容与推广成本,通常难以量化,
              且不属于本产品的赔付范围。
            </Item>
          </Clause>

          <Clause no="第四条" title="责任划分">
            <Item>(一)经本功能发出的发布请求,视为您本人的真实意思表示,由此产生的法律后果由您承担。</Item>
            <Item>
              (二)本产品不对下列事项作出保证:平台持续允许自动化操作、您的内容通过平台审核、
              您的账号不受限流或封禁、本功能不间断或无错误运行。
            </Item>
            <Item>
              (三)因下列情形造成的损失,本产品不承担责任:1. 平台的处罚、判定或规则变更;
              2. 您的账号、密码或登录凭证泄露;3. 您以本告知书及产品说明之外的方式使用本功能;
              4. 不可抗力、网络故障或您设备自身的原因。
            </Item>
            <Item>(四)本产品为软件工具,不对发布效果、流量增长或商业收益作出任何形式的承诺。</Item>
          </Clause>

          <Clause no="第五条" title="您的承诺">
            <Item>(一)您发布的内容真实、合法,不侵犯他人合法权益,并符合平台规范与适用法律法规;</Item>
            <Item>(二)您不会利用本功能发布法律法规禁止的信息,或从事刷量、控评、欺诈等违规活动;</Item>
            <Item>
              (三)您不会以技术手段绕过平台的验证码、风控校验或频率限制 ——
              本产品亦不提供此类能力。
            </Item>
          </Clause>

          <Clause no="第六条" title="同意的作出与撤回">
            <Item>
              (一)您在弹窗中勾选全部条款并点击「同意并继续」,即构成本告知书的签署;
              确认时间随该账号记录于本机。
            </Item>
            <Item>(二)您可以随时在「设置 → 自动发布」关闭本功能,已排队但尚未执行的任务将不再执行。</Item>
            <Item>(三)关闭本功能仅表示停止使用,不构成对已知悉事实的撤回;重新开启时无需重复签署。</Item>
            {/* (四)原先只能写到「将在产品内公布」为止 —— 「修订后重新征求您的同意」当时
                做不到,因为 consent_at 只存时间戳不存版本(issue #340)。现在同意记录带上了
                签署版本,这句话才敢写:版本一变,`isConsentStale` 判过期,账号下次启用时
                会重新弹这份文书。
                措辞限定在「签署过旧版本的账号」—— **版本未知的老账号不会被重新征求**
                (见 core/src/consent.ts 的 isConsentStale),写「所有账号」就是假话。 */}
            <Item>
              (四)本告知书可能因功能调整或平台规则变化而修订,修订时文书版本号一并变更;
              已签署旧版本的账号,将在下次启用自动发布时重新征求您的同意。
            </Item>
          </Clause>

          {/* 第七条:对外主张法律适用与管辖。措辞对齐 docs/13-privacy-policy.md §9(法务三件套草稿)——
              两处口径不一致,将来出问题时会很麻烦。
              两处有意**不**写的东西:
              1. 不点名公司主体 —— 当前主体是个体工商户(docs/24 §6.1.9:先走个体户,M3.5 前不升公司),
                 写死名字反而错;
              2. 不引用《服务条款》—— docs/13 里有草稿,但 apps/site/app/ 下只有 privacy-policy,
                 terms 页尚未落地,引用一份用户读不到的文件等于没写。 */}
          <Clause no="第七条" title="法律适用与争议解决">
            <Item>(一)本告知书的订立、效力、解释与履行,适用中华人民共和国法律。</Item>
            <Item>
              (二)因本告知书产生的争议,双方应首先友好协商解决;协商不成的,
              任何一方可向本产品运营方所在地有管辖权的人民法院提起诉讼。
            </Item>
          </Clause>

          {/* 落款。纸质表格靠签名和日期生效,这里把它们照实填出来 ——
              空栏写「待确认」,已签才写时间,不预填一个假的时间戳上去 */}
          <table className="mt-5 w-full border-collapse text-[12px]">
            <tbody>
              <SignRow label="知悉人(账号)">{accountName || "———"}</SignRow>
              <SignRow label="适用渠道">{channelLabel}</SignRow>
              <SignRow label="同意时间">
                {consentedAt ? formatConsentTime(consentedAt) : "待确认"}
              </SignRow>
              {/* 已签 → 显示**当时签的那一版**;老账号没记版本 → 写「未记录」,
                  不替它填当前版本(落款是凭据,填错的凭据比留空更糟);
                  未签 → 显示当前版本,因为这正是它即将签署的那一版 */}
              <SignRow label="签署版本">
                {consentedAt
                  ? consentedVersion
                    ? formatNoticeRef(consentedVersion)
                    : "未记录(2026-09-22 前的签署)"
                  : formatNoticeRef(riskNoticeRef())}
              </SignRow>
            </tbody>
          </table>

          <p className="text-muted-foreground mt-3 text-center text-[11px]">
            本告知书由引力场 Gravity 出具 · 共 1 页
          </p>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="border-border hover:bg-muted rounded-md border px-3 py-1.5 text-xs font-medium"
            >
              我已读完
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
