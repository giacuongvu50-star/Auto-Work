/** 兼容已持久化的旧错误；保留技术细节供展开查看。 */
export function promptErrorMessage(error: string): string {
  if (/AbortError|操作已取消|用户取消/.test(error)) return '描述优化已取消';
  if (/401|403|api.?key|密钥|鉴权|unauthorized/i.test(error) && !/证书|certificate/i.test(error)) return '描述优化服务认证失败，请检查文字模型配置或登录状态';
  if (/terminated|socket hang up|connection reset/i.test(error)) return '描述生成连接中断，尚未收到完整结果，请重试未完成项';
  if (/fetch failed|network|网络|连接|超时|timeout|timed.out|ECONN|ENOTFOUND|UND_ERR|certificate|TLS/i.test(error)) return '描述优化服务连接失败，请检查网络后重试';
  return error;
}

export function promptResultLabel(kind: 'image' | 'video', mode: 'pages' | 'plan', index: number, count: number): string {
  return kind === 'video' ? '视频描述' : mode === 'pages' ? `第 ${index+1} 张` : count > 1 ? '整组描述' : '图片描述';
}
