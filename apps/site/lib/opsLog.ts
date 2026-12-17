/**
 * 运维日志 —— 「不该让请求失败、但必须让人能发现」的内部错误走这里。
 *
 * ## 为什么需要它
 *
 * 有些失败**不能**让请求报错:用户已经付了钱,不该因为内部记账失败就拒服务。
 * 于是它们只能被 `catch` 住、打成日志。问题在于——**打成自由文案的日志等于没有日志**:
 * 没人会去 journald 里逐条翻,于是「一直在失败」可以潜伏很久。
 *
 * 2026-09-21 就发生过一次:去重索引被建成部分索引,`ON CONFLICT` 永远失败,
 * `usage_records` **一行都没写进去过**,而它在 catch 里只是一条普通 `console.error`
 * (issue #333)。发现它靠的是有人去查表,不是因为有信号。
 *
 * ## 约定
 *
 * `[gravity][ops] <事件名> <字段>=<值> …`
 *
 * - **固定前缀**,可直接 `grep -c '\[ops\] recordUsage_failed'` 计数;
 * - **事件名 snake_case**,同一件事永远同一个名字(改名字 = 历史日志断掉);
 * - **字段是 `key=value`**,别把值拼进句子 —— 拼进句子就没法聚合。
 *
 * 查询方法见 `docs/04-部署手册.md` §8。
 *
 * ## 什么时候**不**用它
 *
 * 只有「需要被计数/聚合的失败」才走这里。开发期调试、一次性排查的一次性输出,
 * 普通 `console.log` 就行 —— 前缀被稀释了就失去了可检索性。
 */
export function opsLog(
  event: string,
  fields: Record<string, string | number | boolean>,
): void {
  const parts = Object.entries(fields).map(([k, v]) => `${k}=${v}`);
  // 没有字段时不留下尾随空格:`... evt` 与 `... evt ` 在 grep/切分时是两种东西
  console.error(`[gravity][ops] ${event}${parts.length > 0 ? " " + parts.join(" ") : ""}`);
}
