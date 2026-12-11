import { Button } from "@spacedrive/primitives";
import { X } from "lucide-react";
import { useCallback, useRef, useState, type RefObject } from "react";
import { translator, type Language } from "./locale";

type Message = { id: number; text: string; at: number };

export function useTaskMessages() {
  const dialog = useRef<HTMLDialogElement>(null);
  const nextId = useRef(0);
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<Message[]>([]);

  const show = useCallback((text: string) => {
    setMessage(text);
    if (!text.trim()) return;
    const entry = { id: ++nextId.current, text, at: Date.now() };
    setHistory(previous => [...previous.slice(-99), entry]);
  }, []);

  return { dialog, history, message, show, clear: () => setHistory([]) };
}

export function TaskMessagesDialog({ dialog, messages, language, onClear }:
  { dialog: RefObject<HTMLDialogElement | null>; messages: Message[]; language: Language; onClear: () => void }) {
  const t = translator(language);
  const format = new Intl.DateTimeFormat(language === "zh" ? "zh-Hant" : language, {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return <dialog className="discover-dialog task-messages" ref={dialog} aria-labelledby="task-messages-heading">
    <header>
      <h2 id="task-messages-heading">{t("任务消息")}</h2>
      <Button autoFocus aria-label={t("关闭")} onClick={() => dialog.current?.close()}><X size={17} /></Button>
    </header>
    {messages.length ? <ul aria-label={t("本次运行的任务消息")}>
      {messages.slice().reverse().map(entry => <li key={entry.id}>
        <time dateTime={new Date(entry.at).toISOString()}>{format.format(entry.at)}</time>
        <span>{entry.text}</span>
      </li>)}
    </ul> : <p>{t("本次运行暂无任务消息。")}</p>}
    <footer className="actions">
      <Button disabled={!messages.length} onClick={onClear}>{t("清空消息")}</Button>
    </footer>
  </dialog>;
}
