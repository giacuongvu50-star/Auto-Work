import { describe, expect, it } from "vitest";
import { VIDEO_DEFAULT_RESOLUTION, VIDEO_MODEL_DEFAULT, defaultVideoDuration } from "@gravity/core";
import { checkVideoRequest } from "./videoRequest";

/**
 * `video:generate` 的入参校验。
 *
 * 这些校验值钱的地方在于:**放行一个越界值,平台会以 422 回来**,用户看到的是一句平台腔的
 * 参数错误(而且是先扣了额度还是没扣都说不准)。所以在进 provider 之前就拦掉,并把
 * 「可选什么」写进错误文案。
 */
describe("checkVideoRequest —— 模型 / 分辨率 / 时长", () => {
  it("prompt 为空 → 拒(前后空白也算空)", () => {
    expect(checkVideoRequest({ prompt: "   " })).toEqual({ ok: false, error: "prompt 不能为空" });
    expect(checkVideoRequest(undefined)).toEqual({ ok: false, error: "prompt 不能为空" });
  });

  it("什么都不传 → 补默认模型 / 默认分辨率 / 该组合下的默认时长", () => {
    const r = checkVideoRequest({ prompt: "一只猫" });
    expect(r).toEqual({
      ok: true,
      modelId: VIDEO_MODEL_DEFAULT,
      resolution: VIDEO_DEFAULT_RESOLUTION,
      duration: defaultVideoDuration(VIDEO_MODEL_DEFAULT, VIDEO_DEFAULT_RESOLUTION),
    });
  });

  it("合法值原样通过", () => {
    // 注意别拿默认模型配 2K —— 默认档是海螺,它没有 2K(H3 才有)
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", resolution: "2K", duration: 10 })).toEqual({
      ok: true,
      modelId: "MiniMax-H3",
      resolution: "2K",
      duration: 10,
    });
  });

  it("不认识的模型 → 报错,不静默降级(静默降级会让用户以为自己在用另一个模型)", () => {
    const r = checkVideoRequest({ prompt: "x", modelId: "sora" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("不认识的视频模型");
  });

  it("分辨率不支持 → 报错里带上可选值", () => {
    const r = checkVideoRequest({ prompt: "x", resolution: "4K" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/不支持 4K 分辨率.*768P/);
  });

  it("海螺 2.3不接受区间外的时长 —— 它是离散档 6 / 10,不是 4~15", () => {
    for (const bad of [5, 7, 15]) {
      const r = checkVideoRequest({ prompt: "x", modelId:"MiniMax-Hailuo-2.3", duration: bad });
      expect(r.ok, `${bad} 秒本该被拒`).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/时长只能是 6 \/ 10 秒/);
    }
  });

  it("**时长要连分辨率一起判**:海螺 1080P 只吃 6 秒,配 10 秒是非法组合", () => {
    const bad = checkVideoRequest({ prompt: "x", modelId: "MiniMax-Hailuo-2.3", resolution: "1080P", duration: 10 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/1080P 下的时长只能是 6 秒/);

    expect(
      checkVideoRequest({ prompt: "x", modelId: "MiniMax-Hailuo-2.3", resolution: "1080P", duration: 6 }).ok,
    ).toBe(true);
  });

  it("H3 是区间(4~15 任意整数),但它的分辨率里没有 1080P", () => {
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", duration: 7 }).ok).toBe(true);
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", duration: 4 }).ok).toBe(true);
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", duration: 15 }).ok).toBe(true);
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", duration: 16 }).ok).toBe(false);

    const wrongRes = checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", resolution: "1080P" });
    expect(wrongRes.ok).toBe(false);
    if (!wrongRes.ok) expect(wrongRes.error).toMatch(/不支持 1080P 分辨率.*768P \/ 2K/);
  });

  it("抖音竖屏画幅只允许在 H3 上请求", () => {
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", ratio: "9:16" })).toMatchObject({ ok: true, ratio: "9:16" });
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-Hailuo-2.3", ratio: "9:16" })).toMatchObject({ ok: false });
    expect(checkVideoRequest({ prompt: "x", modelId: "MiniMax-H3", ratio: "adaptive" })).toMatchObject({ ok: false });
  });

  it("切换回海螺后拦截遗留的竖屏提示词", () => {
    expect(checkVideoRequest({ prompt: "9:16 竖版画面", modelId: "MiniMax-Hailuo-2.3" })).toMatchObject({ ok: false });
    expect(checkVideoRequest({ prompt: "竖屏画面", modelId: "MiniMax-Hailuo-2.3" })).toMatchObject({ ok: false });
    expect(checkVideoRequest({ prompt: "9:16 竖屏画面", modelId: "MiniMax-H3", ratio: "9:16" })).toMatchObject({ ok: true });
  });
});

it('保留 Wan 静音参数并拒绝无效音频类型',()=>{
 expect(checkVideoRequest({prompt:'雨',modelId:'wan3.0-video',duration:5,audio:false})).toMatchObject({ok:true,audio:false});
 expect(checkVideoRequest({prompt:'雨',modelId:'wan3.0-video',audio:'false' as unknown as boolean})).toMatchObject({ok:false});
});

it.each([['MiniMax-H3-Highspeed', 4], ['MiniMax-H3-Max', 5]] as const)(
  '%s accepts its minimum duration and concrete portrait ratio', (modelId, duration) => {
    const input = {prompt:'镜头', modelId, resolution:'768P', ratio:'9:16', duration};
    expect(checkVideoRequest(input)).toMatchObject({ok:true,modelId,resolution:'768P',duration});
    expect(checkVideoRequest({...input,duration:duration-1}).ok).toBe(false);
    expect(checkVideoRequest({...input,resolution:'2K'}).ok).toBe(false);
  },
);
