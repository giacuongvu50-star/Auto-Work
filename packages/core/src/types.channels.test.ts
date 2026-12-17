import { describe, expect, it } from "vitest";
import {
  CHANNELS,
  CHANNEL_DEFAULT_FORMAT,
  CHANNEL_LABELS,
  CHANNEL_SELECTABLE_FORMATS,
  FORMAT_LABELS,
} from "./types";

/**
 * 渠道的形态表。
 *
 * 这两张表长得很像但**不是一回事**,常被混用:
 * - `CHANNEL_DEFAULT_FORMAT` —— 计划生成时用哪个(提示词也按它写)
 * - `CHANNEL_SELECTABLE_FORMATS` —— 发布前用户还能改成哪些
 *
 * 下面几条锁的是它们之间必须成立的关系。写得像废话,但这正是「加渠道时改一处忘了
 * 另一处」最先出问题的地方 —— 而且出错方式是**界面静默显示空白**或默认停在发不出去
 * 的那一项上,不会有任何报错。
 */
describe("渠道形态表", () => {
  it("每个渠道都有默认形态、可选形态和中文名", () => {
    for (const c of CHANNELS) {
      expect(CHANNEL_DEFAULT_FORMAT[c], `${c} 缺默认形态`).toBeTruthy();
      expect(CHANNEL_SELECTABLE_FORMATS[c]?.length, `${c} 没有可选形态`).toBeGreaterThan(0);
      expect(CHANNEL_LABELS[c], `${c} 缺中文名`).toBeTruthy();
    }
  });

  /**
   * **默认形态必须落在可选列表的第一项**。
   *
   * 界面的选择器拿 `CHANNEL_DEFAULT_FORMAT` 当默认值、拿 `CHANNEL_SELECTABLE_FORMATS`
   * 当选项。默认值不在选项里时,原生 `<select>` **静默显示成空白** —— 不报错、不警告,
   * 用户看到的是一个没有内容的框。第一项而不是「包含即可」,是因为顺序也决定界面顺序。
   */
  it("默认形态就是可选列表的第一项", () => {
    for (const c of CHANNELS) {
      expect(
        CHANNEL_SELECTABLE_FORMATS[c][0],
        `${c} 的默认形态 ${CHANNEL_DEFAULT_FORMAT[c]} 不在可选列表首位`,
      ).toBe(CHANNEL_DEFAULT_FORMAT[c]);
    }
  });

  it("可选形态不能重复(重复会让 React key 撞车,选项也会出现两次)", () => {
    for (const c of CHANNELS) {
      const list = CHANNEL_SELECTABLE_FORMATS[c];
      expect(new Set(list).size, `${c} 的可选形态有重复:${list.join(" / ")}`).toBe(list.length);
    }
  });

  it("每个形态都能显示中文名", () => {
    for (const c of CHANNELS) {
      for (const f of CHANNEL_SELECTABLE_FORMATS[c]) {
        expect(FORMAT_LABELS[f], `${c} 的形态 ${f} 没有中文名`).toBeTruthy();
      }
    }
  });

  /** 多形态渠道按可选列表渲染选择器 */
  it("小红书支持图文和视频,知乎有多种", () => {
    expect(CHANNEL_SELECTABLE_FORMATS.xiaohongshu).toEqual(["note", "video_script"]);
    expect(CHANNEL_SELECTABLE_FORMATS.zhihu.length).toBeGreaterThan(1);
  });
});

/**
 * 知乎的默认形态(2026-09-22 定位修正)。
 *
 * 原来是 `answer`,那条路是**断的**:回答必须指定目标问题,而 `PublishJobPayload` 里
 * 没有这个字段,`prefillNote` 见到 answer 直接报错。于是知乎的默认发布链路走不通。
 *
 * 改成 `article` 同时修掉两件事:
 * 1. **定位** —— Gravity 是替用户发布他自己内容的「发布者」,回答是依附别人问题的姿态
 *    (原提示词原话:「回答一个已存在的相关问题……不是自说自话」);
 * 2. **可用性** —— 文章路径本来就能跑通,缺的只是把默认值指过去。
 */
describe("知乎默认形态", () => {
  it("默认是长文,不是回答", () => {
    expect(CHANNEL_DEFAULT_FORMAT.zhihu).toBe("article");
  });

  it("回答降级为可主动选的形态,没被拿掉", () => {
    // 拿掉等于把路堵死 —— 等「问题从哪来」定了还要接回来
    expect(CHANNEL_SELECTABLE_FORMATS.zhihu).toContain("answer");
    // 但它**不该**是默认:那样默认链路又断了
    expect(CHANNEL_SELECTABLE_FORMATS.zhihu[0]).not.toBe("answer");
  });
});

describe("抖音视觉形态", () => {
  it("新任务默认多图，也可选择视频方案", () => {
    expect(CHANNEL_DEFAULT_FORMAT.douyin).toBe("note");
    expect(CHANNEL_SELECTABLE_FORMATS.douyin).toEqual(["note", "video_script"]);
  });
});
