import { dialog } from "electron";
import { apiMode, apiV1 } from "./apiClient";
import * as local from "./localRepo";
import { getSetting, setSetting } from "./storage";

/**
 * 【过渡期】存量数据一次性搬迁(技术方案 §3.9 实施顺序 ④,方案 A):
 * API 模式下、会话恢复/登录成功后异步检测——云端为空且本机有旧版数据时弹窗询问,
 * 确认后以原始 ID 全量上传(/workbench/import,可重放)。上线稳定后本模块
 * 与服务端 import 端点一并移除。
 *
 * 归属安全(审查 #26):
 * - `data_owner` 记录首个触发检测的账号:本机旧数据只属于它,其他账号登录时不再询问、
 *   绝不把 A 的数据传进 B 的账号;
 * - 迁移完成标志按账号存:`data_migrated:<userId>`。
 *
 * 只问一次(审查 #35):
 * - 「暂不」写 `data_declined:<userId>`,本账号不再询问;
 * - 同一次应用运行内同账号只检测一次(Settings 等反复挂载的探针不重复触发)。
 */

const OWNER_KEY = "data_owner";

function migratedKey(userId: string): string {
  return `data_migrated:${userId}`;
}

function declinedKey(userId: string): string {
  return `data_declined:${userId}`;
}

/** 本次应用运行内已检测过的账号 */
let checkedUser: string | null = null;

export async function runMigrationIfNeeded(userId: string): Promise<void> {
  if (!apiMode()) return;
  if (checkedUser === userId) return;

  // 本机旧数据已有归属且不是当前账号:跳过,数据属于其他账号
  const owner = getSetting(OWNER_KEY);
  if (owner && owner !== userId) {
    checkedUser = userId;
    return;
  }
  if (!owner) setSetting(OWNER_KEY, userId); // 首个账号认领本机旧数据

  // 已迁移 / 用户已明确「暂不」:不再询问
  if (getSetting(migratedKey(userId)) === "1" || getSetting(declinedKey(userId)) === "1") {
    checkedUser = userId;
    return;
  }
  checkedUser = userId;

  try {
    const state = await apiV1.getState();
    if (state.profile || state.activePlan || state.messages.length > 0) {
      // 云端已有数据(新账号正常使用中):不再询问
      setSetting(migratedKey(userId), "1");
      return;
    }
  } catch {
    // 网络不可用:下次启动再检测
    return;
  }

  const bundle = {
    // 归属声明(审查 #26 服务端校验):发起迁移的本机账号 ID,与 `data_owner` 一致。
    // 服务端 /workbench/import 会校验 ownerId === auth.user.id,不一致直接 403。
    // OWNER_KEY 在 :45 已设置,这里再读一次保证最新值。
    ownerId: getSetting(OWNER_KEY) ?? userId,
    profiles: local.listAllProfiles(),
    diagnoses: local.listAllDiagnoses(),
    strategies: local.listAllStrategies(),
    plans: local.listAllPlans(),
    tasks: local.listAllPlanTasks(),
    contents: local.listAllContents(),
    assets: local.listAllAssets(),
    publishes: local.listAllPublishes(),
    metrics: local.listAllMetrics(),
    reviews: local.listAllReviews(),
    chatSessions: local.listAllChatSessions(),
    chatMessages: local.listAllChatMessages(),
    kv: local.getLocalPointerKv(),
  };
  const hasLocalData =
    bundle.profiles.length > 0 ||
    bundle.diagnoses.length > 0 ||
    bundle.strategies.length > 0 ||
    bundle.plans.length > 0 ||
    bundle.contents.length > 0 ||
    bundle.assets.length > 0 ||
    bundle.publishes.length > 0 ||
    bundle.reviews.length > 0 ||
    bundle.chatMessages.length > 0 ||
    Object.keys(bundle.kv).length > 0;
  if (!hasLocalData) {
    setSetting(migratedKey(userId), "1");
    return;
  }

  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "检测到本机旧版数据",
    message: "是否把本机旧版数据迁移到云端账号?",
    detail:
      "迁移以原始 ID 上传、可重复执行,不会重复导入。迁移后云端为唯一数据源,本机仅保留聊天记录备份。",
    buttons: ["迁移到云端", "暂不"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) {
    setSetting(declinedKey(userId), "1"); // 暂不:本账号不再询问(审查 #35)
    return;
  }

  try {
    const res = await apiV1.importBundle(bundle);
    setSetting(migratedKey(userId), "1");
    await dialog.showMessageBox({
      type: "info",
      title: "迁移完成",
      message: "本机数据已迁移到云端。",
      detail: `已上传:${JSON.stringify(res.counts)}`,
    });
  } catch (err) {
    await dialog.showMessageBox({
      type: "error",
      title: "迁移失败",
      message: "数据上传失败,本机数据未受影响,可稍后重试。",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
