// 引力场 Gravity · 自动发布知情同意弹窗(评审 #177)
//
// PRD §6 自动发布风险控制第一条:逐平台知情同意,用户必须勾选所有条款才能继续。
// 复用于 AccountsCenter(绑定新账号) + Settings(首次启用自动出版)。
//
// 设计:手写 overlay,沿 ProfileSwitcher.tsx:298-328 模式(`fixed inset-0 z-50 ...`),
// 不引入新依赖(shadcn Dialog 不可用)。

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CHANNEL_AUTOMATION_RULES, CHANNEL_COMMUNITY_URLS, CHANNEL_LABELS } from "@gravity/core";
import { RiskNoticeDocument } from "@/components/publish/RiskNoticeDocument";

interface ConsentDialogProps {
  channel: string;
  freqPerDay: number;
  humanizeMin: number;
  humanizeMax: number;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * `consent`(默认):征求同意,勾满三条才能确认,确认会真的改状态。
   * `view`:只读回看条款,没有确认按钮 —— 点不出任何副作用(评审 #180 M7)。
   */
  mode?: "consent" | "view";
  /** 落款「知悉人」用。绑定流程里账号还没建出来,不传即留空栏 */
  accountName?: string;
  /** 已签署时间。传了就在告知书落款显示签署记录(回看时用) */
  consentedAt?: number | null;
  /** **当时签署**的文书版本。落款靠它显示「你签的是哪一版」,见 RiskNoticeDocument */
  consentedVersion?: string | null;
}

const CHANNEL_NAME = (channel: string): string => {
  return (CHANNEL_LABELS as Record<string, string>)[channel] ?? channel;
};

export function ConsentDialog({
  channel,
  freqPerDay,
  humanizeMin,
  humanizeMax,
  onConfirm,
  onCancel,
  mode = "consent",
  accountName,
  consentedAt,
  consentedVersion,
}: ConsentDialogProps) {
  const readOnly = mode === "view";
  // 只读模式:三条一律显示为已勾选(展示当时同意的内容),且不可改
  const [a, setA] = useState(readOnly);
  const [b, setB] = useState(readOnly);
  const [c, setC] = useState(readOnly);
  /** 风险告知**全文**。点条款里那个书名号打开 —— 见下方注释:让用户为一份读不到的文档勾同意,同意本身是空的 */
  const [showFullNotice, setShowFullNotice] = useState(false);
  /** 打开过就记一笔,条款上显示「已查阅」。
   *  **不做强制**:拦着必须读完才能勾,用户只会点开再立刻关掉,拿到的同意是假的;
   *  记这一笔至少让「他确实打开过」这件事在界面上是真的。 */
  const [noticeOpened, setNoticeOpened] = useState(false);
  /** 社区规约**要点**就地展开 —— 用户不必跳到平台页面再回来勾选 */
  const [showRules, setShowRules] = useState(false);
  const allChecked = a && b && c;
  const channelLabel = CHANNEL_NAME(channel);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${channelLabel} 自动发布知情同意`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-[440px] rounded-lg border border-border bg-card p-4 shadow-xl">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-amber-600" />
          {channelLabel} 自动发布知情同意
        </div>

        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs leading-5 text-amber-900">
          自动发布使用本机浏览器接管登录态,可能触发平台限流或封禁 —— 这是使用本工具的固有风险,
          需逐平台独立确认。封号损失由你自行承担,产品不承担。
        </div>

        <ul className="mt-4 space-y-2 text-sm">
          <li className="flex items-start gap-2">
            <input
              id="consent-a"
              type="checkbox"
              checked={a}
              onChange={(e) => setA(e.target.checked)}
              className="mt-0.5 size-4 cursor-pointer accent-violet-600"
            />
            <label htmlFor="consent-a" className="cursor-pointer leading-relaxed">
              我已阅读并知悉
              {/* 原先这里「《自动发布风险告知》」是纯文本,点不开 —— 用户被要求为一份
                  看不到的文档勾同意。改成点得开的全文。 */}
              <button
                type="button"
                className="text-violet-600 underline underline-offset-2 hover:text-violet-700"
                onClick={(e) => { e.preventDefault(); setShowFullNotice(true); setNoticeOpened(true); }}
              >
                《自动发布风险告知及知情同意书》
              </button>
              {noticeOpened && <span className="text-muted-foreground ml-1 text-xs">已查阅</span>}
              ,理解使用本工具发布可能被平台判定为机器行为。
            </label>
          </li>
          <li className="flex items-start gap-2">
            <input
              id="consent-b"
              type="checkbox"
              checked={b}
              onChange={(e) => setB(e.target.checked)}
              className="mt-0.5 size-4 cursor-pointer accent-violet-600"
            />
            <div className="min-w-0 flex-1">
              <label htmlFor="consent-b" className="cursor-pointer leading-relaxed">
                我同意 {channelLabel}
                {/* 点开是**要点归纳**,在 Gravity 内就地看 —— 不用跳走也能知悉。
                    原文仍走外链:规约会改版,抄一份进来会过期,而用户会以为那是现行版本。 */}
                <button
                  type="button"
                  className="text-violet-600 underline underline-offset-2 hover:text-violet-700"
                  onClick={(e) => { e.preventDefault(); setShowRules((v) => !v); }}
                >
                  《社区规约》{showRules ? "▲" : "▼"}
                </button>
                中关于自动化操作的相关条款(以平台现行版本为准)。
              </label>

              {showRules && (
                <div className="mt-2 rounded-md border border-border bg-muted/40 p-3 text-xs leading-5">
                  <div className="font-medium">与自动化发布相关的要点</div>
                  <ul className="ml-4 mt-1.5 list-disc space-y-1 text-muted-foreground">
                    {(CHANNEL_AUTOMATION_RULES[channel as keyof typeof CHANNEL_AUTOMATION_RULES] ?? []).map(
                      (rule) => (
                        <li key={rule}>{rule}</li>
                      ),
                    )}
                  </ul>
                  <div className="mt-2 text-muted-foreground">
                    以上为<strong className="text-foreground">归纳</strong>,非原文。{" "}
                    <a
                      href={CHANNEL_COMMUNITY_URLS[channel as keyof typeof CHANNEL_COMMUNITY_URLS]}
                      target="_blank"
                      rel="noreferrer"
                      className="text-violet-600 underline underline-offset-2 hover:text-violet-700"
                    >
                      查看官方原文 ↗
                    </a>
                    ,以平台现行版本为准。
                  </div>
                </div>
              )}
            </div>
          </li>
          <li className="flex items-start gap-2">
            <input
              id="consent-c"
              type="checkbox"
              checked={c}
              onChange={(e) => setC(e.target.checked)}
              className="mt-0.5 size-4 cursor-pointer accent-violet-600"
            />
            <label htmlFor="consent-c" className="cursor-pointer leading-relaxed">
              我接受当前的拟人化设置:
              {/* 「每日最多 N 条」原先没说清**按什么算** —— 用户会以为是当天总共 N 条。
                  实际是按**单个账号**算的(见 publisher.ts 的 byAccount 循环),所以说清楚。 */}
              <strong>每个{channelLabel}账号</strong>每日最多 {freqPerDay} 条,间隔{" "}
              {/* 原先显示 `30000~120000ms` —— 用户要为一句看不懂的数字勾同意。
                  知情同意的前提是告知**可理解**,毫秒不是。换算成秒,与文书一致。 */}
              {Math.round(humanizeMin / 1000)}~{Math.round(humanizeMax / 1000)} 秒,不会高频密集发布。
            </label>
          </li>
        </ul>

        <div className="mt-4 flex justify-end gap-2">
          {readOnly ? (
            // 只读模式只有「关闭」—— 不给「同意并继续」,点不出任何副作用。
            // 原来这里无论何种入口都是同一个确认按钮,于是「查看完整风险告知」
            // 点下去会把自动发布重新打开(评审 #180 M7)。
            <Button size="sm" variant="outline" onClick={onCancel}>
              关闭
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={onCancel}>
                取消
              </Button>
              <Button size="sm" onClick={onConfirm} disabled={!allChecked}>
                同意并继续
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 风险告知**全文**。独立一层而不是内联展开:它是一份要被「阅读」的文书,
          和三个勾选项挤在一起会显得像句提示文案,用户照样不会读。
          正文见 RiskNoticeDocument.tsx。 */}
      {showFullNotice && (
        <RiskNoticeDocument
          channelLabel={channelLabel}
          freqPerDay={freqPerDay}
          humanizeMin={humanizeMin}
          humanizeMax={humanizeMax}
          accountName={accountName}
          consentedAt={consentedAt}
          consentedVersion={consentedVersion}
          onClose={() => setShowFullNotice(false)}
        />
      )}
    </div>
  );
}