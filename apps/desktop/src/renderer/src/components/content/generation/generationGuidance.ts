export function generationFailure(error: string, qualityRejected = false) {
  if (/本任务.*(?:上限|次数已用满)|任务生成上限/.test(error)) return {kind:'task-limit',title:'本任务生成次数已用满',advice:'请管理员在套餐权益中提高对应任务生成上限后再试。今日剩余额度与任务次数上限分别计算，重启或切换方案不会清零。',action:''};
  if (qualityRejected || /异常文字|构图|肢体|质量检查|画面.*检查/.test(error)) return { kind: 'quality', title: '画面质量未通过', advice: '先查看并调整失败页的构图，或调整质量或画风后单张重做。已完成图片会保留。', action: '调整失败页与质量' };
  if (/额度|配额|余额|quota|insufficient.*balance|credit/i.test(error)) return { kind: 'quota', title: '额度或余额不足', advice: '应用额度可在下方刷新；模型服务余额需在服务商账户检查。补足后再继续未完成项。', action: '刷新今日额度' };
  if (/401|403|api.?key|密钥|鉴权|unauthorized/i.test(error)) return { kind: 'auth', title: '模型服务认证失败', advice: '请在设置中检查模型 API Key 和账户权限，保存后再继续。', action: '' };
  if (/429|限流|频率|rate.limit|503|502|服务.*不可用|service.*unavailable|overload/i.test(error)) return { kind: 'service', title: '模型服务暂时受限', advice: '请稍后再试。系统不会自动重复提交，已完成项保留。', action: '重试未完成项' };
  if (/网络|连接|超时|timeout|timed.out|fetch|network|ECONN|ENOTFOUND/i.test(error)) return { kind: 'network', title: '连接模型服务失败', advice: '检查网络后再试。超时请求可能已经被服务商受理，请先核对用量；再次提交可能计费。', action: '核对后重试未完成项' };
  return { kind: 'unknown', title: '生成未完成', advice: '请查看原始错误并保留当前描述；核对已有素材后再重试，避免重复消耗。', action: '核对后重试未完成项' };
}
