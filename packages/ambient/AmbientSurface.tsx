"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { mountAmbient } from "./effects";
import "./ambient.css";

export default function AmbientSurface({ children, className = "" }: { children: ReactNode; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current ? mountAmbient(root.current) : undefined, []);
  return <div ref={root} className={`gravity-ambient ${className}`}>{children}</div>;
}
export function Orbit() {
  return <div className="ambient" aria-hidden="true"><canvas data-orbit="" /></div>;
}
