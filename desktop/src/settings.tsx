import { Button } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { languageOf, languages, translator, type Language } from "./locale";
import { trackingLabels } from "./tracking-locale";
import { settingsLabels } from "./settings-locale";
import { useConfirm } from "./ui/primitives";

export type Theme = "dark" | "light" | "system";
type PrefValue = string | number | boolean | string[];
type Prefs = Record<string, PrefValue>;
type Group = "discovery" | "sites" | "tracking" | "download" | "connection" | "subtitles" | "appearance" | "notifications" | "updates" | "migration";
type Profile = { provider: string; base_url: string; model: string; key_source: string };
type Site = { host: string; ua: string; has_cookie: boolean; available: string[] };
type Update = { status: string; version: string; latest?: string; automatic?: boolean;
  done?: number; total?: number; error?: string; cancelled?: boolean };
type UpdateMode = "portable" | "unconfigured" | "signed";
type Feedback = { text: string; error?: boolean };

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method, params });
const groups: [Group, string][] = [
  ["download", "下载"], ["connection", "连接"], ["sites", "站点访问"], ["discovery", "发现"], ["tracking", "追踪"], ["subtitles", "字幕"],
  ["appearance", "外观"], ["notifications", "通知"], ["updates", "更新"], ["migration", "数据目录"],
];
const providers: [string, string][] = [
  ["local", "本地翻译"], ["openai", "OpenAI"], ["anthropic", "Anthropic"], ["gemini", "Gemini"], ["openai-compatible", "OpenAI 兼容服务"],
];
const numberFields = new Set(["minimum_free_gb", "download_concurrency", "max_workers_per_video",
  "slow_requeue_kbps", "auto_retry_count", "speed_limit_mbps", "subscription_auto_check_minutes"]);
const updateLabels: Record<string, string> = {
  idle: "尚未检查", checking: "正在检查发布版本…", disabled: "已按设置跳过启动检查",
  failed: "无法读取发布信息。请检查连接后重试。", current: "当前版本已是最新",
  no_release: "目前没有发布可安装的 SpaceUI 更新。",
};
const proxyStatusLabels: Record<string, string> = {
  pac: "系统使用代理配置脚本（PAC）", invalid: "系统代理地址格式无效", disabled: "系统未启用代理",
};

export function SettingsPanel({ proxyRequest, trackingRequest, active, connected, profilePath, theme, onTheme, language, onLanguage, onDestination, onCompletionPreview, onDisableCompletion, onCloseToTray, onNotifyTrackingNew, onDirty, resetSignal, onUpdate, onCloseError, reconnect }:
  { active: boolean; connected: boolean; profilePath?: string; theme: Theme;
    language: Language; onLanguage: (language: Language) => void; onDestination: (path: string) => void;
    onCompletionPreview: (style: string) => void; onDisableCompletion: () => void;
    onCloseToTray: (enabled: boolean) => void; onNotifyTrackingNew: (enabled: boolean) => void;
    onTheme: (theme: Theme) => void; onDirty: (dirty: boolean) => void; resetSignal: number; trackingRequest: number; proxyRequest: number;
    onUpdate: (version: string) => void; onCloseError: string; reconnect: () => Promise<void> }) {
  const t = translator(language, { ...trackingLabels, ...settingsLabels });
  const confirm = useConfirm();
  const choices = (values: [string, string][]) => values.map(([value, label]) =>
    <option key={value} value={value}>{t(label)}</option>);
  const [group, setGroup] = useState<Group>("download");
  const [prefs, setPrefs] = useState<Prefs>();
  const [draft, setDraft] = useState<Prefs>({});
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<Profile>();
  const [translationDraft, setTranslationDraft] = useState({ base_url: "", model: "", api_key: "" });
  const [tun, setTun] = useState<boolean | null>(null);
  const [site, setSite] = useState<Site>();
  const [cookie, setCookie] = useState("");
  const [agent, setAgent] = useState("");
  const [update, setUpdate] = useState<Update>();
  const [updateMode, setUpdateMode] = useState<UpdateMode>();
  const startup = useRef(false);
  const readID = useRef(0);
  const checkedNotice = useRef("");

  const profileDirty = !!profile && (translationDraft.base_url !== profile.base_url
    || translationDraft.model !== profile.model || !!translationDraft.api_key);
  const trimmedCookie = cookie.trim();
  const siteDirty = !!site && (!!trimmedCookie || agent !== site.ua);
  const dirty = !!Object.keys(draft).length || profileDirty || siteDirty;

  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => {
    setDraft({});
    setCookie("");
    setAgent(site?.ua ?? "");
    setTranslationDraft({ base_url: profile?.base_url ?? "", model: profile?.model ?? "", api_key: "" });
    if (typeof prefs?.theme === "string") onTheme(prefs.theme as Theme);
    setFeedback(undefined);
  }, [resetSignal]);
  useEffect(() => {
    if (!connected) {
      startup.current = false;
      return;
    }
    if (startup.current) return;
    startup.current = true;
    void request<Update>("updates.startup").then(setUpdate).catch(() => setUpdate({ status: "failed", version: "" }));
  }, [connected]);
  useEffect(() => {
    if (!connected || !["checking", "downloading"].includes(update?.status ?? "")) return;
    const timer = setTimeout(() => {
      void request<Update>("updates.status").then(setUpdate).catch(() => setUpdate({ status: "failed", version: "" }));
    }, 420);
    return () => clearTimeout(timer);
  }, [update, connected]);
  useEffect(() => {
    if (active && group === "updates") {
      void invoke<UpdateMode>("desktop_update_supported").then(setUpdateMode).catch(() => setUpdateMode("unconfigured"));
    }
  }, [active, group]);
  useEffect(() => {
    if (update?.automatic && update.status === "available" && update.latest && update.latest !== checkedNotice.current) {
      checkedNotice.current = update.latest;
      onUpdate(update.latest);
    }
  }, [update, onUpdate]);

  async function load(next: Group = group) {
    const read = ++readID.current;
    try {
      const values = await request<Prefs>("settings.get");
      if (read !== readID.current) return;
      setPrefs(values);
      if (next === "subtitles") await loadProfile(undefined, read);
      if (next === "sites") await loadSite("hanime1.me", read);
    } catch (error) {
      if (read === readID.current) setFeedback({ text: String(error), error: true });
    }
  }

  useEffect(() => {
    if (active && connected) void load();
  }, [active, connected]);

  useEffect(() => {
    if (proxyRequest) change("connection");
  }, [proxyRequest]);
  useEffect(() => {
    if (!active) return;
    document.querySelector(".preferences .settings-scroll")?.scrollTo(0, 0);
    if (group !== "connection") return;
    let live = true;
    void invoke<boolean | null>("active_tun").then(value => {
      if (live) setTun(value);
    }).catch(() => { if (live) setTun(null); });
    return () => { live = false; };
  }, [active, group, proxyRequest]);
  useEffect(() => {
    if (trackingRequest) change("tracking");
  }, [trackingRequest]);

  async function loadProfile(provider?: string, read = ++readID.current) {
    try {
      const value = await request<Profile>("settings.translation", { provider });
      if (read !== readID.current) return;
      setProfile(value);
      setTranslationDraft({ base_url: value.base_url, model: value.model, api_key: "" });
    } catch (error) {
      if (read === readID.current) setFeedback({ text: String(error), error: true });
    }
  }

  async function loadSite(host: string, read = ++readID.current) {
    try {
      const value = await request<Site>("settings.site", { host });
      if (read !== readID.current) return;
      setSite(value); setAgent(value.ua); setCookie("");
    } catch (error) {
      if (read === readID.current) setFeedback({ text: String(error), error: true });
    }
  }

  async function perform(work: () => Promise<void>, success?: string) {
    if (!connected || busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await work();
      if (success) setFeedback({ text: success });
    } catch (error) { setFeedback({ text: String(error), error: true }); }
    finally { setBusy(false); }
  }

  async function change(next: Group) {
    if (next === group || busy) return;
    if (dirty && !(await confirm({
      title: t("设置有未保存的修改"),
      description: t("当前设置有未保存的修改。放弃修改并切换分组？"),
      confirmLabel: t("放弃修改"),
      danger: true,
    }))) return;
    if ("theme" in draft && typeof prefs?.theme === "string") onTheme(prefs.theme as Theme);
    setGroup(next);
    setDraft({}); setFeedback(undefined);
    setProfile(undefined); setSite(undefined); setCookie(""); setAgent("");
    void load(next);
  }

  function edit(key: string, value: PrefValue) {
    setDraft(previous => {
      const next = { ...previous, [key]: value };
      const saved = prefs?.[key];
      if (Object.is(value, saved) || (typeof saved === "number" && typeof value === "string"
        && value.trim() !== "" && Number(value) === saved)) delete next[key];
      return next;
    });
  }

  function save() {
    void perform(async () => {
      const values = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, numberFields.has(key) ? Number(value) : value]));
      if (values.proxy_url === "" && prefs?.proxy_has_credentials) delete values.proxy_url;
      if (!Object.keys(values).length) { setDraft({}); return; }
      // The existing protocol stores discovery preferences in two groups.
      const updates = new Map<string, Prefs>();
      for (const [key, value] of Object.entries(values)) {
        const target = group !== "discovery" ? group
          : ["browse_default_site", "browse_site_order"].includes(key) ? "connection" : "tracking";
        if (!updates.has(target)) updates.set(target, {});
        updates.get(target)![key] = value;
      }
      let saved: Prefs = {};
      for (const [target, changes] of updates) {
        saved = await request<Prefs>("settings.save", { group: target, values: changes });
        setPrefs(saved);
        setDraft(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !(key in changes))));
      }
      if (typeof saved.download_directory === "string") onDestination(saved.download_directory);
      if (group === "notifications") {
        if (saved.notify_on_complete === false) onDisableCompletion();
        if (typeof saved.close_to_tray === "boolean") onCloseToTray(saved.close_to_tray);
        if (typeof saved.notify_on_tracking_new === "boolean") onNotifyTrackingNew(saved.notify_on_tracking_new);
      }
      if (group === "appearance") onTheme(saved.theme as Theme);
      if (Object.hasOwn(values, "lang")) {
        const savedLanguage = languageOf(saved.lang);
        onLanguage(savedLanguage);
        setFeedback({ text: translator(savedLanguage)("设置已保存。") });
      } else {
        setFeedback({ text: t("设置已保存。") });
      }
    });
  }

  const value = (key: string) => draft[key] ?? prefs?.[key];
  const textField = (key: string, name: string, type = "text", attrs: { min?: number; max?: number; step?: string; placeholder?: string } = {}) =>
    <label key={key} className="settings-field">{t(name)}<input aria-label={t(name)} type={type} required={type === "number"} {...attrs}
      value={String(value(key) ?? "")} onChange={event => edit(key, event.target.value)} /></label>;
  const selectField = (key: string, name: string, options: [string, string][]) =>
    <label key={key} className="settings-field">{t(name)}<select aria-label={t(name)} value={String(key === "theme" ? theme : value(key) ?? "")}
      onChange={event => { edit(key, event.target.value); if (key === "theme") onTheme(event.target.value as Theme); }}>
      {choices(options)}</select></label>;
  const toggle = (key: string, name: string) =>
    <label className="settings-toggle"><input type="checkbox" checked={value(key) === true}
      onChange={event => edit(key, event.target.checked)} />{t(name)}</label>;
  const proxyAddress = String(value("proxy_url") ?? "");
  const credential = trimmedCookie.replace(/^cf_clearance=/i, "");
  const badCookie = !!trimmedCookie && (!credential || /[\s;,]/.test(credential)
    || /^(cookie:|https?:|cf_clearance=)/i.test(credential) || /^[^=]+=.+/.test(credential));
  const disabled = busy || !connected;
  const canInstall = updateMode === "signed";
  const updateBusy = ["checking", "downloading"].includes(update?.status ?? "");
  const updateOffer = update?.status === "available" || update?.status === "download_failed";

  return <main className="main preferences" hidden={!active}>
    <header className="page-header"><div><h1>{t("设置")}</h1><p role="status">{dirty ? t("设置有未保存的修改") : "Velour"}</p></div></header>
    <div className="settings-layout">
    <nav aria-label={t("设置分组")} className="tracking-tabs">
      {groups.map(([id, title]) => <Button key={id} aria-current={group === id ? "page" : undefined}
        disabled={busy} onClick={() => change(id)}>{t(title)}</Button>)}
    </nav>
    <div className="settings-content">
    {(onCloseError || feedback) && <div className={`notice ${onCloseError || feedback?.error ? "danger" : ""}`}
      role={onCloseError || feedback?.error ? "alert" : "status"}>
      {onCloseError || feedback?.text}
      {onCloseError && <Button onClick={() => void reconnect()}>{t("重新连接")}</Button>}
      {!onCloseError && feedback?.error && !prefs && <Button onClick={() => void load()}>{t("重试读取")}</Button>}
    </div>}
    <div className="settings-scroll">
      {group === "migration" ? <MigrationPanel profilePath={profilePath} language={language} /> :
      !prefs ? <p>{t(connected ? "正在读取设置…" : "正在等待下载服务…")}</p> : <>
        {group !== "sites" && <form className="settings-form" onSubmit={event => { event.preventDefault(); save(); }}>
          <fieldset disabled={disabled} className="settings-grid">
            {group === "tracking" && <>
              {selectField("subscription_mode", "下载方式", [
                ["confirm", "确认后下载"], ["silent", "静默自动下载"], ["off", "禁用订阅作品下载"],
              ])}
              {toggle("subscription_check_on_startup", "打开应用时自动检查订阅")}
              {selectField("subscription_auto_check_minutes", "定时自动检查订阅", [
                ["0", "关闭（仅手动）"], ["30", "每 30 分钟"], ["60", "每 1 小时"],
                ["180", "每 3 小时"], ["360", "每 6 小时"], ["720", "每 12 小时"], ["1440", "每 24 小时"],
              ])}
              <details className="tracking-policy advanced-settings">
                <summary>{t("黑名单拦截范围")}</summary>
                <div className="settings-grid">
              {toggle("block_subscription", "在订阅下载时拦截黑名单作者")}
              {toggle("block_browse", "在发现页下载时拦截黑名单作者")}
              <fieldset disabled={!value("block_browse")} className="tracking-policy settings-grid">
                {toggle("block_browse_single", "发现页单个下载")}
                {toggle("block_browse_batch", "发现页批量下载")}
              </fieldset>
              {toggle("block_links", "手动输入链接")}
              {toggle("block_file_import", "从文件导入链接")}
              {toggle("block_clipboard", "剪贴板自动收集")}
              {toggle("block_retry", "重试任务")}
              {toggle("block_resume", "继续已暂停任务")}
              {selectField("unknown_artist", "无法识别创作者时", [
                ["hold", "暂不提交"], ["ask", "询问后提交"],
              ])}
                </div>
              </details>
            </>}
            {group === "download" && <>
              <div className="settings-directory">{textField("download_directory", "下载目录")}
                <Button type="button" onClick={() => void perform(async () => {
                  const path = await invoke<string | null>("choose_download_folder", { language });
                  if (path) edit("download_directory", path);
                })}><FolderOpen size={16} /> {t("选择目录")}</Button></div>
              {textField("minimum_free_gb", "最低剩余空间（GiB）", "number", { min: 0, max: 1024, step: "any" })}
              {textField("download_concurrency", "同时下载任务数", "number", { min: 1, max: 32 })}
              <details className="tracking-policy advanced-settings">
                <summary>{t("线程、重试与速度限制")}</summary>
                <div className="settings-grid">
              {textField("max_workers_per_video", "每个视频的下载线程", "number", { min: 1, max: 16 })}
              {textField("auto_retry_count", "自动重试次数", "number", { min: 0, max: 10 })}
              {textField("speed_limit_mbps", "速度上限（MiB/s，0 为不限速）", "number", { min: 0, max: 10000, step: "any" })}
              {textField("slow_requeue_kbps", "低速重排阈值（KiB/s，0 为关闭）", "number", { min: 0, max: 100000 })}
                </div>
              </details>
              {selectField("resolution", "默认画质", [["highest", "最高"], ["lowest", "最低"], ...["1080", "720", "480", "360"].map(value => [value, value + "p"] as [string, string])])}
              {selectField("filename_mode", "命名方式", [["full-title", "完整标题"], ["code-only", "作品编号"]])}
              {textField("filename_template", "文件名模板", "text", { placeholder: "{title}" })}
              {textField("download_schedule", "计划开始时间（HH:MM，留空立即开始）", "text", { placeholder: "22:30" })}
              {toggle("auto_collect_clipboard", "自动将复制的作品链接存入待下载")}
            </>}
            {group === "discovery" && <>
              {selectField("browse_default_site", "发现页默认站点", (value("browse_site_order") as string[]).map(site => [site, site]))}
              {toggle("select_skip_downloaded", "发现页全选时跳过下载过的作品")}
              {toggle("select_skip_blacklist", "发现页全选时跳过黑名单作者的作品")}
              {toggle("browse_refresh_after_creator_edit", "发现页修改名单后刷新当前页")}
              <details className="tracking-policy advanced-settings">
                <summary>{t("发现站点顺序")}</summary>
                {(value("browse_site_order") as string[]).map((site, index, sites) =>
                  <div className="site-order" key={site}><span>{site}</span>
                    {[-1, 1].map(direction => {
                      const target = index + direction;
                      const label = t(direction < 0 ? "上移" : "下移");
                      return <Button key={direction} type="button" disabled={!sites[target]} aria-label={site + " · " + label}
                        onClick={() => {
                          const next = [...sites];
                          [next[target], next[index]] = [next[index], next[target]];
                          edit("browse_site_order", next);
                        }}>{label}</Button>;
                    })}
                  </div>)}
              </details>
            </>}
            {group === "connection" && <>
              <div className="tracking-policy">
                <h2>{t("全局网络代理")}</h2>
                <p className="settings-note">{t("所有站点共用此代理。TUN 由系统路由接管，通常可选直连。")}</p>
                {tun && <p role="status">{t("检测到活动的隧道网卡，具体路由取决于系统规则。")}</p>}
              </div>
              {selectField("proxy_mode", "代理模式", [["direct", "直连"], ["system", "跟随系统"], ["manual", "手动代理"]])}
              {value("proxy_mode") === "manual" && <label className="settings-field">{t("手动代理地址")}
                <input type={proxyAddress.includes("@") ? "password" : "text"} autoComplete="off"
                  value={proxyAddress} onChange={event => edit("proxy_url", event.target.value)}
                  placeholder={prefs.proxy_has_credentials ? t("已有凭据，留空保留") : "http://127.0.0.1:7890"} />
              </label>}
              {value("proxy_mode") === "manual" && !!prefs.proxy_has_credentials && !proxyAddress && <p className="settings-note">{t("已配置 {endpoint}", { endpoint: String(prefs.proxy_endpoint) })}</p>}
              <div className="settings-inline-actions">
                <Button type="button" onClick={() => void perform(async () => {
                  const detected = await invoke<boolean | null>("active_tun").catch(() => null);
                  setTun(detected);
                  const result = await request<{ status: string; endpoint: string }>("settings.system-proxy");
                  setFeedback({ text: result.endpoint ? t("系统代理 {endpoint}", { endpoint: result.endpoint })
                    : detected && result.status === "disabled" ? t("未配置系统 HTTP 代理。TUN 不提供代理地址。")
                    : t(proxyStatusLabels[result.status] ?? "系统代理未返回可用地址（{status}）", { status: result.status }) });
                })}>{t("检测系统代理")}</Button>
                <Button type="button" onClick={() => change("sites")}>{t("站点访问")}</Button>
              </div>
            </>}
            {group === "subtitles" && <>
              {selectField("subtitle_mode", "默认字幕", [["none", "关闭"], ["ja", "日文"], ["en", "英文"], ["zh", "中文"], ["all", "全部"]])}
              {selectField("recognition_quality", "识别质量", [["auto", "自动"], ["quality", "优先质量"], ["balanced", "平衡"], ["fast", "优先速度"]])}
            </>}
            {group === "appearance" && <>
              {selectField("theme", "主题", [["dark", "深色"], ["light", "浅色"], ["system", "跟随系统"]])}
              {selectField("lang", "界面语言", languages.map(([code, label]) => [code, label]))}
              <label className="settings-field">{t("数据目录")}<code>{profilePath}</code></label>
              <div className="settings-field">
                <span>{t("配置与名单备份")}</span>
                <div className="settings-inline-actions">
                  <Button type="button" disabled={disabled} onClick={() => void perform(async () => {
                    const result = await invoke<{ path: string; authors: number } | null>("export_backup", { language });
                    if (result) setFeedback({ text: t("已导出配置备份到 {path}。", { path: result.path }) });
                  })}>{t("导出配置备份")}</Button>
                  <Button type="button" disabled={disabled} onClick={() => void perform(async () => {
                    const result = await invoke<{ preferences: Prefs; authors: number } | null>("import_backup", { language });
                    if (result) {
                      setPrefs(result.preferences);
                      setDraft({});
                      if (typeof result.preferences.theme === "string") onTheme(result.preferences.theme as Theme);
                      if (typeof result.preferences.lang === "string") onLanguage(languageOf(result.preferences.lang));
                      if (typeof result.preferences.close_to_tray === "boolean") onCloseToTray(result.preferences.close_to_tray);
                      if (typeof result.preferences.notify_on_tracking_new === "boolean") onNotifyTrackingNew(result.preferences.notify_on_tracking_new);
                      setFeedback({ text: t("已恢复配置与 {n} 位创作者记录。", { n: result.authors }) });
                    }
                  })}>{t("导入配置备份")}</Button>
                </div>
              </div>
            </>}
            {group === "notifications" && <>
              {toggle("close_to_tray", "关闭窗口时最小化到系统托盘")}
              {toggle("notify_on_complete", "下载完成时通知")}
              {toggle("notify_on_tracking_new", "追踪发现新作品时通知")}
              {value("notify_on_complete") === true && <>
                {selectField("completion_notification_style", "完成通知样式", [["strip", "简洁提示"], ["card", "通知卡片"], ["tasks", "带任务入口的卡片"]])}
                <div className="settings-inline-actions"><Button type="button" disabled={disabled}
                  onClick={() => onCompletionPreview(String(value("completion_notification_style") ?? "strip"))}>{t("预览完成通知")}</Button></div>
              </>}
            </>}
            {group === "updates" && toggle("disable_auto_update", "禁用启动时自动检查更新和提示")}
          </fieldset>
          <footer className="actions">
            <Button type="button" disabled={!Object.keys(draft).length || disabled} onClick={() => {
              if ("theme" in draft) onTheme(prefs.theme as Theme);
              setDraft({});
            }}>{t("还原本组修改")}</Button>
            <Button className="primary" type="submit" disabled={!Object.keys(draft).length || disabled}>{t("保存本组设置")}</Button>
          </footer>
        </form>}
        {group === "sites" && site && <form className="settings-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            if (badCookie) return;
            const saved = await request<Site>("settings.save-site", { values: { host: site.host, ua: agent, ...(credential ? { cookie: credential } : {}) } });
            setSite(saved); setAgent(saved.ua); setCookie("");
          }, t("站点访问设置已保存。"));
        }}>
          <h2>{t("站点访问")}</h2>
          <p className="settings-note">{t("仅为选中的域名设置浏览器标识和 Cookie。网络代理在「连接」中统一设置。")}</p>
          <fieldset disabled={disabled} className="settings-grid">
            <label className="settings-field">{t("站点")}<select aria-label={t("站点访问域名")} value={site.host} onChange={event => {
              const nextHost = event.target.value;
              void (async () => {
                if (!siteDirty || await confirm({
                  title: t("设置有未保存的修改"),
                  description: t("放弃尚未保存的站点设置？"),
                  confirmLabel: t("放弃修改"),
                  danger: true,
                })) void loadSite(nextHost);
              })();
            }}>{choices(site.available.map(host => [host, host]))}</select></label>
            <label className="settings-field">{t("浏览器标识（User-Agent，可选）")}<input aria-label={t("浏览器标识（User-Agent，可选）")} value={agent} onChange={event => setAgent(event.target.value)} /></label>
            <label className="settings-field tracking-policy">Cookie · cf_clearance<input type="password" autoComplete="off" aria-invalid={badCookie} aria-label={t("站点凭据")} value={cookie}
              placeholder={t(site.has_cookie ? "已保存，留空保留" : "可留空")} onChange={event => setCookie(event.target.value)} />
              <span>{t("可留空。仅填写该域名的 cf_clearance 值，不要粘贴密码或整段 Cookie。")}</span>
              {!!trimmedCookie && <span role="status">{t(badCookie ? "格式不正确，请检查凭据。" : "格式检查通过，尚未验证站点是否接受。")}</span>}
            </label>
          </fieldset>
          <footer className="actions"><Button type="button" disabled={disabled || (!site.has_cookie && !site.ua)} onClick={() => {
            void (async () => {
              if (await confirm({
                title: t("清除站点设置"),
                description: t("清除该站点的访问配置？"),
                confirmLabel: t("清除站点设置"),
                danger: true,
              })) void perform(async () => {
                const saved = await request<Site>("settings.save-site", { values: { host: site.host, clear: true } });
                setSite(saved); setAgent(saved.ua); setCookie("");
              }, t("站点访问设置已清除。"));
            })();
          }}>{t("清除站点设置")}</Button><Button type="submit" disabled={disabled || !siteDirty || badCookie}>{t("保存站点设置")}</Button></footer>
        </form>}
        {group === "subtitles" && profile && <form className="settings-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            const { api_key, ...other } = translationDraft;
            const saved = await request<Profile>("settings.save-translation", {
              values: { provider: profile.provider, ...other, ...(api_key ? { api_key } : {}) },
            });
            setProfile(saved); setTranslationDraft({ base_url: saved.base_url, model: saved.model, api_key: "" });
          }, t("翻译服务已保存。"));
        }}>
          <h2>{t("翻译服务")}</h2>
          <fieldset className="settings-grid" disabled={disabled}>
            <label className="settings-field">{t("服务提供方")}<select aria-label={t("翻译服务提供方")} value={profile.provider} onChange={event => {
              const nextProvider = event.target.value;
              void (async () => {
                if (!profileDirty || await confirm({
                  title: t("设置有未保存的修改"),
                  description: t("放弃尚未保存的翻译设置？"),
                  confirmLabel: t("放弃修改"),
                  danger: true,
                })) void loadProfile(nextProvider);
              })();
            }}>{choices(providers)}</select></label>
            {profile.provider !== "local" && <>
              <label className="settings-field">{t("服务地址")}<input aria-label={t("翻译服务地址")} value={translationDraft.base_url} onChange={event => setTranslationDraft({ ...translationDraft, base_url: event.target.value })} /></label>
              <label className="settings-field">{t("模型")}<input aria-label={t("翻译模型")} value={translationDraft.model} onChange={event => setTranslationDraft({ ...translationDraft, model: event.target.value })} /></label>
              <label className="settings-field">{t("API 密钥")}<input aria-label={t("翻译 API 密钥")} type="password" placeholder={t(profile.key_source === "protected" ? "已保存，留空保留" : profile.key_source === "environment" ? "由环境变量提供" : "可留空")}
                value={translationDraft.api_key} onChange={event => setTranslationDraft({ ...translationDraft, api_key: event.target.value })} /></label>
            </>}
          </fieldset>
          <footer className="actions">
            {profile.key_source === "protected" && <Button type="button" disabled={disabled} onClick={() => {
              void (async () => {
                if (!(await confirm({
                  title: t("清除已存密钥"),
                  description: t("清除已保存的翻译密钥？"),
                  confirmLabel: t("清除已存密钥"),
                  danger: true,
                }))) return;
                void perform(async () => {
                  const saved = await request<Profile>("settings.save-translation", { values: {
                    provider: profile.provider, base_url: profile.base_url, model: profile.model, clear_key: true,
                  } });
                  setProfile(saved); setTranslationDraft({ base_url: saved.base_url, model: saved.model, api_key: "" });
                }, t("翻译密钥已清除。"));
              })();
            }}>{t("清除已存密钥")}</Button>}
            <Button type="submit" disabled={disabled}>{t("使用并保存此服务")}</Button>
          </footer>
        </form>}
        {group === "updates" && <section className="settings-form">
          <h2>{t("发布版本")}</h2>
          <p>{t("当前版本 {version}", { version: update?.version || "—" })}</p>
          <p role="status">{update?.status === "available" ? (update.cancelled ? t("已取消下载。") : t("发现新版本 {version}", { version: update.latest ?? "" }))
            : update?.status === "downloading" ? t("正在下载并验证 {version}…", { version: update.latest ?? "" })
            : update?.status === "ready" ? t("{version} 已下载。安装前会校验发布签名。", { version: update.latest ?? "" })
            : update?.status === "download_failed" ? update.error : t(updateLabels[update?.status ?? "idle"] ?? updateLabels.idle)}</p>
          {update?.status === "downloading" && <progress className="update-progress" aria-label={t("更新下载进度")}
            max={update.total || 1} value={update.done || 0} />}
          {updateMode === "portable" && <p className="settings-note">{t("免安装版请从发布页下载新版并解压到新目录。")}</p>}
          {updateMode === "unconfigured" && <p className="settings-note">{t("当前构建未配置发布公钥，请从发布页获取新版。")}</p>}
          <div className="actions">
            <Button disabled={disabled || updateBusy || update?.status === "ready"} onClick={() => void perform(async () =>
              setUpdate(await request<Update>("updates.check")))}>{t("手动检查")}</Button>
            {canInstall && updateOffer && <Button className="primary" disabled={disabled} onClick={() => void perform(async () =>
              setUpdate(await request<Update>("updates.download")))}>{t("下载更新")}</Button>}
            {update?.status === "downloading" && <Button disabled={disabled} onClick={() => void perform(async () =>
              setUpdate(await request<Update>("updates.cancel")))}>{t("取消下载")}</Button>}
            {canInstall && update?.status === "ready" && <Button className="primary" disabled={disabled || dirty} onClick={() => {
              void (async () => {
                if (await confirm({
                  title: t("退出并安装"),
                  description: t("保存下载队列并退出 Velour，打开更新安装程序？进行中的下载将停止。"),
                  confirmLabel: t("退出并安装"),
                })) {
                  void perform(async () => { await invoke("desktop_update_install"); });
                }
              })();
            }}>{t("退出并安装")}</Button>}
            <Button disabled={disabled} onClick={() => void perform(async () => { await request("updates.open"); })}>{t("打开发布页")}</Button>
          </div>
        </section>}
      </>}
    </div>
    </div>
    </div>
  </main>;
}

type MigrationStatus = {
  mode?: "production" | "isolated";
  current: "production" | "original" | "migrated"; next: "production" | "original" | "migrated";
  managed: boolean; ready: boolean; source?: string; dataDir?: string; subtitleDir?: string; report?: MigrationReport;
};
type MigrationReport = { tasks: number; subscriptions: boolean; settings: boolean;
  authors: number; works: number; drafts: number; resumeTasks: number; missingPaths: number };
const workspaceNames = { production: "正式数据目录", original: "原预览配置", migrated: "旧版迁移副本" };

function MigrationPanel({ profilePath, language }: { profilePath?: string; language: Language }) {
  const t = translator(language, { ...trackingLabels, ...settingsLabels });
  const [status, setStatus] = useState<MigrationStatus>();
  const [queue, setQueue] = useState("");
  const [credentials, setCredentials] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError("");
    try { await work(); }
    catch (problem) { setError(String(problem)); }
    finally { setBusy(""); }
  }

  async function load() {
    const result = await invoke<MigrationStatus>("migration_status");
    setStatus(result);
    setQueue(previous => previous || result.source || "");
  }
  useEffect(() => { void run(t("正在读取迁移状态…"), load); }, []);
  const report = status?.report;

  return <section className="settings-form" aria-label={t("旧版 Browser 数据迁移")}>
    <h2>{t("旧版 Browser 数据迁移")}</h2>
    {busy && <p role="status">{busy}</p>}
    {error && <p className="notice danger" role="alert">{error}</p>}
    {!status && !!error && <Button onClick={() => void run(t("正在读取迁移状态…"), load)}>{t("重试")}</Button>}
    {status && status.mode === "production" ? <>
      <dl className="migration-status">
        <div><dt>{t("当前模式")}</dt><dd>{t("正式数据目录")}</dd></div>
        <div><dt>{t("数据兼容性")}</dt><dd>{t("已直接兼容旧版 Browser")}</dd></div>
      </dl>
      {(status.dataDir || profilePath) && <p className="settings-note">{t("配置与队列目录")}：<code>{status.dataDir || profilePath}</code></p>}
      {status.subtitleDir && <p className="settings-note">{t("本地字幕工具目录")}：<code>{status.subtitleDir}</code></p>}
      <p className="settings-note">{t("当前版本直接读写系统数据目录中的下载队列、设置、站点凭据、订阅数据库与本地字幕模型，历史记录保持可操作状态。")}</p>
    </> : status && <>
      <dl className="migration-status">
        <div><dt>{t("当前使用")}</dt><dd>{t(workspaceNames[status.current])}</dd></div>
        <div><dt>{t("下次启动")}</dt><dd>{t(workspaceNames[status.next])}</dd></div>
      </dl>
      {profilePath && <p className="settings-note"><code>{profilePath}</code></p>}
      {!status.managed ? <p>{t("此窗口从指定的数据目录启动。请从默认入口重新打开以切换配置。")}</p>
        : status.ready ? <>
          {report && <p role="status">{t("复制完成。共 {tasks} 条任务记录、{drafts} 条发现草稿、{resume} 项任务的续传缓存。", {
              tasks: report.tasks, drafts: report.drafts, resume: report.resumeTasks,
            })}
            {report.subscriptions && <> {t("订阅库含 {authors} 位作者和 {works} 条作品记录。", {
              authors: report.authors, works: report.works,
            })}</>}</p>}
          {!!report?.missingPaths && <p className="settings-note">{t("{n} 个旧版下载目录无法访问，相关任务将使用新目录。", { n: report.missingPaths })}</p>}
          <p className="settings-note">{t("两个配置分别保存。切换后请关闭并重新打开预览。迁移副本首次使用时已关闭启动时订阅检查和更新检查，可在各自的设置页重新开启。")}</p>
          <div className="actions">
            <Button disabled={!!busy || status.next === "migrated"} onClick={() => void run(t("正在保存启动选择…"), async () =>
              setStatus(await invoke<MigrationStatus>("migration_select", { migrated: true }))
            )}>{t("下次启动使用迁移副本")}</Button>
            <Button disabled={!!busy || status.next === "original"} onClick={() => void run(t("正在保存启动选择…"), async () =>
              setStatus(await invoke<MigrationStatus>("migration_select", { migrated: false }))
            )}>{t("下次启动使用原预览配置")}</Button>
          </div>
        </> : <form className="migration-form" onSubmit={event => {
          event.preventDefault();
          void run(t("正在复制并校验旧版数据…"), async () => {
            await invoke<MigrationReport>("migration_prepare", { queue: queue.trim(), includeCredentials: credentials });
            await load();
          });
        }}>
          <p className="settings-note">{t("先关闭旧版 Browser。迁移会复制下载记录、发现草稿、订阅数据和可识别的续传缓存。未完成任务使用独立下载目录，旧版成品保留在原目录供查看。")}</p>
          <div className="settings-directory">
            <label className="settings-field">{t("旧版下载记录 CSV")}
              <input value={queue} disabled={!!busy} onChange={event => setQueue(event.target.value)} required />
            </label>
            <Button type="button" disabled={!!busy} onClick={() => void run(t("正在打开文件选择器…"), async () => {
              const path = await invoke<string | null>("choose_migration_queue", { language });
              if (path) setQueue(path);
            })}><FolderOpen size={16} /> {t("选择 CSV")}</Button>
          </div>
          <label className="settings-toggle"><input type="checkbox" checked={credentials} disabled={!!busy}
            onChange={event => setCredentials(event.target.checked)} />{t("同时复制站点、代理和翻译凭据")}</label>
          <div className="actions"><Button className="primary" type="submit" disabled={!!busy || !queue.trim()}>{t("创建迁移副本")}</Button></div>
        </form>}
    </>}
  </section>;
}
