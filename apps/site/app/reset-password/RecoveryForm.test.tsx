// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import RecoveryForm from "./RecoveryForm";
afterEach(()=>{cleanup();vi.unstubAllGlobals();window.history.replaceState(null,"","/");});
it("reset token leaves URL and only submits on confirmation",async()=>{
 const token=`gr_${"a".repeat(43)}`;window.history.replaceState(null,"",`/reset-password#token=${token}`);
 const fetcher=vi.fn(async(_input:RequestInfo|URL,_init?:RequestInit)=>new Response(JSON.stringify({ok:true})));vi.stubGlobal("fetch",fetcher);
 render(<RecoveryForm/>);
 await waitFor(()=>expect(window.location.hash).toBe(""));
 expect(fetcher).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText("新密码"),{target:{value:"newpass123"}});
 fireEvent.change(screen.getByLabelText("确认新密码"),{target:{value:"different123"}});
 fireEvent.click(screen.getByRole("button",{name:"确认重置密码"}));
 expect(await screen.findByText("两次输入的密码不一致")).toBeVisible();
 expect(fetcher).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText("确认新密码"),{target:{value:"newpass123"}});
 fireEvent.click(screen.getByRole("button",{name:"确认重置密码"}));
 expect(await screen.findByRole("heading",{name:"密码已重置"})).toBeVisible();
 expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({token,password:"newpass123"});
});
it("missing link shows recovery action rather than accepting a new password",async()=>{
 render(<RecoveryForm/>);
 expect(await screen.findByText("链接不完整，请重新申请重置邮件。")).toBeVisible();
 expect(screen.queryByLabelText("新密码")).not.toBeInTheDocument();
 expect(screen.getByRole("link",{name:"重新申请重置邮件"})).toHaveAttribute("href","/forgot-password");
});
it("request page uses uniform acknowledgement and resend cooldown",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({ok:true}),{status:202})));
 render(<RecoveryForm requestOnly/>);
 fireEvent.change(screen.getByLabelText("注册邮箱"),{target:{value:"user@example.com"}});
 fireEvent.click(screen.getByRole("button",{name:"发送重置邮件"}));
 expect(await screen.findByRole("status")).toHaveTextContent("若该邮箱已注册");
 expect(screen.getByRole("button",{name:/秒后可重新申请/})).toBeDisabled();
});
it("expired-link response stays actionable without pretending success",async()=>{
 window.history.replaceState(null,"","/reset-password#token=expired");
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({error:"重置链接无效或已过期，请重新申请"}),{status:400})));
 render(<RecoveryForm/>);
 fireEvent.change(screen.getByLabelText("新密码"),{target:{value:"newpass123"}});
 fireEvent.change(screen.getByLabelText("确认新密码"),{target:{value:"newpass123"}});
 fireEvent.click(screen.getByRole("button",{name:"确认重置密码"}));
 expect(await screen.findByText("重置链接无效或已过期，请重新申请")).toBeVisible();
 expect(screen.queryByRole("heading",{name:"密码已重置"})).not.toBeInTheDocument();
});
