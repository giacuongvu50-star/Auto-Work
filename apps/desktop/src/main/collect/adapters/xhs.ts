/**
 * 小红书参考视频 Adapter(决策 §17 reference videos 设计)
 *
 * **Phase 1 实现状态**:骨架(stub)。真实 collection API 拉取在 Phase 2 接
 * 现有 extension native messaging 通道(PR #271 / #276 已经处理 cookie + 通道)。
 *
 * Phase 1 范围:
 * - 类型 + 接口满足 \`ReferenceAdapter\` 契约
 * - healthcheck / listCollected / getDetail 都是 stub(返 mock 数据或空)
 * - vitest mock 时直接 import 这个文件替换,renderer 不感知
 *
 * Phase 2 范围(后续 PR):
 * - 走 \`window.gravity.publish\` / \`window.gravity.collect\` 现有 native messaging
 *   通道,调 xhs 创作者后台的「我的收藏」页面
 * - 解析分页(加载更多 / 滚动到底)
 * - 真账号下真实数据
 *
 * ## 设计要点
 *
 * 不在桌面端抓 cookie —— 已经由 bindAccount(PR #271)+ accounts collector
 * (#276) 接管,cookie 在 userData/accounts/<id>/chromium-profile/。本 adapter 只
 * 走现有 native messaging 通道拿 collection 数据。
 */

import type { Channel } from "@gravity/core";
import type { CollectedItem, CollectedList, ListOptions, ReferenceAdapter } from "../referenceAdapter";

/**
 * Phase 1 stub:返固定 mock 数据 + nextCursor=null。
 * Phase 2 会替换为 \`window.gravity.collect.fetchCollected(accountId)\` 经扩展去拉。
 */
function mockItems(): CollectedItem[] {
  const now = Date.now();
  return [
    {
      platformNoteId: "a".repeat(24),
      platformUrl: "https://www.xiaohongshu.com/explore/" + "a".repeat(24),
      title: "春日穿搭分享 · 温柔风",
      body: "今天给大家分享春日温柔风穿搭,几个搭配小技巧...",
      authorId: "user_001",
      authorName: "时尚博主小美",
      thumbnailUrl: "https://example.com/cover.jpg",
      thumbnailPath: undefined,
      collectedAt: now,
      stats: { likes: 1234, collects: 567, comments: 89 },
      styleHint: "活泼分享型 · 中等长度 · 段落清晰",
    },
    {
      platformNoteId: "b".repeat(24),
      platformUrl: "https://www.xiaohongshu.com/explore/" + "b".repeat(24),
      title: "职场进阶 · 这三个习惯帮我升职",
      body: "在职场 5 年,从 P5 到 P7,我觉得这三个习惯最关键...",
      authorId: "user_002",
      authorName: "职场老王",
      collectedAt: now,
      stats: { likes: 2345, collects: 890, comments: 123 },
      styleHint: "深度干货型 · 长文 · 数据论证",
    },
    {
      platformNoteId: "c".repeat(24),
      platformUrl: "https://www.xiaohongshu.com/explore/" + "c".repeat(24),
      title: "30 天减肥打卡 · 真实记录",
      body: "Day 1 到 Day 30,每天记录体重 + 饮食 + 运动...",
      authorId: "user_003",
      authorName: "健身打卡君",
      collectedAt: now,
      stats: { likes: 567, collects: 234, comments: 45 },
      styleHint: "日记记录型 · 短文 · 时间轴叙事",
    },
  ];
}

export class XhsReferenceAdapter implements ReferenceAdapter {
  readonly platform: Channel = "xiaohongshu";

  async healthcheck(_accountId: string): Promise<{ ok: boolean; reason?: string }> {
    // Phase 1:stub 返 ok(让 UI 能显示「拉取参考」按钮)
    // Phase 2:实际检查 cookie 有效期 + native messaging channel
    return { ok: true };
  }

  async listCollected(_accountId: string, _opts?: ListOptions): Promise<CollectedList> {
    // Phase 1:stub 返 mock 数据 + 一次性返完(nextCursor=null)
    // Phase 2:走 window.gravity.collect 扩展通道
    return { items: mockItems(), nextCursor: null };
  }

  async getDetail(_accountId: string, _noteId: string): Promise<CollectedItem | null> {
    // Phase 1:stub 从 mock 里找
    const items = mockItems();
    return items.find((i) => i.platformNoteId === _noteId) ?? null;
  }
}
