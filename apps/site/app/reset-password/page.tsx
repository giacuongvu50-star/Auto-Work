import type { Metadata } from "next";
import RecoveryForm from "./RecoveryForm";
export const metadata: Metadata = {title:"重置密码 · Gravity",robots:{index:false,follow:false},referrer:"no-referrer"};
export default function ResetPasswordPage(){return <RecoveryForm/>;}
