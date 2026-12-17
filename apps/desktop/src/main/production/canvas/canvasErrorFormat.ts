/**
 * 将上游 AI 生图 / 生视频的原始错误转为面向创作者的人话诊断提示。
 */
export function formatCanvasMediaError(raw: unknown, kind: 'image' | 'video'): string {
  const fallback = kind === 'video' ? '视频生成失败，请重试或使用本地视频补位。' : '生图失败，请重试或上传本地图补位。';
  const msg = (raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '').trim();
  if (!msg) return fallback;

  if (/暂停|熔断|维护中/.test(msg)) {
    return msg.slice(0, 220);
  }
  if (/1008|insufficient\s+balance|余额不足|\b402\b/i.test(msg)) {
    return kind === 'video'
      ? '视频服务余额不足（1008）。若后台配置了 Coding Plan 密钥（sk-cp-）则不支持按量视频，请更换按量密钥或用本地视频补位。'
      : '生图服务余额不足（1008）。若后台配置了 Coding Plan 密钥（sk-cp-）则不支持按量生图，请更换按量密钥或用本地图补位。';
  }
  if (/\b401\b|\b403\b|1004|2049|login fail|invalid[_ ]?api[_ ]?key|unauthorized|authentication/i.test(msg)) {
    return '模型鉴权失败，请检查密钥是否有效或确认国内站 / 国际站地址匹配。';
  }
  if (/\b429\b|1002|rate\s*limit|too many requests|限流/i.test(msg)) {
    return '模型接口短暂限流，请稍等 10～30 秒后点击重试。';
  }
  if (/timeout|timed\s*out|etimedout|aborted|网络|fetch failed/i.test(msg)) {
    return '请求超时或网络波动，可直接点击重试。';
  }
  if (/safety|sensitive|policy|违规|敏感|审核未通过/i.test(msg)) {
    return '提示词触发内容安全过滤，建议弱化敏感词或更换画面描述后重试。';
  }
  return msg.slice(0, 220);
}
