'use client';
import { useEffect, useState } from 'react';
export default function AppearanceToggle() {
  const [dark,setDark]=useState(false);
  useEffect(()=>{try {const value=localStorage.getItem('gravity:appearance')==='dark';setDark(value);document.documentElement.dataset.theme=value?'dark':'light';} catch {}},[]);
  return <button className="gravity-appearance-toggle" type="button" aria-label={dark?'切换亮色主题':'切换暗色主题'} onClick={()=>{const next=!dark;setDark(next);document.documentElement.dataset.theme=next?'dark':'light';try {localStorage.setItem('gravity:appearance',next?'dark':'light');}catch{}}}>{dark?'☾ 暗色':'☀ 亮色'}</button>;
}
