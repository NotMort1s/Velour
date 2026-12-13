import { Button } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { translator, type Language } from "./locale";

export type Completion = { ids: string[]; style: string; kind?: "tasks" | "tracking"; count?: number };
type DesktopCompletion = Completion & { language: Language; theme: string };

export function CompletionToast({ completion, language, onOpen, onDismiss, desktop = false }:
  { completion: Completion; language: Language; onOpen: () => void; onDismiss: () => void; desktop?: boolean }) {
  const t = translator(language);
  const toast = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!desktop || !toast.current) return;
    const { width, height } = toast.current.getBoundingClientRect();
    void invoke("present_completion", { width: Math.ceil(width), height: Math.ceil(height) }).catch(() => {});
  }, [completion, desktop]);
  const isTracking = completion.kind === "tracking";
  return <section ref={toast} className="completion-toast" data-style={completion.style}>
    {completion.ids.length === 0 && !isTracking ? <strong>{t("预览完成通知")}</strong>
      : completion.style !== "strip" && <strong>Velour</strong>}
    <span role="status">{isTracking
      ? t("追踪发现 {n} 部新作品。", { n: completion.count || completion.ids.length })
      : t("已完成 {n} 项下载。", { n: completion.ids.length || 3 })}</span>
    {(isTracking || completion.style === "tasks") && <Button disabled={!isTracking && !completion.ids.length} onClick={onOpen}>
      {t(isTracking ? "查看追踪" : "查看完成的任务")}</Button>}
    <Button className="completion-dismiss" aria-label={t("关闭提示")} onClick={onDismiss}><X size={16} /></Button>
  </section>;
}

export function DesktopCompletionToast() {
  const [content, setContent] = useState<DesktopCompletion>();
  useEffect(() => {
    let active = true;
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      const value = await invoke<DesktopCompletion | null>("completion_content").catch(() => null);
      if (active && current === revision) setContent(value ?? undefined);
    }
    const subscription = listen("uav-completion-changed", () => void refresh());
    void subscription.then(refresh).catch(() => {});
    return () => {
      active = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);
  useLayoutEffect(() => {
    if (!content) return;
    document.documentElement.lang = content.language === "zh" ? "zh-Hant" : content.language;
    document.documentElement.dataset.theme = content.theme;
    document.documentElement.classList.toggle("dark", content.theme !== "light");
  }, [content]);
  function act(openTasks: boolean) {
    void invoke("act_on_completion", { openTasks })
      .catch(() => {})
      .finally(() => setContent(undefined));
  }
  return content && <div className="desktop-completion">
    <CompletionToast completion={content} language={content.language} desktop
      onOpen={() => act(true)} onDismiss={() => act(false)} />
  </div>;
}
