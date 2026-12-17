"use client";

import { useEffect } from "react";

/** Pause decorative SVG timelines when hidden, offscreen or reduced motion is requested. */
export default function AdminMotion() {
  useEffect(() => {
    const scenes = Array.from(document.querySelectorAll<SVGSVGElement>(".gravity-final-admin svg[data-admin-motion]"));
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const visible = new Set<Element>();
    const sync = () => scenes.forEach(scene => {
      const active = visible.has(scene) && !document.hidden && !preference.matches;
      scene.dataset.active = String(active);
      if (active) scene.unpauseAnimations?.(); else scene.pauseAnimations?.();
    });
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); });
      sync();
    });
    scenes.forEach(scene => observer.observe(scene));
    preference.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      scenes.forEach(scene => scene.pauseAnimations?.());
    };
  }, []);
  return null;
}
