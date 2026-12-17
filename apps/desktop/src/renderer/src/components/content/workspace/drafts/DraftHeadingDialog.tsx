import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function DraftHeadingDialog({ initialValue, onInsert, onClose }: {
  initialValue: string; onInsert: (heading: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [heading, setHeading] = useState(initialValue);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} aria-label="插入小标题" className="m-auto w-[min(440px,calc(100vw-32px))] rounded-xl border border-border bg-background p-5 text-foreground shadow-xl backdrop:bg-black/50"
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (heading.trim()) onInsert(heading); }}>
      <div><h2 className="text-lg font-semibold">插入小标题</h2><p className="mt-1 text-sm text-muted-foreground">填写标题内容，将插入到正文光标位置。</p></div>
      <label className="block space-y-2"><span className="text-sm font-medium">小标题内容</span><Input autoFocus value={heading} maxLength={120} placeholder="例如：上线前需要检查什么" onChange={event => setHeading(event.target.value)} /></label>
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>取消</Button><Button type="submit" disabled={!heading.trim()}>插入标题</Button></div>
    </form>
  </dialog>;
}
