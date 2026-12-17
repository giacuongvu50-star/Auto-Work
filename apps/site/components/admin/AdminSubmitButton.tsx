"use client";

import { useRef, useState, type ButtonHTMLAttributes } from "react";
import { useFormStatus } from "react-dom";
import { LoaderCircle } from "lucide-react";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  pendingLabel?: string;
  confirmMessage?: string;
  confirmLabel?: string;
};

export default function AdminSubmitButton({ children, className, disabled, pendingLabel = "提交中…", confirmMessage, confirmLabel = "确认执行", ...props }: Props) {
  const { pending } = useFormStatus();
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const submit = <button {...props} type="submit" className={className} disabled={pending || disabled} aria-busy={pending} autoFocus={confirming || props.autoFocus}>
    {pending ? <><LoaderCircle className="console-spinner" size={16} aria-hidden="true" />{pendingLabel}</> : confirming ? confirmLabel : children}
  </button>;
  if (!confirmMessage) return submit;
  return <div className="console-confirm-action">
    <button ref={trigger} type="button" className={className} disabled={disabled || pending} hidden={confirming} onClick={() => setConfirming(true)}>{children}</button>
    {confirming && <div className="console-action-confirmation"><p>{confirmMessage}</p><div>{submit}<button type="button" className="gravity-admin-mini-button" disabled={pending} onClick={() => { setConfirming(false); requestAnimationFrame(() => trigger.current?.focus()); }}>取消</button></div></div>}
  </div>;
}
