import type { CreativeGuidance } from "@gravity/core";
type Platform = CreativeGuidance["platform"];
/** Also used when reading old saved recommendation notices. Never expose raw
 * Chromium error strings containing full URLs/search terms in the product flow. */
export function referenceSearchErrorMessage(error:unknown,platform:Platform):string {
 const message=error instanceof Error?error.message:String(error);
 const name={xiaohongshu:'小红书',douyin:'抖音',zhihu:'知乎',bilibili:'哔哩哔哩'}[platform];
 if(/ERR_|loading ['"]https?:|net::/.test(message))return `${name}页面暂时未能打开，请点击“重新推荐具体作品”重试。若仍失败，请检查网络后再试；已有素材和创作方向已保留。`;
 if(/destroyed|disposed|closed|frame was detached|Script failed to execute/i.test(message))return '参考窗口已关闭或正在跳转，请点击“重新推荐具体作品”重新打开。';
 return message;
}
