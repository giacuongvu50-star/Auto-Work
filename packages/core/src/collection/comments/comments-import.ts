/**
 * 手动录入评论 —— 把用户粘贴的一段文本解析成评论条目。
 *
 * 这是「读评论」接通之前的**过渡入口**(docs/28 §4),所以刻意做得笨而可预测:
 *
 * - **一行一条**:平台的评论面板复制出来是什么样就是什么样,不做结构化猜测 ——
 *   各家 DOM 的复制结果不一样,靠启发式去认「昵称 / 正文 / 点赞数」迟早会认错。
 * - **昵称要显式标**:只有 `昵称|内容` 这种带竖线的才拆。不用冒号 ——
 *   「问一下:这个多少钱」这类正文自带冒号的极常见,用冒号拆会把前半句吃掉。
 * - 空行跳过;每行 trim;内容为空的行不算一条。
 *
 * 拿不到的东西一律不编:平台评论 id 没有(手动录入不参与判重,见
 * `upsertCommentFromPlatform` 的部分索引),发布时间用录入时刻,点赞数 0。
 */

export interface ManualCommentInput {
  /** 显式标注的昵称;没标就为空,由调用方决定怎么显示 */
  authorName?: string;
  content: string;
}

/** 单行长度上限 —— 防止误粘一整篇文档进来撑爆库 */
const MAX_CONTENT_LEN = 1000;
/** 昵称长度上限 —— 超过就不像昵称了,大概率是正文自带竖线,整行当正文 */
const MAX_AUTHOR_LEN = 24;

export function parseManualComments(text: string): ManualCommentInput[] {
  const out: ManualCommentInput[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    let authorName: string | undefined;
    let content = line;

    const sep = line.indexOf("|");
    if (sep > 0 && sep <= MAX_AUTHOR_LEN) {
      const maybeAuthor = line.slice(0, sep).trim();
      const rest = line.slice(sep + 1).trim();
      // 竖线前要有东西、竖线后也要有东西;后段为空说明只是正文里的一个竖线
      if (maybeAuthor && rest) {
        authorName = maybeAuthor;
        content = rest;
      }
    }

    out.push({ authorName, content: content.slice(0, MAX_CONTENT_LEN) });
  }
  return out;
}
