/** 仅展示业务 API 返回的错误；不输出批次、网页数据或请求凭据。 */
export function collectionSubmitFailure(error: unknown): { retryable: boolean; message: string; status: number | null } {
  const status = error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : null;
  const detail = status !== null && error instanceof Error ? error.message.slice(0,300) : '';
  if (status === 401) return {retryable:false,status,message:'Gravity 登录已失效，请重新登录 Gravity 后读取；无需重复切换小红书账号。'};
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    const hint = status === 400 && /字段|协议|兼容/.test(detail) ? '请更新配套的 Gravity 服务端后重新读取。' : '请处理上述问题后重新读取。';
    return {retryable:false,status,message:`数据已读取，但服务端拒绝保存（HTTP ${status}）：${detail || '请求不被接受'}。${hint}`};
  }
  return {retryable:true,status,message:`数据已读取，保存尚未确认${detail ? `：${detail}` : ''}。请点击“重新提交”，将重试同一批数据，无需重新扫码。`};
}
