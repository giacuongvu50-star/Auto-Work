const status = document.querySelector<HTMLElement>("#status")!;
const task = document.querySelector<HTMLElement>("#task")!;
const code = document.querySelector<HTMLInputElement>("#code")!;
let remembered: boolean | undefined;
async function send(message: unknown) {
  try {
    const result = await chrome.runtime.sendMessage(message) as { error?: string; remembered?: boolean; connectionMessage?: string; taskMessage?: string };
    status.textContent = result.error ?? result.connectionMessage ?? "无法获取状态";
    task.textContent = result.taskMessage ?? "";
    if (typeof result.remembered === "boolean" && result.remembered !== remembered) {
      remembered = result.remembered;
      document.querySelector<HTMLDetailsElement>("#pairing")!.open = !remembered;
      document.querySelector<HTMLButtonElement>("#forget")!.hidden = !remembered;
      document.querySelector<HTMLButtonElement>("#reconnect")!.hidden = !remembered;
    }
  } catch { status.textContent = "扩展后台不可用，请重新加载插件"; }
}
document.querySelector("#connect")!.addEventListener("click", () => { void send({ type: "CONNECT", pairCode: code.value.trim() }); code.value = ""; });
document.querySelector("#retry")!.addEventListener("click", () => { void send({ type: "RETRY" }); });
document.querySelector("#forget")!.addEventListener("click", () => { void send({ type: "FORGET" }); });
document.querySelector("#reconnect")!.addEventListener("click", () => { void send({ type: "RECONNECT" }); });
void send({ type: "STATUS" });
setInterval(() => { void send({ type: "STATUS" }); }, 1500);
export {};
