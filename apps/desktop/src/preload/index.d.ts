import type { GravityApi } from "./index";

declare global {
  interface Window {
    gravity: GravityApi;
  }
}

export {};
