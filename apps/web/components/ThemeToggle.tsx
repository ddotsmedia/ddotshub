"use client";
import { useEffect, useState } from "react";

export const THEME_SCRIPT = `try{var t=localStorage.getItem("ddh.theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const flip = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("ddh.theme", next ? "dark" : "light");
    setDark(next);
  };
  return (
    <button type="button" onClick={flip} aria-pressed={dark ?? undefined} className="rounded-ddh border border-line px-3 py-1.5 text-sm hover:bg-surface-2" data-testid="theme-toggle">
      {dark ? "Light theme" : "Dark theme"}
    </button>
  );
}
