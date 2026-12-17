"use client";

import { useState } from "react";
import { X } from "lucide-react";

/** 右上角「已有账号」:点击弹窗,提示在客户端内登录 */
export default function AccountEntry() {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(false);

  // 关闭时一并重置提示,否则下次打开会带着上次的警告(issue #12)
  function close(): void {
    setOpen(false);
    setHint(false);
  }

  return (
    <>
      <button className="gravity-text-button" onClick={() => setOpen(true)}>
        已有账号
      </button>
      {open && (
        <div className="gravity-modal-backdrop" onClick={close}>
          <div className="gravity-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="gravity-modal-close"
              onClick={close}
              aria-label="关闭"
            >
              <X size={16} />
            </button>
            <h3>已有账号?</h3>
            <p>
              请在引力场客户端中登录。
              <br />
              如尚未安装,请先下载客户端。
            </p>
            <div className="gravity-modal-actions">
              <button className="gravity-primary-button" onClick={() => setHint(true)}>
                打开引力场客户端
              </button>
              {hint && (
                <p style={{ margin: 0, color: "#6d28d9", fontSize: 11 }}>
                  唤起协议 gravity:// 尚未注册,随 M2 打包版本开放。
                </p>
              )}
              <a className="gravity-secondary-button" href="/download">
                下载客户端
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
