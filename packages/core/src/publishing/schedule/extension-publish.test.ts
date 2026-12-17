import { describe, expect, it } from "vitest";
import { canExtensionPublish, canPublishTransition, extensionPublishInactivityMs, PUBLISH_CONSTRAINTS, publishBody, validatePublishPayload } from "./extension-publish";
import { CHANNELS } from "../../types";

describe("发布输入与不可重复提交边界", () => {
  const payload = { variantId: "v", title: "测试", body: "正文", hashtags: ["测试"], coverPaths: ["image.png"] };
  it('手动提交模式只在支持的渠道按布尔值保存，不默默退回自动提交',()=>{
    expect(validatePublishPayload({...payload,manualSubmit:true},'douyin')).toMatchObject({manualSubmit:true});
    expect(()=>validatePublishPayload({...payload,manualSubmit:'true'},'douyin')).toThrow();
    expect(validatePublishPayload({...payload,manualSubmit:true},'xiaohongshu')).toMatchObject({manualSubmit:true});
    expect(()=>validatePublishPayload({...payload,coverPaths:[],manualSubmit:true},'zhihu')).toThrow();
  });
  it("图片与视频任务的失联期限与上传时长匹配", () => {
    expect(extensionPublishInactivityMs({})).toBe(5 * 60_000);
    expect(extensionPublishInactivityMs({ videoPath: "/clip.mp4" })).toBe(20 * 60_000);
  });
  it("不静默截断超长标题或正文", () => {
    expect(() => validatePublishPayload({ ...payload, title: "字".repeat(21) }, "xiaohongshu")).toThrow("标题共21字，最多20字");
    expect(() => validatePublishPayload({ ...payload, body: "字".repeat(1000) }, "xiaohongshu")).toThrow();
    expect(validatePublishPayload({ ...payload, extension: { phase: "published" } }, "xiaohongshu")).not.toHaveProperty("extension");
  });
  it("提交后或结果未知时永远不能再次进入提交", () => {
    expect(canPublishTransition("uploading", "submitting")).toBe(true);
    expect(canPublishTransition("uploading", "uploading")).toBe(true);
    for (const phase of ["submitting", "unknown", "reviewing", "published", "needs_action"] as const) expect(canPublishTransition(phase, "submitting")).toBe(false);
    expect(canPublishTransition("unknown", "published")).toBe(true);
  });
});

/**
 * 约束**按渠道分**(2026-09-22)。
 *
 * 原先这套规则写死在小红书上:标题 20 字上限、必须 1~9 张图。加知乎时它直接撞墙 ——
 * 一篇正常标题的文章在服务端就被 400 拒了,而报错说的是「请检查标题(最多20字)」,
 * 看不出是「用了别人的规则」。
 */
describe("发布约束按渠道分", () => {
  const base = { variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: [] };

  it("知乎不强制配图,小红书必须有图", () => {
    // 知乎文章封面可选 —— 按小红书的规则要求 1~9 张,等于把合法的知乎内容判成不合法
    expect(() => validatePublishPayload({ ...base, title: "标题" }, "zhihu")).not.toThrow();
    expect(() => validatePublishPayload({ ...base, title: "标题" }, "xiaohongshu")).toThrow();
  });

  it("知乎图片必须与正文素材位置逐一对应", () => {
    const body = "开头\n[素材:步骤图]\n中间\n[素材：结果图]\n结尾";
    expect(() => validatePublishPayload({ ...base, body, coverPaths: ["/one.png", "/two.png"] }, "zhihu")).not.toThrow();
    expect(() => validatePublishPayload({ ...base, body, coverPaths: ["/one.png"] }, "zhihu")).toThrow(/每个素材位置/);
    expect(() => validatePublishPayload({ ...base, coverPaths: ["/one.png"] }, "zhihu")).toThrow(/每个素材位置/);
  });

  it("知乎的标题上限比小红书宽", () => {
    const title30 = "字".repeat(30);
    expect(() => validatePublishPayload({ ...base, title: title30 }, "xiaohongshu")).toThrow();
    expect(() => validatePublishPayload({ ...base, title: title30 }, "zhihu")).not.toThrow();
  });

  it("知乎回答没有目标问题，插件不能把它悄悄发成文章", () => {
    // 插件侧只有 `zhuanlan.zhihu.com/write`(文章编辑器)，回答需要挂在一个已有问题下。
    // 放过去的结果是「用户以为发了回答，平台上多了一篇独立文章」，而且不可撤销。
    expect(() => validatePublishPayload({ ...base, format: "answer" }, "zhihu")).toThrow(/目标问题/);
    expect(validatePublishPayload({ ...base, format: "article" }, "zhihu").format).toBe("article");
  });

  it("每张表里 minImages 不能大于 maxImages(否则任何输入都过不了)", () => {
    for (const [channel, c] of Object.entries(PUBLISH_CONSTRAINTS)) {
      expect(c!.minImages, `${channel} 的 minImages > maxImages`).toBeLessThanOrEqual(c!.maxImages);
      expect(c!.maxTitleChars, `${channel} 的标题上限必须为正`).toBeGreaterThan(0);
    }
  });

  it("不在表里的渠道一律拒绝,且给出可读原因", () => {
    // 未知渠道也不能被当成可用
    expect(() => validatePublishPayload({ ...base, title: "标题" }, "weibo" as never)).toThrow();
  });

  it("抖音在表里了 —— 但只覆盖图文(docs/39 P1-t)", () => {
    // 2026-09-22 加入。这条**不是**在说「抖音能发了」:
    // 覆盖的只有**图文**,视频那条要扩载荷(现在是图文形状),见 docs/39 的 A5/A6。
    // 之所以单列一条而不是并进上面那条:上面那条的语义是「不在表里 = 拒绝」,
    // 抖音已经不属于那种情况了 —— 把它留在那儿会让读到的人以为抖音仍不支持。
    expect(canExtensionPublish("douyin")).toBe(true);
    // 带图才过 —— 抖音图文**必须有图**(minImages: 1),这一条顺便把「数值确实生效」验了
    expect(() =>
      validatePublishPayload({ ...base, title: "标题", coverPaths: ["/a.png"] }, "douyin"),
    ).not.toThrow();
    // 没图就拒:抖音发纯文字是另一回事,不在本次范围
    expect(() => validatePublishPayload({ ...base, title: "标题" }, "douyin")).toThrow();
  });

  it("抖音允许无配文的图片或视频，其他渠道仍要求正文", () => {
    expect(validatePublishPayload({ ...base, body: "", coverPaths: ["/a.png"] }, "douyin").body).toBe("");
    expect(validatePublishPayload({ ...base, body: "", videoPath: "/v.mp4" }, "douyin").body).toBe("");
    expect(() => validatePublishPayload({ ...base, body: "" }, "zhihu")).toThrow();
    expect(publishBody({ body: "", hashtags: ["穿搭"] })).toBe("#穿搭");
  });

  it("形态(format)要带出去 —— 知乎一个渠道多种形态", () => {
    // 原先 validate 的返回值把它丢了。小红书只有一种形态所以没暴露,加知乎就会撞上
    const r = validatePublishPayload({ ...base, title: "标题", format: "article" }, "zhihu");
    expect(r.format).toBe("article");
  });

  it("视频与图文互斥:由 videoPath 有没有值决定走哪条(docs/39 A5)", () => {
    const img = { ...base, title: "标题", coverPaths: ["/a.png"] };
    // 抖音:图文与视频两条都支持
    expect(() => validatePublishPayload(img, "douyin")).not.toThrow();
    expect(() =>
      validatePublishPayload({ ...base, title: "标题", coverPaths: [], videoPath: "/v.mp4" }, "douyin"),
    ).not.toThrow();
  });

  it("不支持视频的渠道带上 videoPath 一律拒", () => {
    // 知乎的约束里没有 `video` —— 缺省就是「这个渠道不发视频」。
    // 这条防的是「UI 漏判渠道、把视频塞给了图文渠道」:不拦的话会走到
    // 「按图文的规则校验通过了,然后插件的 fill 拿到一个视频文件去当图片传」。
    for (const channel of ["zhihu"] as const) {
      expect(() =>
        validatePublishPayload({ ...base, title: "标题", coverPaths: [], videoPath: "/v.mp4" }, channel),
      ).toThrow(/暂不支持发布视频/);
    }
  });

  it("抖音视频目前不收封面 —— 给了要拒,而不是传上去再失败", () => {
    // `video: { maxCoverImages: 0 }`。抖音视频有封面这回事,但插件能不能填对没实测过,
    // 所以先按「不收」收口(与 zhihu 当初「封面可选但上传另写一套」同一个取舍)。
    expect(() =>
      validatePublishPayload({ ...base, title: "标题", coverPaths: ["/cover.png"], videoPath: "/v.mp4" }, "douyin"),
    ).toThrow(/不支持封面/);
  });

  it("视频路径本身也要过校验(空串不算、超长拒绝)", () => {
    // 空串走的是图文那条(与「没有 videoPath」等价),不该被当成视频
    expect(() => validatePublishPayload({ ...base, title: "标题", videoPath: "" }, "douyin")).toThrow();
    expect(() =>
      validatePublishPayload({ ...base, title: "标题", videoPath: "/" + "x".repeat(2100) }, "douyin"),
    ).toThrow(/路径不合法/);
  });

  it("表覆盖的渠道 ⊆ 渠道枚举(拼错渠道名会静默变成「不支持」)", () => {
    for (const channel of Object.keys(PUBLISH_CONSTRAINTS)) {
      expect(CHANNELS as string[]).toContain(channel);
    }
  });
});


describe("B站视频投稿载荷", () => {
  const base = { variantId: "v", title: "视频标题", body: "视频简介", hashtags: ["软件测试"], coverPaths: [], videoPath: "/v.mp4", bilibili: { category: "科技数码", declaration: "含AI生成内容" } };
  it("仅收单视频并保留用户选择的分区和声明", () => {
    expect(canExtensionPublish("bilibili")).toBe(true);
    expect(validatePublishPayload(base, "bilibili").bilibili).toEqual(base.bilibili);
    expect(() => validatePublishPayload({ ...base, videoPath: undefined }, "bilibili")).toThrow(/需要选择一段视频/);
    expect(() => validatePublishPayload({ ...base, coverPaths: ["/cover.png"] }, "bilibili")).toThrow(/不支持封面/);
  });
  it("不猜声明，不支持未实现的转载来源，不静默截断字段", () => {
    expect(() => validatePublishPayload({ ...base, bilibili: undefined }, "bilibili")).toThrow(/创作声明/);
    expect(() => validatePublishPayload({ ...base, bilibili: { ...base.bilibili, declaration: "内容为转载" } }, "bilibili")).toThrow(/转载/);
    expect(() => validatePublishPayload({ ...base, title: "字".repeat(81) }, "bilibili")).toThrow();
    expect(() => validatePublishPayload({ ...base, body: "字".repeat(2001) }, "bilibili")).toThrow();
    expect(() => validatePublishPayload({ ...base, hashtags: ["字".repeat(21)] }, "bilibili")).toThrow(/标签/);
    expect(() => validatePublishPayload({ ...base, hashtags: ["#测试", "测试"] }, "bilibili")).toThrow(/重复/);
  });
});

it('小红书视频不要求图片，但必须与所选形式一致且不能夹带封面',()=>{
 const video={variantId:'v',title:'我的一天',body:'回家做饭。',hashtags:['日常'],format:'video_script',coverPaths:[],videoPath:'/clip.mp4',manualSubmit:true};
 expect(validatePublishPayload(video,'xiaohongshu')).toMatchObject(video);
 expect(()=>validatePublishPayload({...video,format:'note'},'xiaohongshu')).toThrow('形式与发布素材');
 expect(()=>validatePublishPayload({...video,videoPath:undefined},'xiaohongshu')).toThrow('形式与发布素材');
 expect(()=>validatePublishPayload({...video,coverPaths:['/cover.png']},'xiaohongshu')).toThrow('封面');
 expect(()=>validatePublishPayload({...video,body:'字'.repeat(1000)},'xiaohongshu')).toThrow();
});
