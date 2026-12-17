/**
 * 可见页读取的公共判据。
 *
 * 抽出来是因为**每个渠道的 reader 必须用同一套分寸**,而不是各写一份:分寸一旦不一致,
 * 渠道之间就会互相打脸(同样的页面,A 渠道判「看不到」、B 渠道赌了个数),而且这种不一致
 * 没有任何编译期或运行期的信号,只能靠人去比对四份长得差不多的代码。
 */

/** 元素是不是真的呈现在页面上 —— 未布局 / `hidden` / 零尺寸的都不算 */
export function visible(element: Element): boolean {
  return element.getClientRects().length > 0;
}

/**
 * 从若干候选选择器里取**唯一**的可见文本。
 *
 * 命中多个不同值 = 页面结构有歧义,这时返回 null **而不是赌一个** —— 采到一个错数字入库,
 * 比这次采不到严重得多(上层会拿它算趋势)。
 *
 * ⚠️ 抖音**不能**直接用这个:它的 `/video/<id>` 是竖向切流,DOM 里同时有上下几条作品的
 * 互动栏,「命中多个」是常态而非异常。那边用 `douyin.ts` 里更严格的读法。
 */
export function uniqueText(root: Document | Element, selectors: string): string | null {
  const texts = [
    ...new Set(
      [...root.querySelectorAll(selectors)]
        .filter(visible)
        .map((el) => el.textContent?.trim() ?? ""),
    ),
  ].filter(Boolean);
  return texts.length === 1 ? texts[0] : null;
}

/**
 * 从一组链接里取**唯一**的平台 id。
 *
 * 「命中多个不同 id」同样返回 null:登录身份与作者身份都必须**唯一确定**才敢用 ——
 * 拿不准的时候放过,等于让「作者 == 登录账号」这条核对形同虚设。
 */
export function uniqueId(
  anchors: Iterable<HTMLAnchorElement>,
  parse: (href: string) => string | null,
): string | null {
  const ids = [...anchors].filter(visible).map((a) => parse(a.href)).filter((id): id is string => !!id);
  return [...new Set(ids)].length === 1 ? ids[0] : null;
}
