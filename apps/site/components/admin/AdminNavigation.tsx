"use client";
import {useEffect,useRef} from "react";
import Link from "next/link";
import { Home, Users, CreditCard, Layers, Download, TriangleAlert, Clapperboard } from "lucide-react";

const items = [
  { key: "dashboard", title: "概览", icon: Home },
  { key: "production", title: "制作中心", icon: Clapperboard },
  { key: "users", title: "用户", icon: Users },
  { key: "billing", title: "收入", icon: CreditCard },
  { key: "plans", title: "档位权益", icon: Layers },
  { key: "releases", title: "版本下发", icon: Download },
  { key: "alerts", title: "异常告警", icon: TriangleAlert },
];

export default function AdminNavigation({ section }: { section: string }) {
  const nav=useRef<HTMLElement>(null);
  useEffect(()=>{const element=nav.current,active=element?.querySelector<HTMLElement>('[aria-current="page"]');if(element&&active&&element.scrollWidth>element.clientWidth)element.scrollLeft=active.offsetLeft-element.offsetLeft-(element.clientWidth-active.clientWidth)/2;},[section]);
  return <nav ref={nav} className="console-glass-navigation" aria-label="管理员功能">{items.map(({ key, title, icon: Icon }) => (
    <Link key={key} href={`/admin/${key}`} className="console-glass-link" aria-current={section === key ? "page" : undefined}>
      <Icon size={18} aria-hidden="true" />{title}
    </Link>
  ))}</nav>;
}
