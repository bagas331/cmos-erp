"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

const emptySubscribe = () => () => {};

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!mounted) {
    return (
      <div className="segmented-control" aria-label="Pilihan tema">
        <span className="segmented-btn active">
          <Sun className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Terang</span>
        </span>
        <span className="segmented-btn">
          <Moon className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Gelap</span>
        </span>
      </div>
    );
  }

  const isDark = resolvedTheme === "dark";

  return (
    <div className="segmented-control" role="group" aria-label="Pilihan tema">
      <button
        type="button"
        onClick={() => setTheme("light")}
        className={`segmented-btn ${!isDark ? "active" : ""}`}
        title="Mode Terang"
      >
        <Sun className="w-3.5 h-3.5" />
        <span className="hidden md:inline">Terang</span>
      </button>
      <button
        type="button"
        onClick={() => setTheme("dark")}
        className={`segmented-btn ${isDark ? "active" : ""}`}
        title="Mode Gelap"
      >
        <Moon className="w-3.5 h-3.5" />
        <span className="hidden md:inline">Gelap</span>
      </button>
    </div>
  );
}

