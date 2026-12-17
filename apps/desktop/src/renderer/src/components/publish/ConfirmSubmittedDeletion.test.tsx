// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ConfirmSubmittedDeletion from "./ConfirmSubmittedDeletion";
import type { PublishJob } from "@gravity/core";
afterEach(cleanup);
const job={id:"j",channel:"xiaohongshu",payload:{extension:{executionId:"e",phase:"unknown",submittedAt:1}}} as PublishJob;
it("未勾选不能确认；确认稍后重发只记录用户选择，不立即投稿",async()=>{
 const confirmSubmittedDeleted=vi.fn(async()=>({...job,payload:{extension:{phase:"needs_action",deletionConfirmedAt:2}}}));
 Object.defineProperty(window,"gravity",{configurable:true,value:{publish:{confirmSubmittedDeleted}}});
 const onConfirmed=vi.fn();render(<ConfirmSubmittedDeletion job={job} onConfirmed={onConfirmed}/>);
 expect(screen.getByRole("button",{name:"删除，稍后重发"})).toBeDisabled();
 fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"删除，稍后重发"}));
 await waitFor(()=>expect(confirmSubmittedDeleted).toHaveBeenCalledWith("j","e",false));
 expect(onConfirmed).toHaveBeenCalledOnce();
});
it("可选择不再发布，错误时保留确认入口",async()=>{
 const confirmSubmittedDeleted=vi.fn().mockRejectedValue(new Error("状态已变化"));
 Object.defineProperty(window,"gravity",{configurable:true,value:{publish:{confirmSubmittedDeleted}}});
 render(<ConfirmSubmittedDeletion job={job} onConfirmed={vi.fn()}/>);
 fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"删除，不再发布"}));
 await screen.findByRole("alert");expect(confirmSubmittedDeleted).toHaveBeenCalledWith("j","e",true);
 expect(screen.getByRole("button",{name:"删除，不再发布"})).toBeEnabled();
});
it("已有作品记录或尚未提交时不提供这条确认分支",()=>{
 const view=render(<ConfirmSubmittedDeletion job={{...job,publishRecordId:"r"}} onConfirmed={vi.fn()}/>);
 expect(screen.queryByRole("checkbox")).toBeNull();
 view.rerender(<ConfirmSubmittedDeletion job={{...job,payload:{...job.payload,extension:{...job.payload.extension!,submittedAt:undefined}}}} onConfirmed={vi.fn()}/>);
 expect(screen.queryByRole("checkbox")).toBeNull();
});
