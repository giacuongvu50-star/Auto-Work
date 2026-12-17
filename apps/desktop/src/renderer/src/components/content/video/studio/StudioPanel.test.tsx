// @vitest-environment jsdom
import { selectWorkshopTask } from "../../workspace/tasks/workshopTaskSelect.testHelpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { PlanTask } from "@gravity/core";
import StudioPanel, { formatElapsed, quotaText } from "./StudioPanel";

/**
 * 图片 / 视频创作面板的**任务可选范围**(2026-09-21 实机反馈)。
 *
 * 原先只列 `status === "todo"` —— 于是产出过一次内容的任务状态变成待审核 / 待发布之后,
 * 它就从下拉里消失,再也选不到、没法再调一版 prompt。实机现象正是:用户「最近生成」里
 * 那两条内容对应的任务,恰好就是下拉里缺的那两条。
 *
 * 新规则:除**已发布 / 已跳过**外都可选。
 */

function task(over: Partial<PlanTask>): PlanTask {
  return {
    id: "t1",
    planId: "p1",
    date: "2026-09-21",
    channel: "xiaohongshu",
    topic: "选题",
    format: "note",
    status: "todo",
    ...over,
  } as PlanTask;
}

function renderPanel(tasks: PlanTask[]) {
  render(<StudioPanel kind="image" tasks={tasks} onClose={vi.fn()} />);
}

beforeEach(() => { localStorage.setItem("gravity:workshop:image-purpose:image", "illustration"); localStorage.setItem("gravity:workshop:image-layout", "model"); });
afterEach(() => { cleanup(); localStorage.clear(); });

/** 「任务」下拉的选项。
 *
 *  **必须限定范围**:面板里还有「模型」与「画风」两个下拉(图片专属),
 *  不加限定的 get(All)ByRole("option") 会把它们的选项一起数进来 ——
 *  第一版这么写就撞上了(当时只有画风那 5 项,现在又多了模型 2 项)。 */
function taskOptions(): HTMLElement[] {
  fireEvent.click(screen.getByLabelText("任务"));
  return within(screen.getByRole("listbox")).getAllByRole("option");
}

describe("StudioPanel:哪些任务能选来生成 prompt", () => {
  it("待审核 / 待发布 的任务**在**列表里 —— 这就是本次修的那条", () => {
    renderPanel([
      task({ id: "a", status: "review", topic: "待审核的选题" }),
      task({ id: "b", status: "ready", topic: "待发布的选题" }),
    ]);

    const options = taskOptions();
    expect(options.map((o) => o.getAttribute("aria-label"))).toEqual([
      "待审核 · 待审核的选题 · 小红书 · 图文笔记 · 2026-09-21",
      "待发布 · 待发布的选题 · 小红书 · 图文笔记 · 2026-09-21",
    ]);
  });

  it("已发布 / 已跳过任务也在来源列表中", () => {
    renderPanel([
      task({ id: "a", status: "todo", topic: "能选的" }),
      task({ id: "b", status: "published", topic: "已发布的" }),
      task({ id: "c", status: "skipped", topic: "已跳过的" }),
    ]);

    const labels = taskOptions().map((o) => o.getAttribute("aria-label") ?? "");
    expect(labels.some((l) => l.includes("能选的"))).toBe(true);
    expect(labels.some((l) => l.includes("已发布的"))).toBe(true);
    expect(labels.some((l) => l.includes("已跳过的"))).toBe(true);
  });

  it("选项文案带真实状态 —— 用户能看出哪条已经产出过", () => {
    renderPanel([task({ status: "generating", topic: "生成中的" })]);
    expect(taskOptions()[0]).toHaveAttribute("aria-label", "生成中 · 生成中的 · 小红书 · 图文笔记 · 2026-09-21");
  });

  it("已发布任务仍可选择，但生成入口禁用", () => {
    renderPanel([task({ status: "published", topic: "已发布的" })]);

    expect(screen.getByRole("combobox", { name: "任务" })).toBeEnabled();
    expect(screen.getByText(/已发布任务仅供查看/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /自动生成 prompt/ })).toBeDisabled();
  });

  it("默认选中第一条可选任务", () => {
    renderPanel([
      task({ id: "a", status: "ready", topic: "第一条" }),
      task({ id: "b", status: "todo", topic: "第二条" }),
    ]);
    expect(screen.getByRole("combobox", { name: "任务" })).toHaveAttribute("value", "a");
  });
});

describe("StudioPanel:自动生成 prompt 的结果呈现", () => {
  const stubGravity = (generatePrompt: unknown) => {
    (window as unknown as { gravity: unknown }).gravity = {
      plan: { generatePrompt },
      // quota.get 是面板打开时取的「今日额度」,不 stub 的话那几个用例会走 catch 分支
      // (不崩,但拿不到要断言的那行)—— 见文件末尾的「今日额度」一组。
      image: { generate: vi.fn() },
      quota: { get: vi.fn().mockResolvedValue(null) },
      video: { generate: vi.fn() },
    };
  };

  afterEach(() => {
    delete (window as unknown as { gravity?: unknown }).gravity;
  });

  it("模型给出正文 → 正常填入 textarea,没有兜底提示", async () => {
    stubGravity(vi.fn(async () => ({ ok: true, prompt: "模型写的 prompt" })));
    renderPanel([task({ status: "todo" })]);

    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveValue("模型写的 prompt"));
    expect(screen.queryByText(/已用模板生成/)).toBeNull();
  });

  it("Mock 占位产物 → 明说看不到内容,而不是摆一个看不见的 1×1 预览(实机反馈)", async () => {
    // 实机:生成"成功"但用户看不到任何预览 —— 因为真图片模型未接,产出是 1×1 占位图,
    // 摆到页面上就是一个点。UI 显示「生成成功」等于在骗人。
    stubGravity(vi.fn(async () => ({ ok: true, prompt: "prompt" })));
    (window as unknown as { gravity: { image: { generate: unknown } } }).gravity.image.generate = vi.fn(
      async () => ({ ok: true, filePath: "/tmp/asset_x.png", mimeType: "image/png", placeholder: true }),
    );
    renderPanel([task({ status: "todo" })]);

    fireEvent.change(screen.getByRole("textbox", { name: "Prompt" }), { target: { value: "一只猫" } });
    fireEvent.click(screen.getByRole("button", { name: /生成图片/ }));

    expect(await screen.findByText(/Mock 占位产物/)).toBeInTheDocument();
    expect(screen.getByText(/看不到内容/)).toBeInTheDocument();
    expect(screen.queryByTestId("studio-result-image")).toBeNull(); // 不摆那个看不见的图
  });

  it("真产物 → 渲染预览,且 file:// URL 把空格编码了(userData 路径里有空格)", async () => {
    stubGravity(vi.fn(async () => ({ ok: true, prompt: "prompt" })));
    (window as unknown as { gravity: { image: { generate: unknown } } }).gravity.image.generate = vi.fn(
      async () => ({
        ok: true,
        filePath: "/Users/x/Application Support/@gravity/desktop/a b.png",
        mimeType: "image/png",
      }),
    );
    renderPanel([task({ status: "todo" })]);

    fireEvent.change(screen.getByRole("textbox", { name: "Prompt" }), { target: { value: "一只猫" } });
    fireEvent.click(screen.getByRole("button", { name: /生成图片/ }));

    const img = await screen.findByTestId("studio-result-image");
    // 裸拼空格是非法 URL,Chromium 会静默加载失败
    // @ 也会被编码成 %40 —— 合法且无害;关键是空格不能裸奔
expect(img.getAttribute("src")).toBe("file:///Users/x/Application%20Support/%40gravity/desktop/a%20b.png");
  });

  it("模型没给出正文 → 填入模板兜底内容 + **灰字**说明(不是红字错误:prompt 是可用的)", async () => {
    stubGravity(
      vi.fn(async () => ({
        ok: true,
        prompt: "秋季新品上市 的写实风格产品图,适合小红书投放",
        usedTemplate: true,
        notice: "模型没给出可用的 prompt(输出被 max_tokens 截断),已用模板生成,可直接手动修改",
      })),
    );
    renderPanel([task({ status: "todo" })]);

    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveValue(
        "秋季新品上市 的写实风格产品图,适合小红书投放",
      ),
    );
    const notice = screen.getByText(/已用模板生成/);
    expect(notice).toBeInTheDocument();
    // 语义要对:这是「说明」不是「错误」——用 muted,别用 destructive
    expect(notice.className).toContain("text-muted-foreground");
    expect(screen.queryByText(/请重试/)).toBeNull();
  });
});

/**
 * 模型直选(2026-09-22)。
 *
 * 加这个下拉的理由:image-01-live 原先**只能**靠「选了画风」隐式切过去 —— 想用低延迟档
 * 又不要画风就没有入口。现在两档都能直选。
 *
 * 两个下拉是联动的(image-01 不吃画风),联动规则锁在这里 —— 它是「用户以为生效了、
 * 其实被平台静默忽略」这类问题的来源。
 */
describe("StudioPanel:图片模型直选 + 画风联动", () => {
  const generate = vi.fn(async () => ({ ok: true, filePath: "/tmp/a.png", mimeType: "image/png" }));

  beforeEach(() => {
    generate.mockClear();
    (window as unknown as { gravity: unknown }).gravity = {
      plan: { generatePrompt: vi.fn() },
      image: { generate },
      video: { generate: vi.fn() },
      quota: { get: vi.fn().mockResolvedValue(null) },
    };
  });

  afterEach(() => {
    delete (window as unknown as { gravity?: unknown }).gravity;
  });

  /** 填 prompt → 点生成,等着看 generate 收到了什么 */
  function generateWith(prompt: string) {
    fireEvent.change(screen.getByRole("textbox", { name: "Prompt" }), { target: { value: prompt } });
    fireEvent.click(screen.getByRole("button", { name: /生成图片/ }));
  }

  it("默认 image-01 / 不使用画风,生成时把模型一起传下去", async () => {
    renderPanel([task({ status: "todo" })]);
    const mode = screen.getByRole("combobox", { name: "生图模式" });
    expect(mode).toHaveValue("standard");
    expect(screen.getByRole("option", { name: "通用写实" })).toHaveValue("standard");
    expect(screen.getByRole("option", { name: "风格插画" })).toHaveValue("quick");
    expect(screen.getByRole("combobox", { name: "画风" })).toHaveValue("");

    generateWith("一只猫");
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ taskId: "t1", prompt: "一只猫", quality: "standard", modelId: "image-01", aspectRatio: "4:3" }));
  });

  it("选画风 → 模型自动切到 image-01-live(不切的话画风会被平台静默忽略)", async () => {
    renderPanel([task({ status: "todo" })]);
    fireEvent.change(screen.getByRole("combobox", { name: "画风" }), { target: { value: "漫画" } });

    expect(screen.getByRole("combobox", { name: "生图模式" })).toHaveValue("quick");

    generateWith("一只猫");
    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith({ taskId: "t1", prompt: "一只猫", quality: "quick", modelId: "image-01-live", style: "漫画", aspectRatio: "4:3" }),
    );
  });

  it("切回通用写实清除画风，生成时恢复 image-01", async () => {
    renderPanel([task({ status: "todo" })]);
    fireEvent.change(screen.getByRole("combobox", { name: "画风" }), { target: { value: "水彩" } });
    fireEvent.change(screen.getByRole("combobox", { name: "生图模式" }), { target: { value: "standard" } });

    expect(screen.getByRole("combobox", { name: "画风" })).toHaveValue("");

    generateWith("一只猫");
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ taskId: "t1", prompt: "一只猫", quality: "standard", modelId: "image-01", aspectRatio: "4:3" }));
  });

  it("直选 image-01-live 但不要画风 → 模型是它,请求里不带 style", async () => {
    // 这正是「加模型下拉」要解决的那个场景
    renderPanel([task({ status: "todo" })]);
    fireEvent.change(screen.getByRole("combobox", { name: "生图模式" }), { target: { value: "quick" } });
    expect(screen.getByRole("combobox", { name: "画风" })).toHaveValue("");

    generateWith("一只猫");
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ taskId: "t1", prompt: "一只猫", quality: "quick", modelId: "image-01-live", aspectRatio: "4:3" }));
  });
});

/**
 * 今日额度那行(2026-09-22)。
 *
 * 数字来自主进程的 `image:quota`(与闸门**共用**同一套取数)—— 显示多少就按多少拦。
 * 这里盯两件事:数字要对,以及「这个数是从哪来的」要说清楚(拉不到时会退到缓存 / 免费档)。
 */
describe("StudioPanel:今日额度显示", () => {
  const quota = {
    dailyQuota: 12,
    usedToday: 3,
    remaining: 9,
    planId: "pro",
    source: "server" as const,
    enforced: true,
  };

  beforeEach(() => {
    (window as unknown as { gravity: unknown }).gravity = {
      plan: { generatePrompt: vi.fn() },
      image: { generate: vi.fn(async () => ({ ok: true, filePath: "/tmp/a.png" })) },
      video: { generate: vi.fn(), onProgress: vi.fn(() => () => {}) },
      quota: { get: vi.fn() },
    };
  });

  afterEach(() => {
    delete (window as unknown as { gravity?: unknown }).gravity;
  });

  it("面板打开就把「今日剩余」摆出来(额度、已用、剩余三个数都在)", async () => {
    (window as unknown as { gravity: { quota: { get: unknown } } }).gravity.quota.get = vi
      .fn()
      .mockResolvedValue(quota);

    renderPanel([task({ status: "todo" })]);

    const line = await screen.findByTestId("studio-image-quota");
    expect(line).toHaveTextContent("今日剩余 9 张");
    expect(line).toHaveTextContent("已用 3 / 额度 12 张/天");
  });

  it("取不到额度 → 整行不渲染(而不是显示 0 或 undefined)", async () => {
    (window as unknown as { gravity: { quota: { get: unknown } } }).gravity.quota.get = vi
      .fn()
      .mockRejectedValue(new Error("IPC 挂了"));

    renderPanel([task({ status: "todo" })]);

    // 等一拍:useEffect 里的 promise 落定后仍不该出现那一行
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Prompt" })).toBeInTheDocument());
    expect(screen.queryByTestId("studio-image-quota")).toBeNull();
  });

  it("额度不是刚拉到的 → 文案里带来源,让人知道该查网络还是查档位", () => {
    expect(quotaText({ ...quota, source: "cache" }, "张")).toContain("上次同步的额度");
    expect(quotaText({ ...quota, planId: null, source: "fallback" }, "张")).toContain("按免费档算");
    // 刚从服务端拉到的那次不加后缀(常态不该有噪音)
    expect(quotaText(quota, "张")).not.toContain("上次同步");
    expect(quotaText(quota, "张")).not.toContain("免费档");
  });

  it("还没配 Key → 说清「生成的是占位产物、不占额度」,而不是报一个永远不动的剩余", () => {
    const text = quotaText({ ...quota, enforced: false }, "张");
    expect(text).toContain("还没配");
    expect(text).toContain("占位产物");
    expect(text).toContain("不占额度");
  });

  it("量词跟着 kind 走:视频说「条」不说「张」", () => {
    expect(quotaText({ ...quota, remaining: 2, usedToday: 1, dailyQuota: 3 }, "条")).toContain("剩余 2 条");
  });
});

/**
 * 视频链路(2026-09-23 接 MiniMax H3)。
 *
 * 这里盯三件用户看得见的事:参数能选、生成中知道等了多久、成片不在应用里播
 * (Electron 不含 H.264 解码,内嵌播放必然是黑屏 —— 所以给的是系统播放器按钮)。
 */
describe("StudioPanel:视频链路(MiniMax H3)", () => {
  const generate = vi.fn();
  const openPath = vi.fn(async () => ({ ok: true }));
  let progressHandler: ((p: { status: "queued" | "running"; elapsedMs: number }) => void) | null = null;

  beforeEach(() => {
    progressHandler = null;
    generate.mockReset();
    openPath.mockClear();
    (window as unknown as { gravity: unknown }).gravity = {
      plan: { generatePrompt: vi.fn() },
      image: { generate: vi.fn() },
      video: {
        generate,
        onProgress: (h: (p: { status: "queued" | "running"; elapsedMs: number }) => void) => {
          progressHandler = h;
          return () => {
            progressHandler = null;
          };
        },
      },
      quota: {
        get: vi.fn().mockResolvedValue({
          dailyQuota: 1,
          usedToday: 0,
          remaining: 1,
          planId: "pro",
          source: "server",
          enforced: true,
        }),
      },
      app: { openPath },
    };
  });

  afterEach(() => {
    delete (window as unknown as { gravity?: unknown }).gravity;
  });

  function renderVideo() {
    render(<StudioPanel kind="video" tasks={[task({ status: "todo", format: "video_script" })]} onClose={vi.fn()} />);
  }

  function generateWith(prompt: string) {
    fireEvent.change(screen.getByRole("textbox", { name: "Prompt" }), { target: { value: prompt } });
    fireEvent.click(screen.getByRole("button", { name: /生成视频/ }));
  }

  it("默认档是H3 Lite / 480P / 6 秒,并把模型与参数一起传下去", async () => {
    generate.mockResolvedValue({ ok: true, filePath: "/tmp/v.mp4", durationSec: 6 });
    renderVideo();

    expect(screen.getByRole("combobox", { name: "生成质量" })).toHaveValue("preview");
    expect(screen.getByRole("combobox", { name: "时长" })).toHaveValue("6");
    expect(screen.getByText(/^输出分辨率：/)).toBeInTheDocument();

    generateWith("一只猫在窗台上");
    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith({
        prompt: "一只猫在窗台上",
        taskId: "t1",
        modelId: "MiniMax-H3-Lite",
        resolution: "480P",
        duration: 6,
      }),
    );
  });

  it("改时长 / 分辨率 → 传的是改后的值(不是把选择吞掉)", async () => {
    generate.mockResolvedValue({ ok: true, filePath: "/tmp/v.mp4" });
    renderVideo();
    fireEvent.change(screen.getByLabelText("视频模型"), {target:{value:"minimax"}});

    fireEvent.change(screen.getByRole("combobox", { name: "时长" }), { target: { value: "10" } });
    fireEvent.change(screen.getByRole("combobox", { name: "生成质量" }), { target: { value: "fine" } });
    generateWith("x");

    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({ modelId:"MiniMax-H3", resolution:"2K", duration:10 })),
    );
  });

  it("Lite 预览支持 4 至 15 秒，固定显示 480P", () => {
    renderVideo();
    expect(screen.getByLabelText("生成质量")).toBeDisabled();
    expect(screen.getByText(/^输出分辨率：480P/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("时长")).getAllByRole("option")).toHaveLength(12);
  });

  it("从 Wan 切回 Lite 时重置不支持的两秒时长", () => {
    renderVideo();
    fireEvent.change(screen.getByLabelText("视频模型"), {target:{value:"wan"}});
    fireEvent.change(screen.getByLabelText("时长"), {target:{value:"2"}});
    fireEvent.change(screen.getByLabelText("视频模型"), {target:{value:"lite"}});
    expect(screen.getByLabelText("时长")).toHaveValue("6");
  });

  it("生成期间显示「已等多久」——分钟级任务不给反馈,用户分不清在跑还是卡死", async () => {
    // 让 generate 挂着不返回,好在生成中注入进度事件
    generate.mockImplementation(() => new Promise(() => {}));
    renderVideo();
    generateWith("x");

    await waitFor(() => expect(progressHandler).not.toBeNull());
    act(() => progressHandler?.({ status: "running", elapsedMs: 80_000 }));

    expect(await screen.findByTestId("studio-video-progress")).toHaveTextContent("生成中 — 已等 1 分 20 秒");
  });

  it("成片不内嵌播放:给「用系统播放器打开」,点了才去调 shell.openPath", async () => {
    generate.mockResolvedValue({ ok: true, filePath: "/tmp/userData/assets/p1/v.mp4", durationSec: 5 });
    renderVideo();
    generateWith("x");

    // 内嵌 <video> 在 Electron 里必然 onError(H.264),所以不该出现
    expect(await screen.findByTestId("open-in-player")).toBeInTheDocument();
    expect(document.querySelector("video")).toBeNull();

    fireEvent.click(screen.getByTestId("open-in-player"));
    await waitFor(() => expect(openPath).toHaveBeenCalledWith("/tmp/userData/assets/p1/v.mp4"));
  });

  it("额度行用「条」这个量词(视频不是「张」)", async () => {
    renderVideo();
    expect(await screen.findByTestId("studio-video-quota")).toHaveTextContent("今日剩余 1 条");
  });

  it("formatElapsed:不到一分钟报秒,超过就报「X 分 Y 秒」", () => {
    expect(formatElapsed(45_000)).toBe("45 秒");
    expect(formatElapsed(80_000)).toBe("1 分 20 秒");
    expect(formatElapsed(600_000)).toBe("10 分 0 秒");
  });
});

it("切换图片来源任务清空上一条任务的描述", async () => {
  renderPanel([task({id:"one",topic:"任务一"}),task({id:"two",topic:"任务二"})]);
  fireEvent.change(screen.getByLabelText("Prompt"),{target:{value:"任务一的画面描述"}});
  selectWorkshopTask("任务", "two");
  expect(screen.getByLabelText("Prompt")).toHaveValue("");
  expect(screen.getByRole("combobox",{name:"任务"})).toHaveAttribute("value", "two");
});


it("抖音任务请求实际 9:16 图片", async () => {
  const generate=vi.fn(async()=>({ok:true,filePath:"/tmp/a.png"}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{image:{generate},quota:{get:async()=>null},video:{}}});
  renderPanel([task({channel:"douyin"})]);
  fireEvent.change(screen.getByLabelText("Prompt"),{target:{value:"竖屏画面"}});
  fireEvent.click(screen.getByRole("button",{name:"生成图片"}));
  await waitFor(()=>expect(generate).toHaveBeenCalledWith(expect.objectContaining({aspectRatio:"9:16"})));
});
it("抖音任务选 H3 时请求实际 9:16 视频", async () => {
  const generate=vi.fn(async()=>({ok:true,filePath:"/tmp/a.mp4"}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{video:{generate,onProgress:()=>()=>{}},quota:{get:async()=>null}}});
  render(<StudioPanel kind="video" tasks={[task({channel:"douyin",format:"video_script"})]} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("combobox",{name:"生成质量"}),{target:{value:"ultra"}});
  fireEvent.change(screen.getByLabelText("Prompt"),{target:{value:"竖屏视频"}});
  fireEvent.click(screen.getByRole("button",{name:"生成视频"}));
  await waitFor(()=>expect(generate).toHaveBeenCalledWith(expect.objectContaining({ratio:"9:16"})));
});
it("载入选中任务的脚本，不必再调用提示词生成", async () => {
  const generatePrompt=vi.fn();
  Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},content:{get:async()=>({channel:"bilibili",variants:[{id:"v",title:"已有脚本",body:"已完成的口播",hashtags:[]}]})},video:{onProgress:()=>()=>{}},quota:{get:async()=>null}}});
  render(<StudioPanel kind="video" tasks={[task({channel:"bilibili",format:"video_script",contentId:"c",status:"review"})]} onClose={vi.fn()} />);
  await waitFor(()=>expect(screen.getByLabelText("Prompt")).toHaveValue("已有脚本\n\n已完成的口播"));
  expect(generatePrompt).not.toHaveBeenCalled();
});


it("提示词生成期间原任务被移除，迟到的结果不会写入新任务", async () => {
  let resolve!: (value: {ok:boolean;prompt:string}) => void;
  const generatePrompt=vi.fn(()=>new Promise<{ok:boolean;prompt:string}>(done=>{resolve=done}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},video:{}}});
  const {rerender}=render(<StudioPanel kind="image" tasks={[task({id:"one"})]} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button",{name:/自动生成 prompt/}));
  rerender(<StudioPanel kind="image" tasks={[task({id:"two"})]} onClose={vi.fn()} />);
  await act(async()=>resolve({ok:true,prompt:"旧任务的提示词"}));
  expect(screen.getByLabelText("Prompt")).toHaveValue("");
  expect(screen.getByRole("combobox",{name:"任务"})).toHaveAttribute("value", "two");
});

it("自动生成图片描述传入所选画风", async () => {
  const generatePrompt=vi.fn(async()=>({ok:true,prompt:"新描述"}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},video:{}}});
  renderPanel([task({id:"one"})]);
  fireEvent.change(screen.getByRole("combobox",{name:"画风"}),{target:{value:"水彩"}});
  fireEvent.click(screen.getByRole("button",{name:/自动生成 prompt/}));
  await waitFor(()=>expect(generatePrompt).toHaveBeenCalledWith({taskId:"one",kind:"image",imagePurpose:"illustration",imageStyle:"水彩",imageQuality:"quick",imageModelId:"image-01-live",imageAspectRatio:"4:3"}));
});
it("自动生成视频描述使用当前模型和时长", async () => {
  const generatePrompt=vi.fn(async()=>({ok:true,prompt:"新描述"}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},video:{onProgress:()=>()=>{}}}});
  render(<StudioPanel kind="video" tasks={[task({id:"one",format:"video_script"})]} onClose={vi.fn()} />);
  const duration=Number((screen.getByRole("combobox",{name:"时长"}) as HTMLSelectElement).value);
  fireEvent.click(screen.getByRole("button",{name:/自动生成 prompt/}));
  await waitFor(()=>expect(generatePrompt).toHaveBeenCalledWith({taskId:"one",kind:"video",videoModelId:"MiniMax-H3-Lite",videoDurationSec:duration}));
});

it("多图先显示每张独立描述，修改后按顺序生成并保存全部结果",async()=>{
 const prompts=[1,2,3].map(index=>({title:`小程序费用-${index}`,prompt:`软件需求说明-${index}`}));
 const generatePrompt=vi.fn(async()=>({ok:true,prompt:prompts[0].prompt,prompts}));
 const generate=vi.fn(async({prompt}:{prompt:string})=>({ok:true,filePath:`/tmp/${prompt}.png`,mimeType:"image/png"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},image:{generate},quota:{get:vi.fn(async()=>({remaining:9,enforced:true,dailyQuota:9,usedToday:0}))}}});
 const onGenerated=vi.fn();render(<StudioPanel kind="image" tasks={[task({topic:"做一个小程序多少钱"})]} onClose={vi.fn()} onGenerated={onGenerated}/>);
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 expect(screen.getByRole("button",{name:"生成 3 张图片"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"重新生成整组提示词"}));
 await waitFor(()=>expect(screen.getByLabelText("第 3 张图片描述")).toHaveValue("软件需求说明-3"));
 expect(generatePrompt).toHaveBeenCalledWith(expect.objectContaining({imageCount:3,taskId:"t1"}));
 fireEvent.change(screen.getByLabelText("第 2 张图片描述"),{target:{value:"支付接口集成示意"}});
 fireEvent.click(screen.getByRole("button",{name:"生成 3 张图片"}));
 await waitFor(()=>expect(onGenerated).toHaveBeenCalledTimes(3));
 expect(generate.mock.calls.map(call=>call[0].prompt)).toEqual(["软件需求说明-1","支付接口集成示意","软件需求说明-3"]);
 expect(screen.getByText("已完成 3/3 张，已加入素材库")).toBeInTheDocument();
});
it("多图中途失败保留已完成图片并停止后续请求",async()=>{
 const generate=vi.fn().mockResolvedValueOnce({ok:true,filePath:"/tmp/first.png",mimeType:"image/png"}).mockResolvedValueOnce({ok:false,error:"额度不足"});
 Object.defineProperty(window,"gravity",{configurable:true,value:{image:{generate},quota:{get:vi.fn(async()=>null)}}});
 const onGenerated=vi.fn();render(<StudioPanel kind="image" tasks={[task({})]} onClose={vi.fn()} onGenerated={onGenerated}/>);
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 for(let index=1;index<=3;index++)fireEvent.change(screen.getByLabelText(`第 ${index} 张图片描述`),{target:{value:`描述${index}`}});
 fireEvent.click(screen.getByRole("button",{name:"生成 3 张图片"}));
 await screen.findAllByText(/第 2 张生成失败/);expect(generate).toHaveBeenCalledTimes(2);expect(onGenerated).toHaveBeenCalledOnce();
 expect(screen.getByText("已完成 1/3 张，已加入素材库")).toBeInTheDocument();
 generate.mockResolvedValueOnce({ok:true,filePath:"/tmp/second.png",mimeType:"image/png"}).mockResolvedValueOnce({ok:true,filePath:"/tmp/third.png",mimeType:"image/png"});
 fireEvent.click(screen.getByRole("button",{name:"继续生成剩余 2 张图片"}));
 await waitFor(()=>expect(onGenerated).toHaveBeenCalledTimes(3));
 expect(generate.mock.calls.map(call=>call[0].prompt)).toEqual(["描述1","描述2","描述2","描述3"]);
 expect(screen.getByText("已完成 3/3 张，已加入素材库")).toBeInTheDocument();
});


it("中文配图传递用户修改后的文字供插画与排版",async()=>{
 const card={heading:"小程序开发费用",takeaway:"需求范围决定工作量",points:["先确认业务功能"]};
 const generate=vi.fn(async()=>({ok:true,filePath:"/tmp/card.png",mimeType:"image/png"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt:async()=>({ok:true,prompt:"软件功能示意",card})},image:{generate},quota:{get:async()=>({remaining:1,enforced:true,dailyQuota:1,usedToday:0})}}});
 renderPanel([task({topic:"小程序开发费用"})]);
 fireEvent.click(screen.getByRole("radio",{name:/中文配图/}));
 fireEvent.click(screen.getByRole("button",{name:/自动生成 prompt/}));
 const heading=await screen.findByLabelText("卡片标题");
 fireEvent.change(heading,{target:{value:"报价前先确认哪些需求"}});
 const visual = screen.getByLabelText("画面构思 · 实际绘制的插画");
 expect(visual).toHaveValue("软件功能示意");
 fireEvent.change(visual,{target:{value:"用户端与商家订单处理页面之间的业务关系"}});
 fireEvent.click(screen.getByRole("button",{name:"生成图片"}));
 await waitFor(()=>expect(generate).toHaveBeenCalledWith(expect.objectContaining({prompt:"用户端与商家订单处理页面之间的业务关系",card:{...card,heading:"报价前先确认哪些需求"}})));
 expect(screen.getByTestId("studio-image-quota")).toBeInTheDocument();
});

it("单图卡片切至多图再回来，按可见文案计数且能重新生成",async()=>{
 const generate=vi.fn(async()=>({ok:true,filePath:"/tmp/card.png",mimeType:"image/png"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{image:{generate},quota:{get:async()=>null}}});
 renderPanel([task({topic:"小程序开发费用"})]);
 fireEvent.click(screen.getByRole("radio",{name:/中文配图/}));
 fireEvent.change(screen.getByLabelText("卡片标题"),{target:{value:"功能范围决定开发费用"}});
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 fireEvent.click(screen.getByRole("radio",{name:"单图"}));
 expect(screen.getByLabelText("卡片标题")).toHaveValue("功能范围决定开发费用");
 expect(screen.getByRole("button",{name:"生成图片"})).toBeDisabled();
 fireEvent.change(screen.getByLabelText("画面构思 · 实际绘制的插画"),{target:{value:"研发团队在白板上拆解报价明细"}});
 expect(screen.getByRole("button",{name:"生成图片"})).toBeEnabled();
 expect(screen.queryByText(/^0 字/)).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"生成图片"}));
 await waitFor(()=>expect(generate).toHaveBeenCalledWith(expect.objectContaining({card:expect.objectContaining({heading:"功能范围决定开发费用"})})));
});
it("模型描述和多图手工编辑内容在数量切换后保留",()=>{
 renderPanel([task({})]);
 fireEvent.change(screen.getByLabelText("Prompt"),{target:{value:"软件业务流程编辑插画"}});
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 fireEvent.change(screen.getByLabelText("第 2 张图片描述"),{target:{value:"接口连接关系图"}});
 fireEvent.change(screen.getByLabelText("生成张数"),{target:{value:"4"}});
 expect(screen.getByLabelText("第 2 张图片描述")).toHaveValue("接口连接关系图");
 fireEvent.click(screen.getByRole("radio",{name:"单图"}));
 expect(screen.getByLabelText("Prompt")).toHaveValue("软件业务流程编辑插画");
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 expect(screen.getByLabelText("第 2 张图片描述")).toHaveValue("接口连接关系图");
});
it("扫描当前任务文案展示主题与依据，无需调用模型",async()=>{
 const generatePrompt=vi.fn();
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},content:{get:async()=>({taskId:"t1",channel:"xiaohongshu",variants:[{id:"v",title:"小程序多少钱",body:"费用取决于需求范围。支付接口需要集成与维护。"}]})},quota:{get:async()=>null}}});
 renderPanel([task({topic:"小程序多少钱",contentId:"c"})]);
 fireEvent.click(screen.getByRole("button",{name:"扫描文案"}));
 await screen.findByText(/核心表达：费用取决于需求范围/);
 expect(screen.getByText(/已读取当前文案/)).toBeInTheDocument();expect(generatePrompt).not.toHaveBeenCalled();
});
it("自动规划保留模型绘图选择，不强制转换为文字卡片",async()=>{
 const card={heading:"小程序费用",takeaway:"需求决定工作量",points:["功能范围需要明确"]};
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt:async()=>({ok:true,prompt:"功能模块与接口关系的编辑插画",card})},quota:{get:async()=>null}}});
 renderPanel([task({})]);fireEvent.click(screen.getByRole("button",{name:/自动生成 prompt/}));
 await waitFor(()=>expect(screen.getByLabelText("Prompt")).toHaveValue("功能模块与接口关系的编辑插画"));
 expect(screen.getByRole("radio",{name:/模型绘图/})).toBeChecked();expect(screen.queryByLabelText("卡片标题")).not.toBeInTheDocument();
});

it("图片任务提供文案创作同款渠道筛选与新建任务入口",()=>{
 const onNavigate=vi.fn();render(<StudioPanel kind="image" tasks={[task({id:"x",channel:"xiaohongshu"}),task({id:"z",channel:"zhihu",status:"published",topic:"知乎任务"})]} onNavigate={onNavigate} onClose={vi.fn()}/>);
 fireEvent.click(screen.getByRole("button",{name:/知乎/}));
 expect(screen.getByRole("combobox",{name:"任务"})).toHaveAttribute("value","z");expect(taskOptions()).toHaveLength(1);
 expect(screen.getByRole("button",{name:"生成图片"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:/新建创作任务/}));expect(onNavigate).toHaveBeenCalledWith("calendar");
});


it("普通图片创作必须先选择用途，选择会记住，换用途清除旧方向", async () => {
 localStorage.removeItem("gravity:workshop:image-purpose:image");
 const generatePrompt=vi.fn(async()=>({ok:true,prompt:"封面主体和标题空间"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},image:{}}});
 const view=render(<StudioPanel kind="image" tasks={[task({})]} onClose={vi.fn()}/>);
 fireEvent.change(screen.getByLabelText("Prompt"),{target:{value:"输入了描述也必须选用途"}});
 expect(screen.getByRole("button",{name:"生成图片"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"自动生成 prompt"})).toBeDisabled();
 fireEvent.click(screen.getByRole("radio",{name:/封面.*突出主题/}));
 expect(screen.getByLabelText("Prompt")).toHaveValue("");
 expect(screen.queryByRole("radio",{name:"多图"})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"自动生成 prompt"}));
 await waitFor(()=>expect(generatePrompt).toHaveBeenCalledWith(expect.objectContaining({imagePurpose:"cover"})));
 await waitFor(()=>expect(screen.getByLabelText("Prompt")).toHaveValue("封面主体和标题空间"));
 fireEvent.click(screen.getByRole("radio",{name:/插图.*配合正文/}));
 expect(screen.getByLabelText("Prompt")).toHaveValue("");
 view.unmount();render(<StudioPanel kind="image" tasks={[task({})]} onClose={vi.fn()}/>);
 expect(screen.getByRole("radio",{name:/插图.*配合正文/})).toBeChecked();
});


it("视频片段仅显示视频脚本任务，记住的图文任务自动回落到视频任务", async()=>{
 Object.defineProperty(window,"gravity",{configurable:true,value:{quota:{get:async()=>null},video:{onProgress:()=>()=>{}},content:{get:vi.fn()}}});
 localStorage.setItem("gravity:workshop:task:video","note");
 const tasks=[task({id:"note",topic:"图文任务",format:"note"}),task({id:"article",topic:"长文任务",format:"article"}),task({id:"video",topic:"视频任务",format:"video_script"})];
 const view=render(<StudioPanel kind="video" tasks={tasks} onClose={vi.fn()}/>);
 expect(screen.getByRole("combobox",{name:"任务"})).toHaveAttribute("value","video");
 fireEvent.click(screen.getByRole("combobox",{name:"任务"}));
 expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);
 expect(within(screen.getByRole("listbox")).getByRole("option")).toHaveAccessibleName(/视频任务/);
 expect(localStorage.getItem("gravity:workshop:task:video")).toBe("video");
 view.rerender(<StudioPanel kind="video" tasks={tasks.slice(0,2)} onClose={vi.fn()}/>);
 expect(screen.getByRole("combobox",{name:"任务"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"自动生成 prompt"})).toBeDisabled();
});

it("新用户默认中文配图，并记住主动选择的模型绘图",()=>{
 localStorage.removeItem("gravity:workshop:image-layout");
 renderPanel([task({status:"todo"})]);
 expect(screen.getByRole("radio",{name:/中文配图/})).toBeChecked();
 fireEvent.click(screen.getByRole("radio",{name:/模型绘图/}));
 expect(localStorage.getItem("gravity:workshop:image-layout")).toBe("model");
 cleanup();
 renderPanel([task({status:"todo"})]);
 expect(screen.getByRole("radio",{name:/模型绘图/})).toBeChecked();
});

it("多图规划只完成部分时显示已恢复页，并保留其余手工描述",async()=>{
 const generatePrompt=vi.fn(async()=>({ok:false,prompts:[{title:"需求范围",prompt:"开发者梳理软件需求"}],error:"已保留前 1 张描述，第 2 张尚未完成"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},image:{}}});
 render(<StudioPanel kind="image" tasks={[task({})]} onClose={vi.fn()} onGenerated={vi.fn()}/>);
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 fireEvent.change(screen.getByLabelText("第 3 张图片描述"),{target:{value:"我手写的上线场景"}});
 fireEvent.click(screen.getByRole("button",{name:"重新生成整组提示词"}));
 await waitFor(()=>expect(screen.getByLabelText("第 1 张图片描述")).toHaveValue("开发者梳理软件需求"));
 expect(screen.getByLabelText("第 3 张图片描述")).toHaveValue("我手写的上线场景");
 expect(screen.getByRole("button",{name:"生成 3 张图片"})).toBeDisabled();
});

it("第一张失败时不宣称有零张可用素材，也不丢失描述",async()=>{
 const generate=vi.fn(async()=>({ok:false,error:"人物结构仍未通过检查。"}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{image:{generate},quota:{get:async()=>null}}});
 const onGenerated=vi.fn();render(<StudioPanel kind="image" tasks={[task({})]} onClose={vi.fn()} onGenerated={onGenerated}/>);
 fireEvent.click(screen.getByRole("radio",{name:"多图"}));
 for(let index=1;index<=3;index++)fireEvent.change(screen.getByLabelText(`第 ${index} 张图片描述`),{target:{value:`场景${index}`}});
 fireEvent.click(screen.getByRole("button",{name:"生成 3 张图片"}));
 const [error]=await screen.findAllByText(/第 1 张生成失败/);
 expect(error.textContent).toContain("本次尚未保存图片");
 expect(error.textContent).not.toContain("可继续使用");
 expect(error.textContent).not.toContain("。。");
 expect(screen.getByLabelText("第 1 张图片描述")).toHaveValue("场景1");
 expect(onGenerated).not.toHaveBeenCalled();
 expect(generate).toHaveBeenCalledOnce();
});

it('图文方案带入六张画面，优化保持逐页输入并保留手动编辑，切换方案重新载入', async () => {
 const pages = Array.from({length:6}, (_, i) => `原方案画面 ${i+1}：检查步骤 ${i+1}`);
 const variant = {id:'note-v',title:'上线检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:pages};
 const generatePrompt=vi.fn(async(input:{imageConcept?:string;imageContext?:string})=>({ok:true,prompt:`优化画面 ${input.imageContext?.match(/第 (\d+)\//)?.[1]}`}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},image:{}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin',contentId:'c',status:'ready'})],sourceVariant:variant,sourceVariantId:variant.id,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 6 张图片描述')).toHaveValue(pages[5]);
 expect(screen.getByLabelText('生成张数')).toHaveValue('6');
 fireEvent.change(screen.getByLabelText('第 2 张图片描述'),{target:{value:'我修改的备份画面'}});
 view.rerender(<StudioPanel {...props} sourceVariant={{...variant}}/>);
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('我修改的备份画面');
 regenerateSelectedPages([1]);
 await waitFor(()=>expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('优化画面 1'));
 expect(generatePrompt).toHaveBeenCalledWith(expect.objectContaining({taskId:'t1',variantId:'note-v',imageCount:1,imageConcept:expect.stringContaining('原方案画面 1')}));
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('我修改的备份画面');
 view.rerender(<StudioPanel {...props} sourceVariant={{...variant,id:'second',mediaPlan:['新方案单张画面']}} sourceVariantId='second'/>);
 expect(await screen.findByLabelText('Prompt')).toHaveValue('新方案单张画面');
 expect(screen.queryByLabelText('第 2 张图片描述')).toBeNull();
});

it('优化失败保留已带入的画面说明',async()=>{
 const variant={id:'v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['备份画面','回滚画面']};
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{generatePrompt:async()=>({ok:false,error:'网络异常'})},quota:{get:async()=>null},image:{}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'bilibili'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 await screen.findByLabelText('第 2 张图片描述');
 regenerateSelectedPages();
 await screen.findAllByText(/第 1 张：网络异常/);
 expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('备份画面');
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('回滚画面');
});

it('逐页优化最多两个并发，先完成先显示，失败只重试该页',async()=>{
 const variant={id:'v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张原文','第二张原文','第三张原文']};
 const pending: Array<(value:any)=>void>=[];
 const generatePrompt=vi.fn((_input:unknown)=>new Promise(resolve=>pending.push(resolve)));
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},image:{}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 await screen.findByRole('button',{name:'重新生成部分提示词'});regenerateSelectedPages();
 expect(generatePrompt).toHaveBeenCalledTimes(2);
 await act(async()=>pending[1]({ok:false,error:'模型服务超时'}));
 expect(generatePrompt).toHaveBeenCalledTimes(3);
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二张原文');
 await act(async()=>pending[0]({ok:true,prompt:'第一张优化'}));
 expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('第一张优化');
 expect(screen.getByRole('button',{name:'优化中 2/3'})).toBeDisabled();
 await act(async()=>pending[2]({ok:true,prompt:'第三张优化'}));
 expect(screen.getByLabelText('第 3 张图片描述')).toHaveValue('第三张优化');
 fireEvent.click(screen.getByRole('button',{name:'仅重试未优化的 1 张'}));
 expect(generatePrompt).toHaveBeenCalledTimes(4);
 expect(generatePrompt.mock.calls[3][0]).toMatchObject({imageCount:1,imageConcept:expect.stringContaining('第二张原文')});
 await act(async()=>pending[3]({ok:true,prompt:'第二张优化'}));
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二张优化');
 expect(screen.queryByRole('button',{name:'仅重试未优化的 1 张'})).toBeNull();
});

it('质量失败不终止整组，预览保持页码并只补缺失页',async()=>{
 const variant={id:'v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['卡片一','卡片二','卡片三']};
 const generate=vi.fn().mockResolvedValueOnce({ok:false,error:'明显畸形',qualityRejected:true}).mockResolvedValueOnce({ok:true,filePath:'/two.png',notice:'构图偏差，请预览'}).mockResolvedValueOnce({ok:true,filePath:'/three.png'}).mockResolvedValueOnce({ok:true,filePath:'/one.png'});
 Object.defineProperty(window,'gravity',{configurable:true,value:{image:{generate},quota:{get:async()=>null}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'生成 3 张图片'}));
 await screen.findByText('已完成 2/3 张，已加入素材库');
 expect(screen.getByText('构图偏差，请预览')).toBeInTheDocument();
 expect(within(screen.getByRole('region',{name:'生成结果'})).getByText('第 2 张 · 方案画面 2')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'继续生成剩余 1 张图片'}));
 await screen.findByText('已完成 3/3 张，已加入素材库');
 expect(generate).toHaveBeenCalledTimes(4);
 expect(generate.mock.calls[3][0]).toMatchObject({prompt:'卡片一'});
});

it('离开再回来恢复优化描述、手动修改与张数，不串到其他方案或任务', async () => {
 const variant={id:'saved-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['原图一','原图二','原图三']};
 const generatePrompt=vi.fn(async()=>({ok:true,prompt:'已优化的画面'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{generatePrompt},quota:{get:async()=>null},image:{}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin',contentId:'c'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 let view=render(<StudioPanel {...props}/>);
 fireEvent.change(await screen.findByLabelText('第 2 张图片描述'),{target:{value:'手动保留的画面'}});
 regenerateSelectedPages([1]);
 await waitFor(()=>expect(screen.getByRole('button',{name:'重新生成部分提示词'})).toBeEnabled());
 expect(screen.getByLabelText('第 3 张图片描述')).toHaveValue('已优化的画面');
 view.unmount();
 view=render(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toHaveValue('已优化的画面');
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('手动保留的画面');
 expect(screen.getByLabelText('生成张数')).toHaveValue('3');
 generatePrompt.mockClear();
 regenerateSelectedPages([1]);
 await waitFor(()=>expect(screen.getByRole('button',{name:'重新生成部分提示词'})).toBeEnabled());
 expect(generatePrompt).toHaveBeenCalledTimes(2);
 view.rerender(<StudioPanel {...props} sourceVariant={{...variant,id:'other'}}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toHaveValue('原图一');
 fireEvent.change(screen.getByLabelText('第 1 张图片描述'),{target:{value:'另一个方案的画面'}});
 view.rerender(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toHaveValue('已优化的画面');
 view.rerender(<StudioPanel {...props} tasks={[task({id:'other-task',channel:'douyin',contentId:'c2'})]}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toHaveValue('原图一');
});

it('异步读取原方案后保存草稿，重新打开不会被原方案覆盖', async () => {
 const content={taskId:'t1',channel:'douyin',format:'note',variants:[{id:'async-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images',mediaPlan:['原图一','原图二']}]};
 const get=vi.fn(async()=>content);
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get},quota:{get:async()=>null},image:{}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin',contentId:'async-c'})],imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 fireEvent.change(await screen.findByLabelText('第 2 张图片描述'),{target:{value:'异步方案的编辑'}});
 view.unmount();
 render(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 2 张图片描述')).toHaveValue('异步方案的编辑');
 expect(get).toHaveBeenCalledTimes(1);
});

it('存储写入失败时明确提示未保存', async () => {
 const setItem=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('quota');});
 try {
  renderPanel([task({})]);
  expect(await screen.findByText('图片描述未能保存到本机，请复制备份后再离开页面。')).toBeInTheDocument();
 } finally { setItem.mockRestore(); }
});

it('优化未全部结束时离开也保留已完成页，迟到结果不会污染其他任务', async () => {
 const variant={id:'partial-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张原文','第二张原文']};
 const pending:Array<(v:unknown)=>void>=[];
 Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{generatePrompt:()=>new Promise(resolve=>pending.push(resolve))},quota:{get:async()=>null},image:{}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 await screen.findByRole('button',{name:'重新生成部分提示词'});regenerateSelectedPages();
 await act(async()=>pending[0]({ok:true,prompt:'第一张完成'}));
 view.unmount();
 render(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toHaveValue('第一张完成');
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二张原文');
 await act(async()=>pending[1]({ok:true,prompt:'迟到的旧请求'}));
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二张原文');
});

it('卡片文案与绘图构思一并恢复',async()=>{
 const variant={id:'card-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['备份场景','回滚场景']};
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 fireEvent.click(screen.getByRole('radio',{name:/中文配图/}));
 fireEvent.change(await screen.findByLabelText('第 1 张卡片标题'),{target:{value:'保留我的标题'}});
 fireEvent.change(screen.getByLabelText('第 2 张画面构思'),{target:{value:'保留我的构思'}});
 view.unmount();
 render(<StudioPanel {...props}/>);
 expect(await screen.findByLabelText('第 1 张卡片标题')).toHaveValue('保留我的标题');
 expect(screen.getByLabelText('第 2 张画面构思')).toHaveValue('保留我的构思');
});

it('逐张编辑只显示选中页，切换时保留其他页的修改',async()=>{
 const variant={id:'focus-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张','第二张']};
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 expect(await screen.findByLabelText('第 1 张图片描述')).toBeVisible();
 expect(screen.getByLabelText('第 2 张图片描述')).not.toBeVisible();
 fireEvent.change(screen.getByLabelText('第 1 张图片描述'),{target:{value:'编辑过的首图'}});
 fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));
 expect(screen.getByLabelText('第 2 张图片描述')).toBeVisible();
 expect(screen.getByLabelText('第 1 张图片描述')).not.toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'编辑第 1 张'}));
 expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('编辑过的首图');
});

it('重新打开恢复已生成页，继续只生成缺失页',async()=>{
 const variant={id:'resume-v',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张','第二张']};
 const generate=vi.fn().mockResolvedValueOnce({ok:true,filePath:'/one.png',mimeType:'image/png'}).mockResolvedValueOnce({ok:false,error:'质量异常',qualityRejected:true}).mockResolvedValueOnce({ok:true,filePath:'/two.png',mimeType:'image/png'});
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{generate}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'生成 2 张图片'}));
 await screen.findByRole('button',{name:'继续生成剩余 1 张图片'});
 view.unmount(); render(<StudioPanel {...props}/>);
 expect(await screen.findByTestId('studio-result-image')).toHaveAttribute('src','file:///one.png');
 fireEvent.click(screen.getByRole('button',{name:'继续生成剩余 1 张图片'}));
 await screen.findByText('已完成 2/2 张，已加入素材库');
 expect(generate).toHaveBeenCalledTimes(3);
 expect(generate.mock.calls[2][0]).toMatchObject({prompt:'第二张'});
});
it('后台批次切页后继续，重开读取结果且不重复请求生成',async()=>{
 const variant={id:'queued-v',title:'后台检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张','第二张']};
 let jobs:any[]=[];let changed=()=>{};
 const start=vi.fn(async(request:any)=>{jobs=[{...request,id:'job',state:'running',updatedAt:1,pages:request.pages.map((p:any)=>({...p,state:'running'}))}];return {id:'job'};});
 const generate=vi.fn();const onUseMedia=vi.fn();
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{generate},mediaJobs:{start,list:async()=>jobs,onChanged:(fn:()=>void)=>{changed=fn;return()=>{};}}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn(),onUseMedia};
 const view=render(<StudioPanel {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'生成 2 张图片'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());view.unmount();
 jobs[0]={...jobs[0],state:'succeeded',updatedAt:2,pages:jobs[0].pages.map((p:any)=>({...p,state:'succeeded',result:{ok:true,assetId:`a${p.index}`,filePath:`/${p.index}.png`,mimeType:'image/png'}}))};
 render(<StudioPanel {...props}/>);
 expect((await screen.findAllByTestId('studio-result-image'))[0]).toHaveAttribute('src','file:///0.png');
 fireEvent.click(screen.getByRole('button',{name:/使用已完成的 2 张图准备发布/}));
 expect(onUseMedia).toHaveBeenCalledWith(['/0.png','/1.png'],'image');expect(start).toHaveBeenCalledOnce();expect(generate).not.toHaveBeenCalled();
 await act(async()=>changed());expect(start).toHaveBeenCalledOnce();
});
function queuedImageFixture() {
 const variant={id:'recover-v',title:'逐页恢复',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张原文','第二张原文']};
 const job={id:'batch',taskId:'t1',variantId:variant.id,kind:'image',state:'partial',createdAt:1,updatedAt:1,pages:[{index:0,input:{prompt:'第一张原文'},state:'succeeded',result:{ok:true,filePath:'/kept.png',mimeType:'image/png'}},{index:1,input:{prompt:'第二张原文'},state:'failed',result:{ok:false,error:'画面异常',qualityRejected:true}}]};
 const start=vi.fn(async(_request:any)=>({id:'new'})),resume=vi.fn(async()=>{}),generatePrompt=vi.fn(async(_input:any)=>({ok:true,prompt:'优化后的画面'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},plan:{generatePrompt},mediaJobs:{start,resume,list:async()=>[job],onChanged:()=>()=>{}}}});
 render(<StudioPanel kind="image" tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose="illustration" onClose={vi.fn()}/>);
 return {start,resume,generatePrompt};
}
it('继续生成主按钮只恢复原批次，不创建重复批次',async()=>{
 const {start,resume}=queuedImageFixture();
 fireEvent.click(await screen.findByRole('button',{name:'按本批原描述继续未完成项'}));
 await waitFor(()=>expect(resume).toHaveBeenCalledWith('batch'));expect(start).not.toHaveBeenCalled();
});
it('优化描述不会意外恢复生成队列或产生生图请求',async()=>{
 const {start,resume,generatePrompt}=queuedImageFixture();
 await screen.findByText(/本批有未完成项/);
 regenerateSelectedPages();
 await waitFor(()=>expect(generatePrompt).toHaveBeenCalledTimes(2));
 expect(start).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled();
});
it('只重做当前页提交当前编辑内容，其他页面不进新请求',async()=>{
 const {start,resume}=queuedImageFixture();await screen.findByText(/本批有未完成项/);
 fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));
 fireEvent.change(screen.getByLabelText('第 2 张图片描述'),{target:{value:'修改后的单张构图'}});
 fireEvent.click(screen.getByRole('button',{name:'按当前描述只重做第 2 张'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'batch',taskId:'t1',variantId:'recover-v',pages:[{index:1,input:{prompt:'修改后的单张构图'}}]});
 expect(start.mock.calls[0][0].pages).toHaveLength(1);expect(resume).not.toHaveBeenCalled();
});
it('恢复历史描述前备份当前编辑，切页后仍可撤销恢复',async()=>{
 const variant={id:'history-v',title:'版本',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['当前第一张','当前第二张']};
 const job={id:'old-history',taskId:'t1',variantId:variant.id,kind:'image',state:'succeeded',createdAt:1,updatedAt:1,pages:[0,1].map(index=>({index,input:{prompt:`历史画面${index}`},state:'succeeded',result:{ok:true,filePath:`/history${index}.png`,mimeType:'image/png'}}))};
 Object.defineProperty(window,'gravity',{configurable:true,value:{image:{},quota:{get:async()=>null},mediaJobs:{list:async()=>[job],onChanged:()=>()=>{}}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const view=render(<StudioPanel {...props}/>);
 const first=await screen.findByLabelText('第 1 张图片描述');fireEvent.change(first,{target:{value:'尚未生成的手工构图'}});
 fireEvent.click(await screen.findByText('制作历史 · 1 批'));fireEvent.click(await screen.findByRole('button',{name:'恢复这批画面描述'}));
 expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('历史画面0');
 view.unmount();render(<StudioPanel {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'撤销上次描述恢复'}));expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('尚未生成的手工构图');
});
it('试样提交整组快照及当前页，只有明确继续才恢复队列',async()=>{
 const variant={id:'sample-v',title:'试样',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['首图','第二页']};
 const start=vi.fn(async(_request:any)=>({id:'sample'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},mediaJobs:{start,list:async()=>[],onChanged:()=>()=>{}}}});
 render(<StudioPanel kind="image" tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose="illustration" onClose={vi.fn()}/>);
 await screen.findByLabelText('第 1 张图片描述');
 fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));
 fireEvent.click(screen.getByRole('button',{name:'先生成第 2 张试样'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0]).toMatchObject({sampleIndex:1,pages:[{index:0,input:{prompt:'首图'}},{index:1,input:{prompt:'第二页'}}]});
});
it('已完成试样返回后仅明确点击才继续，编辑不会覆盖原批次',async()=>{
 const variant={id:'waiting-sample',title:'试样待确认',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['原首图','原第二页']};
 const job={id:'sample-wait',taskId:'t1',variantId:variant.id,kind:'image',state:'paused',sampleIndex:0,createdAt:1,updatedAt:1,pages:[{index:0,input:{prompt:'原首图',modelId:'image-01'},state:'succeeded',result:{ok:true,filePath:'/sample.png'}},{index:1,input:{prompt:'原第二页'},state:'queued'}]};
 const resume=vi.fn(async()=>{}),start=vi.fn();
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},mediaJobs:{start,resume,list:async()=>[job],onChanged:()=>()=>{}}}});
 render(<StudioPanel kind="image" tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose="illustration" onClose={vi.fn()}/>);
 await screen.findByRole('button',{name:'试样满意，继续剩余 1 张'});
 expect(resume).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));
 fireEvent.change(screen.getByLabelText('第 2 张图片描述'),{target:{value:'后来修改'}});
 fireEvent.click(screen.getByRole('button',{name:'试样满意，继续剩余 1 张'}));
 await waitFor(()=>expect(resume).toHaveBeenCalledWith('sample-wait'));expect(start).not.toHaveBeenCalled();
});
it('质量失败操作只定位并打开模型，不自动收费重试',async()=>{
 const {start,resume}=queuedImageFixture();
 fireEvent.click(await screen.findByRole('button',{name:'调整失败页与质量'}));
 expect(screen.getByLabelText('第 2 张图片描述')).toBeVisible();
 expect(start).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled();
});
it('后台优化离页后结果保留；返回时不覆盖用户后来编辑的描述',async()=>{
 const variant={id:'bg-v',title:'后台优化',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一页原文','第二页原文']};
 let jobs:any[]=[];let changed=()=>{};const start=vi.fn(async(request:any)=>{jobs=[{...request,id:'bg',state:'running',createdAt:1,updatedAt:1,pages:request.pages.map((p:any)=>({...p,state:'running'}))}];return {id:'bg'};});
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},promptJobs:{start,list:async()=>jobs,onChanged:(fn:()=>void)=>{changed=fn;return()=>{};}}}});
 const props={kind:'image' as const,tasks:[task({channel:'douyin'})],sourceVariant:variant,imagePurpose:'illustration' as const,onClose:vi.fn()};
 const first=render(<StudioPanel {...props}/>);await screen.findByLabelText('第 1 张图片描述');regenerateSelectedPages();await waitFor(()=>expect(start).toHaveBeenCalledOnce());first.unmount();
 jobs[0]={...jobs[0],state:'succeeded',updatedAt:2,pages:jobs[0].pages.map((p:any)=>({...p,state:'succeeded',output:{ok:true,prompt:`优化${p.index}`}}))};
 const draftKey=Object.keys(localStorage).find(k=>k.startsWith('gravity:image-prompt-draft:')&&k.includes('bg-v'))!;
 const draft=JSON.parse(localStorage.getItem(draftKey)!);draft.imagePrompts[0].prompt='后来人工编辑';localStorage.setItem(draftKey,JSON.stringify(draft));
 render(<StudioPanel {...props}/>);await waitFor(()=>expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('后来人工编辑'));
 fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));await waitFor(()=>expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('优化1'));
 await act(async()=>changed());expect(start).toHaveBeenCalledOnce();
});
it('方向键翻页且复制构图保留目标标题，可撤销',async()=>{
 const variant={id:'keys',title:'快捷操作',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一页构图','第二页构图']};
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{}}});
 render(<StudioPanel kind="image" tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose="illustration" onClose={vi.fn()}/>);await screen.findByLabelText('第 1 张图片描述');
 fireEvent.click(screen.getByRole('button',{name:'复制本页构图到下一张'}));fireEvent.keyDown(screen.getByRole('navigation',{name:'选择配图页面'}),{key:'ArrowRight'});
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第一页构图');fireEvent.click(screen.getByRole('button',{name:'撤销构图复制'}));expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二页构图');
});
it('暂停在途图片后可编辑剩余描述，等待当前项保存后按新描述继续',async()=>{
 const variant={id:'pause-edit',title:'暂停编辑',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['首图','旧第二页']};
 const job:any={id:'paused-batch',taskId:'t1',variantId:variant.id,kind:'image',state:'running',createdAt:1,updatedAt:1,pages:[{index:0,input:{prompt:'首图'},state:'running'},{index:1,input:{prompt:'旧第二页',modelId:'image-01'},state:'queued'}]};
 let changed=()=>{};
 const start=vi.fn(async(_r:any)=>({id:'new'})),resume=vi.fn(),pause=vi.fn(async()=>{job.state='paused';job.updatedAt++;});
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},mediaJobs:{start,resume,pause,list:async()=>structuredClone([job]),onChanged:(fn:()=>void)=>{changed=fn;return()=>{};}}}});
 render(<StudioPanel kind="image" tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose="illustration" onClose={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'暂停后续生成'}));
 await waitFor(()=>expect(screen.getByLabelText('第 2 张图片描述')).toBeEnabled());
 fireEvent.change(screen.getByLabelText('第 2 张图片描述'),{target:{value:'修改后的第二页'}});
 expect(screen.queryByRole('button',{name:'暂停后续生成'})).not.toBeInTheDocument();
 expect(start).not.toHaveBeenCalled();
 job.pages[0].state='succeeded';job.pages[0].result={ok:true,filePath:'/kept.png'};job.updatedAt++;
 await act(async()=>changed());
 fireEvent.click(await screen.findByRole('button',{name:'按修改后的描述继续未完成项'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'paused-batch',pages:[{index:1,input:{prompt:'修改后的第二页',modelId:'image-01'}}]});
 expect(resume).not.toHaveBeenCalled();
});
it('整组提示词重新生成包含手动编辑页，不触发生图',async()=>{
 const {start,resume,generatePrompt}=queuedImageFixture();
 generatePrompt.mockResolvedValue({ok:true,prompt:'备份画面',prompts:[{title:'备份',prompt:'备份画面'},{title:'监控',prompt:'监控画面'}]} as any);
 await screen.findByLabelText('第 1 张图片描述');
 fireEvent.change(screen.getByLabelText('第 1 张图片描述'),{target:{value:'手动修改首图'}});
 fireEvent.click(screen.getByRole('button',{name:'重新生成整组提示词'}));
 await waitFor(()=>expect(generatePrompt).toHaveBeenCalledOnce());
 await waitFor(()=>expect(screen.getByLabelText('第 1 张图片描述')).toHaveValue('备份画面'));
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('监控画面');
 expect(generatePrompt.mock.calls[0][0]).toMatchObject({imageCount:2,imageContext:expect.stringContaining('重新规划整组')});
 expect(generatePrompt.mock.calls[0][0].imageConcept).toBeUndefined();
 expect(start).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled();
});
it('全部重做提交所有当前描述和新批次标记，不恢复旧请求',async()=>{
 const {start,resume}=queuedImageFixture();
 await screen.findByLabelText('第 1 张图片描述');
 fireEvent.change(screen.getByLabelText('第 1 张图片描述'),{target:{value:'首图新构图'}});
 fireEvent.click(screen.getByRole('button',{name:'按当前描述重做全部 2 张图片'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'batch',replaceAll:true,pages:[{index:0,input:{prompt:'首图新构图'}},{index:1,input:{prompt:'第二张原文'}}]});
 expect(resume).not.toHaveBeenCalled();
});
it('插画模式传给后台描述批次，切换写实不会自动改写或再次提交',async()=>{
 const start=vi.fn(async(_r:any)=>({id:'quality-job'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},promptJobs:{start,list:async()=>[],onChanged:()=>()=>{}}}});
 renderPanel([task({id:'quality-task'})]);
 fireEvent.change(screen.getByRole('combobox',{name:'生图模式'}),{target:{value:'quick'}});
 fireEvent.click(screen.getByRole('button',{name:/自动生成 prompt/}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0].pages[0].input.imageQuality).toBe('quick');
 fireEvent.change(screen.getByRole('combobox',{name:'生图模式'}),{target:{value:'standard'}});
 expect(start).toHaveBeenCalledOnce();
});

function regenerateSelectedPages(excluded: number[] = []) {
 fireEvent.click(screen.getByRole('button',{name:'重新生成部分提示词'}));
 const options=screen.getAllByRole('checkbox',{name:/重新生成第 .* 张提示词/});
 options.forEach((option,index)=>{if(!excluded.includes(index))fireEvent.click(option);});
 fireEvent.click(screen.getByRole('button',{name:/重新生成所选 \d+ 张/}));
}

it('部分重新生成支持多选、取消和空选择保护，仅提交所选页面',async()=>{
 const variant={id:'partial-select',title:'检查',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['第一张原文','第二张原文','第三张原文']};
 const start=vi.fn(async()=>({id:'selected'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{},promptJobs:{start,list:async()=>[],onChanged:()=>()=>{}}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 await screen.findByLabelText('第 3 张图片描述');
 fireEvent.change(screen.getByLabelText('第 3 张图片描述'),{target:{value:'第三张手动编辑'}});
 fireEvent.click(screen.getByRole('button',{name:'重新生成部分提示词'}));
 expect(screen.getByRole('button',{name:'重新生成所选 0 张'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'全选'}));
 expect(screen.getByRole('button',{name:'重新生成所选 3 张'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'清空选择'}));
 fireEvent.click(screen.getByRole('button',{name:'取消'}));
 expect(start).not.toHaveBeenCalled();
 regenerateSelectedPages([1]);
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 const request=(start.mock.calls as any)[0][0];
 expect(request.mode).toBe('pages');expect(request.pages.map((page:any)=>page.index)).toEqual([0,2]);
 expect(request.pages[1].input.imageConcept).toContain('第三张手动编辑');
 expect(screen.getByLabelText('第 2 张图片描述')).toHaveValue('第二张原文');
});
it('图片部分重做允许选择页码并只校验和提交所选图片',async()=>{
 const {start,resume}=queuedImageFixture();
 await screen.findByLabelText('第 1 张图片描述');
 fireEvent.change(screen.getByLabelText('第 1 张图片描述'),{target:{value:''}});
 fireEvent.change(screen.getByLabelText('第 2 张图片描述'),{target:{value:'第二张新的画面'}});
 fireEvent.click(screen.getByRole('button',{name:'重新生成部分图片'}));
 expect(screen.getByRole('button',{name:'重新生成所选 0 张图片'})).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox',{name:'重新生成第 2 张图片'}));
 fireEvent.click(screen.getByRole('button',{name:'重新生成所选 1 张图片'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'batch',pages:[{index:1,input:{prompt:'第二张新的画面'}}]});
 expect(start.mock.calls[0][0].pages).toHaveLength(1);expect(start.mock.calls[0][0].replaceAll).toBeUndefined();
 expect(resume).not.toHaveBeenCalled();
});
it('图片多选支持全选清空和取消，不提前发出绘图请求',async()=>{
 const {start,resume}=queuedImageFixture();
 fireEvent.click(await screen.findByRole('button',{name:'重新生成部分图片'}));
 fireEvent.click(screen.getByRole('button',{name:'全选图片'}));
 expect(screen.getByRole('button',{name:'重新生成所选 2 张图片'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'清空图片选择'}));
 expect(screen.getByRole('button',{name:'重新生成所选 0 张图片'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'取消图片重做'}));
 expect(start).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'重新生成部分图片'}));
 fireEvent.click(screen.getByRole('button',{name:'全选图片'}));
 fireEvent.click(screen.getByRole('button',{name:'重新生成所选 2 张图片'}));
 await waitFor(()=>expect(start).toHaveBeenCalledOnce());
 expect(start.mock.calls[0][0].pages.map((page:any)=>page.index)).toEqual([0,1]);
});
it('图片选择区独立于按钮栏，六页选择完整展开',async()=>{
 const variant={id:'layout-v',title:'软件上线前，先检查这5件事',body:'正文',hashtags:[],mediaKind:'images' as const,mediaPlan:['总览','备份','环境变量','关键路径','回滚','监控']};
 const job={id:'layout-batch',taskId:'t1',variantId:variant.id,kind:'image',state:'succeeded',createdAt:1,updatedAt:1,pages:variant.mediaPlan.map((prompt,index)=>({index,input:{prompt},state:'succeeded',result:{ok:true,filePath:`/${index}.png`,mimeType:'image/png'}}))};
 Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>({enforced:true,remaining:71,source:'server'})},image:{},mediaJobs:{start:vi.fn(),resume:vi.fn(),list:async()=>[job],onChanged:()=>()=>{}}}});
 render(<StudioPanel kind='image' tasks={[task({channel:'douyin'})]} sourceVariant={variant} imagePurpose='illustration' onClose={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'重新生成部分图片'}));
 const picker=screen.getByRole('group',{name:'选择要重新生成的图片'});
 expect(picker.closest('footer')).toBeNull();expect(picker.closest('.gravity-card-content')).not.toBeNull();
 expect(within(picker).getAllByRole('checkbox')).toHaveLength(6);
 fireEvent.click(within(picker).getByRole('checkbox',{name:'重新生成第 2 张图片'}));
});
it('任务次数用满时不入队，操作区显示原因并保留图片选择',async()=>{
 const {start,resume}=queuedImageFixture();
 await screen.findByLabelText('第 1 张图片描述');
 Object.assign(window.gravity,{generationBudget:{get:vi.fn(async()=>({limits:{image:30,repair:9,video:3},used:{image:30,repair:0,video:0}}))}});
 fireEvent.click(await screen.findByRole('button',{name:'重新生成部分图片'}));
 fireEvent.click(screen.getByRole('checkbox',{name:'重新生成第 2 张图片'}));
 fireEvent.click(screen.getByRole('button',{name:'重新生成所选 1 张图片'}));
 await waitFor(()=>expect(document.querySelector('.generation-submit-error')).toHaveTextContent('30/30 次'));
 expect(screen.getByRole('checkbox',{name:'重新生成第 2 张图片'})).toBeChecked();
 expect(start).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled();
});
it('入队失败保留选择，入队成功才关闭选择区',async()=>{
 const {start}=queuedImageFixture();
 start.mockRejectedValueOnce(new Error('方案不属于当前任务'));
 fireEvent.click(await screen.findByRole('button',{name:'重新生成部分图片'}));
 fireEvent.click(screen.getByRole('checkbox',{name:'重新生成第 2 张图片'}));
 fireEvent.click(screen.getByRole('button',{name:'重新生成所选 1 张图片'}));
 await waitFor(()=>expect(document.querySelector('.generation-submit-error')).toHaveTextContent('方案不属于当前任务'));
 expect(screen.getByRole('checkbox',{name:'重新生成第 2 张图片'})).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'重新生成所选 1 张图片'}));
 await waitFor(()=>expect(screen.queryByRole('checkbox',{name:'重新生成第 2 张图片'})).toBeNull());
});

it('任务配图可选封面或插图，封面带入当前方案构思且重新打开保留用途', async () => {
  Object.defineProperty(window, 'gravity', { configurable: true, value: { plan: {}, quota: { get: async () => null }, image: {} } });
  const sourceVariant = { id: 'cover-v', title: '我的方案', body: '正文要点', coverIdea: '手机与结果卡片形成清晰对比', hashtags: [] };
  const props = { kind: 'image' as const, tasks: [task({})], sourceVariant, sourceVariantId: sourceVariant.id, memoryKey: 'task-note:cover-test', onClose: vi.fn() };
  const view = render(<StudioPanel {...props} />);
  expect(screen.getByRole('button', { name: '生成图片' })).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: /封面.*突出主题/ }));
  await waitFor(() => expect(screen.getByLabelText('Prompt')).toHaveValue(sourceVariant.coverIdea));
  view.unmount();
  render(<StudioPanel {...props} />);
  expect(screen.getByRole('radio', { name: /封面.*突出主题/ })).toBeChecked();
  await waitFor(() => expect(screen.getByLabelText('Prompt')).toHaveValue(sourceVariant.coverIdea));
  fireEvent.click(screen.getByRole('radio', { name: /插图.*配合正文/ }));
  expect(screen.getByRole('radio', { name: /插图.*配合正文/ })).toBeChecked();
});
