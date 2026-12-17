import { ACCOUNT_KEYS, ACCOUNT_READ_VERSION, type AccountReadResult, type AccountReadTask } from "../../../../packages/core/src/collection/accounts/account-collection";
import { parseVisibleCount, xhsId } from "../../../../packages/core/src/collection/accounts/collection";

function visible(el: Element) { return el.getClientRects().length > 0; }

/** 限定本人主页顶部，不从作品卡片或推荐用户中提取账号总数。 */
export function readXiaohongshuAccount(doc: Document, url: string, task: AccountReadTask): AccountReadResult {
  const sourceAccountId = xhsId(url, "account");
  if (sourceAccountId !== task.expectedAccountId) throw new Error("请在安装插件的浏览器打开该账号本人的小红书主页");
  const roots = [...doc.querySelectorAll(".user-page .user-info, .user-page .user, .user-profile .user-info, .user-info, .user-interactions")].filter(visible);
  const loginIds = [...new Set([...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/user/profile/"]')]
    .filter(a => visible(a) && !roots.some(root => root.contains(a)) && /^(我|我的主页)$/.test(a.textContent?.trim() ?? ""))
    .map(a => xhsId(a.href, "account")).filter(Boolean))];
  if (loginIds.length !== 1 || loginIds[0] !== sourceAccountId) throw new Error("无法核对登录身份：请登录该账号，并确保侧栏“我”的入口可见");
  const labels = { followerCount: "粉丝", followingCount: "关注", noteCount: "笔记", totalLikes: "获赞" };
  const metrics = Object.fromEntries(ACCOUNT_KEYS.map(key => {
    const values = new Set<string>();
    for (const root of roots) {
      for (const label of root.querySelectorAll(".shows, .label, .name, span")) {
        if (!visible(label) || label.textContent?.trim() !== labels[key]) continue;
        const parent = label.parentElement;
        if (!parent) continue;
        const counts = [...parent.querySelectorAll(".count, .num")].filter(visible);
        if (counts.length === 1) values.add(counts[0].textContent?.trim() ?? "");
      }
    }
    return [key, parseVisibleCount(values.size === 1 ? [...values][0] : null)];
  })) as AccountReadResult["metrics"];
  if (!ACCOUNT_KEYS.some(key => metrics[key].value !== null)) throw new Error("主页尚未显示账号统计，请等待加载；若已显示粉丝和关注，请反馈页面结构以更新适配");
  return { protocolVersion: ACCOUNT_READ_VERSION, taskId: task.taskId, sourceAccountId, loggedAccountId: sourceAccountId, metrics };
}
