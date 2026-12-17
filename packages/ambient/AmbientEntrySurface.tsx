"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { mountAmbient } from "./effects";
import "./ambient-entry.css";

/** Desktop / admin auth entry surface — imports only auth/entry ambient rules, excluding marketing site CSS. */
export default function AmbientEntrySurface({ children, className = "" }: { children: ReactNode; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current ? mountAmbient(root.current) : undefined, []);
  return <div ref={root} className={`gravity-ambient ${className}`}>{children}</div>;
}

export function Orbit() {
  return <div className="ambient" aria-hidden="true"><canvas data-orbit="" /></div>;
}
