import { Button } from "@spacedrive/primitives";
import { X } from "lucide-react";
import type { RefObject } from "react";
import { translator, type Language } from "./locale";

const shortcuts = [
  [["Ctrl", "L"], "打开添加链接"],
  [["Ctrl", "F"], "定位到当前页面的搜索框"],
  [["Esc"], "清空下载页搜索词"],
  [["Shift"], "下载列表中按住 Shift 点击可连续选择"],
  [["Shift"], "发现页按住 Shift 拖动框选"],
  [["Ctrl", "A"], "在下载列表中全选当前筛选结果"],
  [["Esc"], "关闭当前对话框、任务详情或添加链接面板"],
  [["F1"], "打开快捷键说明"],
] as const;

export function ShortcutsDialog({ dialog, language }:
  { dialog: RefObject<HTMLDialogElement | null>; language: Language }) {
  const t = translator(language);
  return <dialog className="discover-dialog shortcut-dialog" ref={dialog} aria-labelledby="shortcuts-heading">
    <header>
      <h2 id="shortcuts-heading">{t("快捷键")}</h2>
      <Button autoFocus aria-label={t("关闭")} onClick={() => dialog.current?.close()}><X size={17} /></Button>
    </header>
    <dl>{shortcuts.map(([keys, label]) => <div key={label}>
      <dt>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dt>
      <dd>{t(label)}</dd>
    </div>)}</dl>
  </dialog>;
}
