import { resolveVideoModel } from './video';
import { describe, expect, it, vi } from "vitest";
import {
  createMockVideoProvider,
  createVideoProvider,
  defaultVideoDuration,
  isVideoDurationValid,
  isVideoResolutionValid,
  toVideoModelId,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,
  VIDEO_MODELS,
  videoDurations,
  videoModelOf,
  videoResolutions,
} from "./video";

/**
 * 视频 provider 契约(2026-09-23 改成**异步任务**形态,接 MiniMax H3)。
 *
 * 这里锁两件事:
 * 1. mock 与真 provider 形状一致(含进度回调)—— 真 provider 换了,mock 不跟着换的话,
 *    「没配 Key 也能跑通链路」这条就会悄悄断掉;
 * 2. 模型清单与参数校验是**数据驱动**的:加 H3-Max 只改清单,不该动校验逻辑的 if。
 */

describe("createMockVideoProvider(契约与真 provider 保持一致)", () => {
  it("name = 'mock'", () => {
    expect(createMockVideoProvider().name).toBe("mock");
  });

  it("返 1024 字节 buffer + mimeType=video/mp4,并带上 taskId / 时长 / 分辨率", async () => {
    const res = await createMockVideoProvider().generate({ prompt: "开箱视频" });

    expect(res.buffer).toBeInstanceOf(Uint8Array);
    expect(res.buffer.byteLength).toBe(1024);
    expect(res.mimeType).toBe("video/mp4");
    expect(res.prompt).toBe("开箱视频");
    // 真 provider 会带回平台任务 id 与**回读**的时长/分辨率 —— mock 也得有,否则 UI 与
    // 调用方要写两套
    expect(res.taskId).toBeTruthy();
    expect(res.durationSec).toBe(defaultVideoDuration(VIDEO_MODEL_DEFAULT, VIDEO_DEFAULT_RESOLUTION));
    expect(res.resolution).toBeTruthy();
  });

  it("按请求的时长 / 分辨率回传(而不是恒返默认值)", async () => {
    const res = await createMockVideoProvider().generate({ prompt: "x", duration: 10, resolution: "2K" });
    expect(res.durationSec).toBe(10);
    expect(res.resolution).toBe("2K");
  });

  it("轮询进度通过 onProgress 往外冒(UI 靠它显示「已等 xx 秒」)", async () => {
    const seen = vi.fn();
    await createMockVideoProvider().generate({ prompt: "x", onProgress: seen });

    expect(seen).toHaveBeenCalled();
    const first = seen.mock.calls[0]?.[0];
    expect(["queued", "running"]).toContain(first.status);
    expect(typeof first.elapsedMs).toBe("number");
  });

  it("模拟 500ms latency(dogfooding 时看得到进度反馈)", async () => {
    const t0 = Date.now();
    await createMockVideoProvider().generate({ prompt: "x" });
    const dt = Date.now() - t0;
    expect(dt).toBeGreaterThanOrEqual(450);
    expect(dt).toBeLessThan(2000);
  });
});

describe("视频模型清单与参数校验(数据驱动,加模型只改清单)", () => {
  it("默认模型在清单里,且清单非空", () => {
    expect(VIDEO_MODELS.length).toBeGreaterThan(0);
    expect(VIDEO_MODELS.some((m) => m.id === VIDEO_MODEL_DEFAULT)).toBe(true);
  });

  it("每档都写了分辨率与可选时长(空清单会让校验形同虚设)", () => {
    for (const m of VIDEO_MODELS) {
      expect(m.presets.length, `${m.id} 没有预设`).toBeGreaterThan(0);
      expect(m.displayName.length).toBeGreaterThan(0);
      expect(m.note.length).toBeGreaterThan(0);
      for (const p of m.presets) {
        expect(videoDurations(m.id, p.resolution).length, `${m.id} 的 ${p.resolution} 没有时长`).toBeGreaterThan(0);
      }
    }
  });

  it("时长是**离散档还是区间**,按各家契约给(用区间表达离散档会放行平台不接受的组合)", () => {
    // H3:4~15 任意整数 → 展开成 12 项
    expect(videoDurations("MiniMax-H3", "768P")).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    // 海螺 2.3:768P 只有 6 / 10
    expect(videoDurations("MiniMax-Hailuo-2.3", "768P")).toEqual([6, 10]);
    // 海螺 2.3:1080P 只有 6 —— 这就是「区间表达不了」的那一档
    expect(videoDurations("MiniMax-Hailuo-2.3", "1080P")).toEqual([6]);
  });

  it("分辨率按模型给(H3 有 2K,海螺有 1080P,没有交集的部分各自都没有)", () => {
    expect(videoResolutions("MiniMax-H3")).toEqual(["768P", "2K"]);
    expect(videoResolutions("MiniMax-Hailuo-2.3")).toEqual(["768P", "1080P"]);
  });

  it("时长校验**要连分辨率一起判**(海螺 1080P 只吃 6 秒)", () => {
    // 同一个 10 秒:768P 合法,1080P 非法 —— 只看模型或只看时长都会判错
    expect(isVideoDurationValid("MiniMax-Hailuo-2.3", "768P", 10)).toBe(true);
    expect(isVideoDurationValid("MiniMax-Hailuo-2.3", "1080P", 10)).toBe(false);
    // 同一个模型:7 秒谁都不吃(它不是 6 或 10)
    expect(isVideoDurationValid("MiniMax-Hailuo-2.3", "768P", 7)).toBe(false);
    // H3 则是区间内任意整数
    expect(isVideoDurationValid("MiniMax-H3", "768P", 7)).toBe(true);
    expect(isVideoDurationValid("MiniMax-H3", "768P", 3)).toBe(false);
    // 平台只收整数秒
    expect(isVideoDurationValid("MiniMax-H3", "768P", 5.5)).toBe(false);
  });

  it("分辨率校验:清单里有的才认,大小写敏感", () => {
    expect(isVideoResolutionValid("MiniMax-H3", "2K")).toBe(true);
    expect(isVideoResolutionValid("MiniMax-H3", "1080P")).toBe(false); // H3 没有 1080P
    expect(isVideoResolutionValid("MiniMax-Hailuo-2.3", "1080P")).toBe(true);
    expect(isVideoResolutionValid("MiniMax-Hailuo-2.3", "768p")).toBe(false);
  });

  it("defaultVideoDuration 给的是该组合下的合法值(优先 6 秒)", () => {
    for (const m of VIDEO_MODELS) {
      for (const r of videoResolutions(m.id)) {
        const d = defaultVideoDuration(m.id, r);
        expect(isVideoDurationValid(m.id, r, d), `${m.id} @ ${r} 的默认时长 ${d} 反而不合法`).toBe(true);
      }
    }
    expect(defaultVideoDuration("MiniMax-Hailuo-2.3", "1080P")).toBe(6);
  });

  it("toVideoModelId:白名单外一律收成 undefined(不认识的模型不会被拼进请求体)", () => {
    expect(toVideoModelId(VIDEO_MODEL_DEFAULT)).toBe(VIDEO_MODEL_DEFAULT);
    expect(toVideoModelId("sora")).toBeUndefined();
    expect(toVideoModelId(undefined)).toBeUndefined();
  });

  it("videoModelOf 对未知 id 回落默认模型(不抛:调用方已经过白名单)", () => {
    expect(videoModelOf("不存在的模型" as never).id).toBe(VIDEO_MODEL_DEFAULT);
  });
});

describe("createVideoProvider(注册表)", () => {
  it("name='mock' → 返 mock 实例", () => {
    expect(createVideoProvider("mock").name).toBe("mock");
  });

  it("未知 name → 回落 mock(真 provider 在宿主主进程里装配,不在这里)", () => {
    expect(createVideoProvider("byok-not-yet-implemented").name).toBe("mock");
  });
});

it('defaults unconfigured video nodes to H3 Lite and preserves explicit choices', () => {
  for (const id of [undefined, '', 'default', 'MiniMax-H3-Lite']) {
    expect(resolveVideoModel(id)).toBe('MiniMax-H3-Lite');
    expect(videoResolutions(resolveVideoModel(id))[0]).toBe('480P');
  }
  for (const id of ['MiniMax-H3','MiniMax-H3-Max','MiniMax-H3-Highspeed','wan3.0-video','MiniMax-Hailuo-2.3']) {
    expect(resolveVideoModel(id)).toBe(id);
  }
});
