import { useState } from "react";
import { Moon, Sun } from "lucide-react";

export function ThemeSwitch() {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "dark");
  const label = dark ? "切换到亮色模式" : "切换到深色模式";
  return (
    <button type="button" className="btn icon" aria-label={label} title={label} onClick={() => {
      const theme = dark ? "light" : "dark";
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#f9f9fa" : "#0a0a0a");
      localStorage.setItem("ph.theme", theme);
      setDark(!dark);
    }}>
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
