/**
 * Window 类型扩展(contextBridge.exposeInMainWorld("gravity", api))。
 *
 * 原计划用 preload/index.d.ts 的 `GravityApi = typeof api` 推类型,但
 * contextBridge 边界把 api 退化成 `{ [key: string]: unknown }`,Workbench /
 * Signup / Login 等 renderer 代码用 `window.gravity.xxx` 报 TS2339。
 *
 * 临时用 `any` 覆盖 typecheck 边界,类型安全由主进程 zod schema 兜底
 * (renderer 端 IPC 已经在 preload 层 zod parse 后才 forward)。
 *
 * CSS module declaration:side-effect import `./preauth.css` 等报 TS2882;
 * Vite 处理 CSS 但 TS 不解析,加 ambient declaration。
 */

export {};

declare global {
  interface Window {
    gravity: any;
  }
}

declare module "*.css";
