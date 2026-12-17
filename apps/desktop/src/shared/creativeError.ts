/** Keep transport details and upstream response bodies out of the creative workspace. */
export function creativeError(error: unknown): string {
 const raw=error instanceof Error?error.message:String(error);
 const message=raw.replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/, '').replace(/^(?:Error|ProxyUnavailableError):\s*/, '');
 const status=Number(message.match(/^proxy (\d{3}):/)?.[1]);
 if(status>=500)return '创作服务暂不可用，请稍后发送“继续”重试。';
 if(status===401)return '登录已失效，请重新登录后继续。';
 if(status===402)return '创作额度不足，请查看账户额度后继续。';
 if(status===403)return '当前账号无法使用创作服务，请检查订阅与权限。';
 if(status===429)return '请求过于频繁，请稍后再试。';
 if(/平台代理不可达|网络中断|连接中断|fetch failed|ECONN|ENOTFOUND/i.test(message))return '网络连接中断，请检查网络后重试。';
 if(/AbortError|aborted/i.test(message))return '本次操作已中止，请重新读取作品后继续。';
 // Known local validation messages are already actionable. Never echo unknown errors.
 const local=['视频方案还有需要调整的地方，原稿已保留；请发送“继续核对”。','创作服务暂不可用，请稍后发送“继续”重试。','登录已失效，请重新登录后继续。','创作额度不足，请查看账户额度后继续。','当前账号无法使用创作服务，请检查订阅与权限。','请求过于频繁，请稍后再试。','文字为空或超过长度限制','模型没有返回内容，请继续重试','本轮步骤达到上限，已保存完成的内容，可以继续','这件作品正在处理，请稍候','作品不存在','作品已更新，请重新读取','版本不存在','生成方案不存在','该生成请求已提交，不会重复扣费；请核对已有结果','正文已变化，请先在对话中更新生成方案','工作空间已切换','正在处理本作品','作品文件损坏，请保留文件并联系支持','没有可查看的生成结果','素材不可用'];
 if(local.includes(message))return message;
 return '本次操作未完成，请重新读取作品后再试。';
}
