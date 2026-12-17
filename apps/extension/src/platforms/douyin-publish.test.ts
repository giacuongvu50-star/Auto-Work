// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { douyinManagePage, douyinPublishPage } from "./douyin-publish";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { PublishPageContext } from "./publish-page";

/**
 * 抖音发布适配 —— 只测**能在 jsdom 里复现**的那部分(沿 `zhihu-publish.test.ts` 的同一分寸)。
 *
 * 选择器与上传/转码时序都要真机验证,而**它们在这份文件里是已知未实测的**(见
 * 适配器头部与 `docs/39` §10)。这里钉的是四条**不依赖真机**的约定:
 * 认哪些页面、素材按 MIME 怎么分流、视频与图片同时来了怎么办、以及**按钮不可点时不许放行**。
 */

/**
 * jsdom 没有实现 `DataTransfer`(真实浏览器里才有)。
 *
 * 替身只需要「能把 File 装进去、并暴露成 `files`」这两点 —— 适配器只用到这两个。
 * **不断言 `input.files` 的内容**:jsdom 的 `files` setter 对非 FileList 值的处理
 * 与浏览器不同,断言它会测成「jsdom 的行为」而不是「适配器的行为」。
 * 真正要保证的是**哪个入口收到了 change 事件**,那才是分流对不对的可观测证据。
 */
class FakeDataTransfer {
  files: File[] = [];
  items = { add: (f: File) => { this.files.push(f); } };
}
vi.stubGlobal("DataTransfer", FakeDataTransfer);

const cmd = (over: Partial<PublishCommand> = {}): PublishCommand =>
  ({ jobId: "j", executionId: "e", channel: "douyin", expectedAccountId: "acc", title: "标题", body: "正文", images: [], ...over }) as PublishCommand;

/** 身份已核对通过的上下文 */
const identity: PublishPageContext = { creatorId: () => "acc" };

const VIDEO = () => new File([new Uint8Array(16)], "v.mp4", { type: "video/mp4" });
const IMAGE = () => new File([new Uint8Array(16)], "a.png", { type: "image/png" });

/** 一个「标题框 + 正文编辑器 + 一个可点的发布按钮」的最小页面 */
function pageHtml({ publishDisabled = false } = {}) {
  document.body.innerHTML = `
    <textarea placeholder="填写标题"></textarea>
    <div contenteditable="true"></div>
    <input type="file" accept="image/png,image/jpeg" />
    <input type="file" accept="video/mp4" />
    <span>重新上传</span>
    <button ${publishDisabled ? "disabled" : ""}>发布</button>
  `;
  // jsdom 没有布局,offsetParent 恒为 null → publishButton 的「可见」判据会把按钮过滤掉。
  // 这里把 offsetParent 打桩成 document.body,模拟「它渲染出来了」。
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get(this: HTMLElement) {
      return this.tagName === "BUTTON" ? document.body : null;
    },
  });
  // jsdom 的 `input.files` setter 只接受真正的 FileList(浏览器里才构造得出来),
  // 而适配器的动作是「把 File 塞进去 + 派发 change」。把 setter 换成可赋值的即可,
  // **不断言它的内容** —— 要验的是 change 落在哪个入口。
  Object.defineProperty(HTMLInputElement.prototype, "files", {
    configurable: true,
    get(this: HTMLInputElement & { _testFiles?: File[] }) { return this._testFiles ?? []; },
    set(this: HTMLInputElement & { _testFiles?: File[] }, value: File[]) { this._testFiles = value; },
  });
  // jsdom 没实现 execCommand(它在 Chrome 里已废弃但内容脚本仍靠它把正文写进富文本编辑器)。
  // 替身写成**覆盖**而不是追加 —— 测的是分流与核对,不是文本插入语义;
  // 写成追加的话正文会被写两遍,check 的逐字核对必然不过。
  (document as unknown as { execCommand: (cmd: string, ui: boolean, text: string) => boolean }).execCommand =
    (_cmd, _ui, text) => {
      document.querySelector("[contenteditable]")!.textContent = text;
      return true;
    };
  // 让 check 的正文核对通过:contenteditable 里要有与 command.body 相同的内容
  document.querySelector("[contenteditable]")!.textContent = "正文";
}

/** 监听两个上传入口有没有收到 change —— 分流对不对就看这个 */
function watchInputs() {
  let video = false;
  let image = false;
  videoInput().addEventListener("change", () => { video = true; });
  imageInput().addEventListener("change", () => { image = true; });
  return { videoChanged: () => video, imageChanged: () => image };
}

const titleOf = () => document.querySelector<HTMLTextAreaElement>("textarea")!;
const videoInput = () => document.querySelector<HTMLInputElement>('input[accept*="video"]')!;
const imageInput = () => document.querySelector<HTMLInputElement>('input[accept*="image"]')!;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("matches(认哪些页面)", () => {
  it("只认创作中心那个 origin", () => {
    expect(douyinPublishPage.matches("https://creator.douyin.com", "/creator-micro/content/upload")).toBe(true);
    expect(douyinPublishPage.matches("https://creator.douyin.com", "/creator-micro/content/publish")).toBe(true);
    expect(douyinPublishPage.matches("https://creator.douyin.com", "/creator-micro/content/post/video")).toBe(true);
    expect(douyinPublishPage.matches("https://creator.douyin.com", "/creator-micro/content/publish-media/image-text")).toBe(true);
    expect(douyinPublishPage.matches("https://creator.douyin.com", "/creator-micro/content/post/image")).toBe(true);
    // 消费者域不是发布页 —— 认错会让采集页被当成发布页
    expect(douyinPublishPage.matches("https://www.douyin.com", "/creator-micro/content/upload")).toBe(false);
  });
});

describe("上传前的页签准备", () => {
  it("图文任务先切到图文页签，不要求上传前出现标题框", async () => {
    document.body.innerHTML = '<div class="tab-item-abc">发布视频</div><div class="tab-item-abc">发布图文</div><input type="file" accept="image/png" />';
    const imageTab = document.querySelectorAll<HTMLElement>("div")[1]!;
    const click = vi.spyOn(imageTab, "click");
    await douyinPublishPage.prepare(document, cmd({ images: [{ name: "a.png", mime: "image/png", size: 16 }] }), identity);
    expect(click).toHaveBeenCalledOnce();
  });

  it("视频任务切到视频页签，缺少对应上传入口时停止", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div class="tab-item-abc">发布视频</div><div class="tab-item-abc">发布图文</div><input type="file" accept="image/png" />';
    const videoTab = document.querySelectorAll<HTMLElement>("div")[0]!;
    const click = vi.spyOn(videoTab, "click");
    const result = douyinPublishPage.prepare(document, cmd({ images: [{ name: "v.mp4", mime: "video/mp4", size: 16, kind: "video" }] }), identity);
    const assertion = expect(result).rejects.toThrow(/视频上传入口/);
    await vi.advanceTimersByTimeAsync(20_100);
    await assertion;
    expect(click).toHaveBeenCalledOnce();
  });

  it("页签和文件入口晚于内容脚本出现时等待页面渲染", async () => {
    document.body.innerHTML = "";
    setTimeout(() => { document.body.innerHTML = '<div class="tab-item-abc">发布视频</div><input type="file" accept="video/mp4" />'; }, 50);
    await douyinPublishPage.prepare(document, cmd({ images: [{ name: "v.mp4", mime: "video/mp4", size: 16, kind: "video" }] }), identity);
    expect(document.querySelector(".tab-item-abc")?.textContent).toBe("发布视频");
  });
});

describe("作品管理页回执", () => {
  const submittedAt = Date.parse("2026-09-29T15:05:20+08:00");
  const workUrl = "https://www.douyin.com/video/1234567890123456789";
  function managePage(status: string, link = workUrl) {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
    document.body.innerHTML = `<main><h1>内容管理</h1><div><span>00:15 标题</span><span>2026年9月29日 15:05</span><span>${status}</span>${link ? `<a href="${link}">查看作品</a>` : ""}</div></main>`;
  }

  it("只在作品标题、提交时间、状态和公开链接一致时认定发布", async () => {
    managePage("已发布");
    expect(douyinManagePage.matches("https://creator.douyin.com", "/creator-micro/content/manage")).toBe(true);
    expect(douyinManagePage.submissionDone(document, "/creator-micro/content/manage")).toBe(true);
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toEqual({
      phase: "published", noteUrl: workUrl, message: "已在抖音作品管理页核对同一作品",
    });
  });

  it("只有全局已发布或缺少公开链接时保持待确认", async () => {
    managePage("已发布", "");
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ pending: "no-match" });
    document.querySelector("span")!.textContent = "00:15 标题2";
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ pending: "no-match" });
  });

  it("时间在提交前的同名旧作品不能充当回执", async () => {
    managePage("已发布");
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt: submittedAt + 24 * 60 * 60_000 }), identity)).toMatchObject({ pending: "no-match" });
  });

  it("短信验证延迟超过十分钟时仍可核对唯一作品", async () => {
    managePage("审核中", "");
    document.querySelectorAll("span")[1]!.textContent = "2026年9月29日 15:17";
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ phase: "reviewing" });
  });

  it("审核中的同一作品只记审核中，账号不一致直接停止", async () => {
    managePage("审核中", "");
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ phase: "reviewing" });
    await expect(douyinManagePage.inspect(document, cmd({ submittedAt }), { creatorId: () => "another" })).rejects.toThrow(/账号不一致/);
  });

  it("列表把标题和正文合并时仍能识别同一条审核中作品", async () => {
    managePage("审核中", "");
    document.querySelector("span")!.textContent = "00:15 标题 正文";
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ phase: "reviewing" });
    document.querySelector("span")!.textContent = "00:15 标题 其他正文";
    expect(await douyinManagePage.inspect(document, cmd({ submittedAt }), identity)).toMatchObject({ pending: "no-match" });
  });
});

describe("素材按 MIME 分流", () => {
  it("视频进视频入口,**不**进图片入口", async () => {
    pageHtml();
    const { videoChanged, imageChanged } = watchInputs();
    await douyinPublishPage.fill(document, cmd(), [VIDEO()], identity);

    expect(videoChanged()).toBe(true);
    expect(imageChanged(), "图片入口不该被碰").toBe(false);
  });

  it("发布按钮已可点但视频仍在上传时，等到完成预览再填写并提交", async () => {
    pageHtml();
    const progress = document.createElement("span");
    progress.textContent = "上传过程中请不要删除/移动文件 8%";
    document.body.append(progress);
    const result = douyinPublishPage.fill(document, cmd(), [VIDEO()], identity);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(titleOf().value).toBe("");
    progress.remove();
    await result;
    expect(titleOf().value).toBe("标题");
  });

  it("图片进图片入口,**不**进视频入口", async () => {
    pageHtml();
    const { videoChanged, imageChanged } = watchInputs();
    await douyinPublishPage.fill(document, cmd(), [IMAGE()], identity);

    expect(imageChanged()).toBe(true);
    expect(videoChanged(), "视频入口不该被碰").toBe(false);
  });

  it("视频与图片同时来了 → 抛错,不替上游猜该发哪一种", async () => {
    // 载荷层(`validatePublishPayload`)保证两者互斥,走到这里说明上游没按规矩来。
    // 猜错的代价是「发出去的不是用户选的那个」,所以宁可停下来。
    pageHtml();
    await expect(douyinPublishPage.fill(document, cmd(), [VIDEO(), IMAGE()], identity)).rejects.toThrow(
      /同时收到/,
    );
  });

  it("身份对不上就不填 —— 别把内容填进别人的账号", async () => {
    pageHtml();
    const wrong: PublishPageContext = { creatorId: () => "someone-else" };
    await expect(douyinPublishPage.fill(document, cmd(), [VIDEO()], wrong)).rejects.toThrow(/账号不一致/);
    expect(titleOf().value).toBe("");
  });
});

describe("check:按钮不可点就不许放行", () => {
  it("内容都对 + 按钮可点 → 返回按钮", () => {
    pageHtml();
    titleOf().value = "标题";
    expect(douyinPublishPage.check(document, cmd(), identity).textContent?.trim()).toBe("发布");
  });

  it("忽略抖音富文本编辑器自动添加的零宽占位符", () => {
    pageHtml();
    titleOf().value = "标题";
    document.querySelector("[contenteditable]")!.textContent = "正文\u200b";
    expect(douyinPublishPage.check(document, cmd(), identity).textContent?.trim()).toBe("发布");
  });

  it("**按钮被禁用时抛错** —— 视频转码没完成时它正是禁用的", () => {
    // 这条是 2026-09-23 加的:原先只看「找没找到按钮」,会把一个点不动的按钮
    // 当成「可以发布了」返回回去,于是发布静静地什么也没发生。
    pageHtml({ publishDisabled: true });
    titleOf().value = "标题";
    expect(() => douyinPublishPage.check(document, cmd(), identity)).toThrow(/没找到唯一可用的/);
  });

  it("标题没写进去要停下(选择器猜错的兜底)", () => {
    pageHtml();
    titleOf().value = "别的";
    expect(() => douyinPublishPage.check(document, cmd(), identity)).toThrow(/标题未正确写入/);
  });
});
