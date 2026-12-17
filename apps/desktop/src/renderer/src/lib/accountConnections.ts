import { idParserFor, type MediaAccount } from "@gravity/core";

/** 同一平台身份可能留下多个旧连接。只合并选择入口，不修改账号 ID 或历史。 */
export function availableAccountConnections(connections: MediaAccount[]): MediaAccount[] {
  const groups = new Map<string, MediaAccount[]>();
  for (const account of connections) {
    const identity = idParserFor(account.channel)?.account(account.profileUrl);
    // 无法确认身份时不能仅凭同名合并。
    const key = JSON.stringify([account.channel, identity ? "identity" : "connection", identity || account.id]);
    groups.set(key, [...(groups.get(key) ?? []), account]);
  }
  return [...groups.values()].filter(group => !group.some(account => account.linkedToProfile !== false)).map(group =>
    [...group].sort((a, b) => Number(a.autoDisabled) - Number(b.autoDisabled)
      || (b.lastHealthCheckAt ?? 0) - (a.lastHealthCheckAt ?? 0)
      || b.createdAt - a.createdAt
      || a.id.localeCompare(b.id))[0],
  );
}
