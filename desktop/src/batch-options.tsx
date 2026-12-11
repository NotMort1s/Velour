import { Button } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { useId, useState } from "react";
import { translator, type Language } from "./locale";
import { settingsLabels } from "./settings-locale";

export type BatchOptions = {
  resolution?: string;
  subtitle_mode?: string;
  filename_template?: string;
  apply_to_saved?: boolean;
};

export function batchPayload(options: BatchOptions) {
  const template = options.filename_template?.trim() || undefined;
  return {
    ...options, filename_template: template,
    apply_to_saved: options.apply_to_saved && Boolean(options.resolution || options.subtitle_mode || template),
  };
}

export function BatchOptionsPanel({ language, value, onChange, disabled, folder }:
  { language: Language; value: BatchOptions; onChange: (value: BatchOptions) => void; disabled: boolean;
    folder?: { value?: string; onChange: (value?: string) => void } }) {
  const t = translator(language, settingsLabels);
  const prefix = useId();
  const [choosing, setChoosing] = useState(false);
  const [folderError, setFolderError] = useState("");
  const hasOverrides = Boolean(value.resolution || value.subtitle_mode || value.filename_template?.trim());

  async function chooseFolder() {
    if (!folder) return;
    setChoosing(true);
    setFolderError("");
    try {
      const path = await invoke<string | null>("choose_download_folder", { language });
      if (path) folder.onChange(path);
    } catch (problem) {
      setFolderError(String(problem));
    } finally {
      setChoosing(false);
    }
  }

  return <details className="batch-options">
    <summary>{t("本批下载选项")}</summary>
    <fieldset disabled={disabled || choosing}>
      <label className="settings-field">{t("画质")}
        <select value={value.resolution ?? ""} onChange={event => onChange({ ...value, resolution: event.target.value || undefined })}>
          <option value="">{t("使用默认设置")}</option>
          <option value="highest">{t("最高")}</option>
          <option value="lowest">{t("最低")}</option>
          {["1080", "720", "480", "360"].map(quality => <option key={quality} value={quality}>{quality}p</option>)}
        </select>
      </label>
      <label className="settings-field">{t("字幕")}
        <select value={value.subtitle_mode ?? ""} onChange={event => onChange({ ...value, subtitle_mode: event.target.value || undefined })}>
          <option value="">{t("使用默认设置")}</option>
          <option value="none">{t("关闭")}</option>
          <option value="ja">{t("日文")}</option>
          <option value="en">{t("英文")}</option>
          <option value="zh">{t("中文")}</option>
          <option value="all">{t("全部")}</option>
        </select>
      </label>
      <label className="settings-field batch-full">{t("文件名模板")}
        <input value={value.filename_template ?? ""} maxLength={160} placeholder={t("使用默认设置")}
          aria-describedby={prefix + "-template"}
          onChange={event => onChange({ ...value, filename_template: event.target.value || undefined })} />
        <small id={prefix + "-template"}>{t("可用占位符")} <code>{"{title} · {code} · {site}"}</code></small>
      </label>
      {folder && <div className="batch-full">
        <label className="settings-field">{t("本批下载目录")}
          <input value={folder.value ?? ""} placeholder={t("使用默认目录")}
            onChange={event => folder.onChange(event.target.value || undefined)} />
        </label>
        <Button onClick={() => void chooseFolder()}>{t("选择本批下载目录")}</Button>
        {folderError && <small role="alert">{folderError}</small>}
      </div>}
      {hasOverrides && <label className="batch-full">
        <input type="checkbox" checked={value.apply_to_saved === true}
          onChange={event => onChange({ ...value, apply_to_saved: event.target.checked })} />{" "}
        {t("开始下载时也将本批选项应用于已有的待下载任务")}
      </label>}
    </fieldset>
  </details>;
}
