/**
 * 参考视频素材 — Adapter 抽象(评审 §17 reference videos 设计)
 *
 * 设计原则:
 * - **平台无关**:每个平台(小红书 / 知乎 / B站)实现自己的 adapter
 * - **复用现有 native messaging 通道**:xhs adapter 走 PR #271/#276 留下的扩展通道,
 *   不需要新加IPC
 * - **同步接口**:桌面端拉取,sub-ms 内完成,不需要 async(但保留 async 以备将来
 *   长拉取场景,例如 B站 API 限流 200ms)
 *
 * ## M3 多平台扩展
 * 加新平台(知乎 / B站)时:
 * 1. 创建 `apps/desktop/src/main/collect/adapters/<platform>.ts` 实现此接口
 * 2. 在 `getAdapter(platform)` registry 注册
 * 3. UI 端加「拉取参考」按钮的条件判断
 *
 * 本期只实现 xhs adapter(其他平台留骨架)。
 */

import type { Channel } from "@gravity/core";

/** 单条拉取的参考视频元数据 */
export interface CollectedItem {
  platformNoteId: string;
  platformUrl: string;
  title: string;
  /** 收藏可能是视频或图文；旧调用方不传时按视频处理。 */
  kind?: "video" | "image";
  body?: string;
  authorId?: string;
  authorName?: string;
  thumbnailUrl?: string;
  /** 拉取时存的本地路径(userData/attachments/<profileId>/<id>.jpg),可空 */
  thumbnailPath?: string;
  /** Unix ms */
  collectedAt: number;
  stats?: {
    likes?: number;
    collects?: number;
    comments?: number;
  };
  /** AI prompt 用的风格特征(platform-agnostic 的字符串) */
  styleHint?: string;
}

/** 拉取选项 */
export interface ListOptions {
  /** 最多拉多少条,默认 20(避免一次拉太多撑 UI) */
  limit?: number;
  /** 翻页 cursor;首次拉取 undefined,后续拉取用上次返的 cursor */
  cursor?: string;
}

/** Adapter 拉取结果(可能还有更多页) */
export interface CollectedList {
  items: CollectedItem[];
  /** 下次拉取的 cursor,null 表示已拉完 */
  nextCursor: string | null;
}

/**
 * Adapter 接口 —— 每个平台实现一份。
 *
 * 失败时 throw,callers 捕获并转成 UI 错误信息。
 * 跨进程错误(message 可能含敏感路径 / SQL,renderer 层 sanitize 后再显示)。
 */
export interface ReferenceAdapter {
  /** adapter 标识(匹配 platforms/*.ts 已有的命名) */
  readonly platform: Channel;

  /**
   * 列账号下收藏 / 稍后看的视频列表,自动分页。
   * @param accountId 平台账号本地 id(对应 media_accounts.id)
   */
  listCollected(accountId: string, opts?: ListOptions): Promise<CollectedList>;

  /**
   * 单个 note 详情(用于补全 title / body / stats);
   * listCollected 已经返回足够信息时可选调用。
   */
  getDetail(accountId: string, noteId: string): Promise<CollectedItem | null>;

  /**
   * 健康检查 + 平台 cookie 状态(用于 UI 决定是否显示「拉取参考」按钮)。
   * 返回 null 表示不知道状态(账号未绑定等)。
   */
  healthcheck(accountId: string): Promise<{ ok: boolean; reason?: string }>;
}
