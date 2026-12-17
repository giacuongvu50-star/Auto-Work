// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
vi.mock("@/components/auth/AuthShell",()=>({default:({children}:{children:React.ReactNode})=><div>{children}</div>}));
import ForgotPassword from "./ForgotPassword";
afterEach(cleanup);
it("real request must succeed before showing acknowledgement",async()=>{
 const send=vi.fn().mockRejectedValueOnce(new Error("邮件服务暂不可用")).mockResolvedValueOnce(undefined);
 Object.assign(window,{gravity:{auth:{requestPasswordReset:send}}});const onSent=vi.fn();
 render(<ForgotPassword onBack={vi.fn()} onSent={onSent}/>);
 fireEvent.change(screen.getByRole("textbox"),{target:{value:"user@example.com"}});
 fireEvent.click(screen.getByRole("button",{name:"发送重置邮件"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("邮件服务暂不可用");expect(onSent).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"发送重置邮件"}));
 await waitFor(()=>expect(onSent).toHaveBeenCalledWith("user@example.com"));
});
