import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Copy, Download, Minus, Moon, PanelLeftClose, PanelLeftOpen, Square, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { translator, type Language } from "../locale";

export function Titlebar({ language, pageLabel, collapsed, onToggleCollapse, effectiveTheme, onToggleTheme }: {
  language: Language;
  pageLabel: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  effectiveTheme: "dark" | "light";
  onToggleTheme: () => void;
}) {
  const t = translator(language);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    void invoke<boolean>("window_is_maximized")
      .then((value) => { if (!disposed) setMaximized(Boolean(value)); })
      .catch(() => {});
    let unlisten: (() => void) | undefined;
    void listen<boolean>("velour-window-maximized", (event) => {
      if (!disposed) setMaximized(Boolean(event.payload));
    }).then((fn) => {
      if (disposed) fn(); else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const toggleMaximize = () => {
    void invoke<boolean>("window_toggle_maximize")
      .then((value) => setMaximized(Boolean(value)))
      .catch(() => {});
  };

  return (
    <header className="titlebar" role="banner">
      <div className="titlebar-brand">
        <span className="titlebar-icon" aria-hidden="true">
          <Download size={13} strokeWidth={2.4} />
        </span>
        <span>Velour</span>
        <button
          type="button"
          className="titlebar-collapse"
          aria-label={t(collapsed ? "展开侧边栏" : "折叠侧边栏")}
          title={t(collapsed ? "展开侧边栏" : "折叠侧边栏")}
          aria-pressed={collapsed}
          onClick={onToggleCollapse}
        >
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
        <span className="titlebar-sep" aria-hidden="true" />
        <span className="titlebar-page">{pageLabel}</span>
      </div>

      <div
        className="titlebar-drag"
        onMouseDown={(event) => {
          if (event.button === 0 && event.detail === 1) {
            void invoke("window_start_drag").catch(() => {});
          }
        }}
        onDoubleClick={toggleMaximize}
      />

      <div className="titlebar-actions">
        <button
          type="button"
          className="titlebar-theme-btn"
          aria-label={t(effectiveTheme === "dark" ? "切换到浅色主题" : "切换到深色主题")}
          title={t(effectiveTheme === "dark" ? "切换到浅色主题" : "切换到深色主题")}
          onClick={onToggleTheme}
        >
          {effectiveTheme === "dark" ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
        </button>
        <span className="titlebar-sep" aria-hidden="true" />
      </div>

      <div className="titlebar-controls">
        <button
          type="button"
          className="titlebar-btn"
          aria-label={t("最小化")}
          title={t("最小化")}
          onClick={() => void invoke("window_minimize").catch(() => {})}
        >
          <Minus size={13} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          className="titlebar-btn"
          aria-label={t(maximized ? "还原窗口" : "最大化")}
          title={t(maximized ? "还原窗口" : "最大化")}
          onClick={toggleMaximize}
        >
          {maximized ? <Copy size={11} strokeWidth={1.6} /> : <Square size={11} strokeWidth={1.6} />}
        </button>
        <button
          type="button"
          className="titlebar-btn titlebar-close"
          aria-label={t("关闭窗口")}
          title={t("关闭窗口")}
          onClick={() => void invoke("window_close").catch(() => {})}
        >
          <X size={14} strokeWidth={1.6} />
        </button>
      </div>
    </header>
  );
}
