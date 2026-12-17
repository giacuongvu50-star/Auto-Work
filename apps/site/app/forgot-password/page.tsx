import type { Metadata } from "next";
import RecoveryForm from "../reset-password/RecoveryForm";
export const metadata: Metadata = {title:"找回密码 · Gravity",robots:{index:false,follow:false},referrer:"no-referrer"};
export default function ForgotPasswordPage(){return <RecoveryForm requestOnly/>;}
