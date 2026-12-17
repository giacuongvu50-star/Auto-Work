import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
const KEY = "gravity:appearance";
export function initializeTheme() {
  try { document.documentElement.dataset.theme = localStorage.getItem(KEY) === "dark" ? "dark" : "light"; } catch { document.documentElement.dataset.theme = "light"; }
}
export default function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  useEffect(() => { const update = () => setDark(document.documentElement.dataset.theme === "dark"); window.addEventListener("gravity-theme", update); return () => window.removeEventListener("gravity-theme", update); }, []);
  return <button type="button" className="gravity-theme-toggle" aria-label={dark ? "切换亮色主题" : "切换暗色主题"} onClick={() => { const value = dark ? "light" : "dark"; document.documentElement.dataset.theme = value; try { localStorage.setItem(KEY, value); } catch {} setDark(!dark); window.dispatchEvent(new Event("gravity-theme")); }}>{dark ? <Moon size={16} /> : <Sun size={16} />}<span>{dark ? "暗色" : "亮色"}</span></button>;
}
