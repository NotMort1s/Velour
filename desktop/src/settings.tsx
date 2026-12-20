import { Button } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import {
  Bell, ChevronRight, Compass, Database, Download, FolderOpen, Globe,
  KeyRound, Monitor, Moon, Palette, Radio, RefreshCw, Subtitles, Sun,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { languageOf, languages, translator, type Language } from "./locale";
import { trackingLabels } from "./tracking-locale";
import { settingsLabels } from "./settings-locale";
import {
  HelpTip, SegmentedControl, SettingRow, SettingSection, ToggleSwitch, useConfirm, useToast,
} from "./ui/primitives";

export type Theme = "dark" | "light" | "system";
export type Density = "standard" | "compact";
type PrefValue = string | number | boolean | string[];
type Prefs = Record<string, PrefValue>;
type Group = "discovery" | "sites" | "tracking" | "download" | "connection" | "subtitles" | "appearance" | "notifications" | "updates" | "migration";
type Profile = { provider: string; base_url: string; model: string; key_source: string };
type Site = { host: string; ua: string; has_cookie: boolean; cookie_preview?: string; cookie_length?: number; available: string[] };
type SiteTestResult = {
  ok: boolean; host: string; status: number; reason: string;
  elapsed_ms: number; proxy: string; has_cookie: boolean; has_ua: boolean;
};
type SiteTestState = { status: "idle" | "testing" | "done"; result?: SiteTestResult; error?: string };
type Update = { status: string; version: string; latest?: string; automatic?: boolean;
  done?: number; total?: number; error?: string; cancelled?: boolean };
type UpdateMode = "portable" | "unconfigured" | "signed";
type Feedback = { text: string; error?: boolean };

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method, params });
const groups: [Group, string, LucideIcon][] = [
  ["download", "下载", Download],
  ["connection", "连接", Globe],
  ["sites", "站点访问", KeyRound],
  ["discovery", "发现", Compass],
  ["tracking", "追踪", Radio],
  ["subtitles", "字幕", Subtitles],
  ["appearance", "外观", Palette],
  ["notifications", "通知", Bell],
  ["updates", "更新", RefreshCw],
  ["migration", "数据目录", Database],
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

export function SettingsPanel({ proxyRequest, siteAccessRequest, updateRequest, trackingRequest, active, connected, profilePath, theme, onTheme, density, onDensity, onGroupChange, language, onLanguage, onDestination, onCompletionPreview, onDisableCompletion, onCloseToTray, onNotifyTrackingNew, onDirty, resetSignal, onUpdate, onCloseError, reconnect }:
  { active: boolean; connected: boolean; profilePath?: string; theme: Theme; density: Density; onDensity: (density: Density) => void;
    onGroupChange?: (title: string) => void;
    language: Language; onLanguage: (language: Language) => void; onDestination: (path: string) => void;
    onCompletionPreview: (style: string) => void; onDisableCompletion: () => void;
    onCloseToTray: (enabled: boolean) => void; onNotifyTrackingNew: (enabled: boolean) => void;
    onTheme: (theme: Theme) => void; onDirty: (dirty: boolean) => void; resetSignal: number; trackingRequest: number; proxyRequest: number;
    siteAccessRequest?: { seq: number; host: string }; updateRequest?: number;
    onUpdate: (version: string) => void; onCloseError: string; reconnect: () => Promise<void> }) {
  const t = translator(language, { ...trackingLabels, ...settingsLabels });
  const confirm = useConfirm();
  const toast = useToast();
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
  const [siteTest, setSiteTest] = useState<SiteTestState>({ status: "idle" });
  const [update, setUpdate] = useState<Update>();
  const [updateMode, setUpdateMode] = useState<UpdateMode>();
  const startup = useRef(false);
  const readID = useRef(0);
  const checkedNotice = useRef("");
  const preferredSiteHost = useRef("hanime1.me");
  const saveQueue = useRef(Promise.resolve());
  const pendingInstant = useRef<Prefs>({});
  const lastCommitted = useRef<Prefs>({});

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

  async function load(next: Group = group, siteHost?: string) {
    const read = ++readID.current;
    try {
      const values = await request<Prefs>("settings.get");
      if (read !== readID.current) return;
      setFeedback(undefined);
      lastCommitted.current = values;
      setPrefs(Object.keys(pendingInstant.current).length ? { ...values, ...pendingInstant.current } : values);
      if (next === "subtitles") await loadProfile(undefined, read);
      if (next === "sites") await loadSite(siteHost ?? preferredSiteHost.current, read);
    } catch (error) {
      if (read === readID.current) setFeedback({ text: String(error), error: true });
    }
  }

  useEffect(() => {
    if (active && connected) void load();
  }, [active, connected]);

  useEffect(() => {
    if (proxyRequest) void change("connection");
  }, [proxyRequest]);
  useEffect(() => {
    if (!siteAccessRequest?.seq) return;
    preferredSiteHost.current = siteAccessRequest.host || "hanime1.me";
    if (group !== "sites") void change("sites", preferredSiteHost.current);
    else if (!dirty) void loadSite(preferredSiteHost.current);
  }, [siteAccessRequest?.seq]);
  useEffect(() => {
    if (updateRequest) void change("updates");
  }, [updateRequest]);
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
    if (trackingRequest) void change("tracking");
  }, [trackingRequest]);

  async function loadProfile(provider?: string, read = ++readID.current) {
    try {
      const value = await request<Profile>("settings.translation", { provider });
      if (read !== readID.current) return;
      setProfile(value);
      setTranslationDraft({ base_url: value.base_url, model: value.model, api_key: "" });
    } catch (error) {
      if (read === readID.current) toast(String(error), "error");
    }
  }

  async function loadSite(host: string, read = ++readID.current) {
    try {
      const value = await request<Site>("settings.site", { host });
      if (read !== readID.current) return;
      setSite(value); setAgent(value.ua); setCookie(""); setSiteTest({ status: "idle" });
    } catch (error) {
      if (read === readID.current) toast(String(error), "error");
    }
  }

  async function runSiteTest(host: string) {
    setSiteTest({ status: "testing" });
    try {
      const result = await request<SiteTestResult>("settings.test-site", { host });
      setSiteTest({ status: "done", result });
    } catch (error) {
      setSiteTest({ status: "done", error: String(error) });
    }
  }

  async function perform(work: () => Promise<void>, success?: string) {
    if (!connected || busy) return;
    setBusy(true);
    try {
      await work();
      if (success) toast(success);
    } catch (error) {
      toast(String(error), "error");
    } finally { setBusy(false); }
  }

  async function change(next: Group, siteHost?: string) {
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
    void load(next, siteHost);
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

  function backendGroupFor(currentGroup: Group, key: string) {
    return currentGroup !== "discovery" ? currentGroup
      : ["browse_default_site", "browse_site_order"].includes(key) ? "connection" : "tracking";
  }

  function applySideEffects(target: string, saved: Prefs, changedKey: string) {
    if (changedKey === "download_directory" && typeof saved.download_directory === "string") {
      onDestination(saved.download_directory);
    }
    if (target === "notifications") {
      if (saved.notify_on_complete === false) onDisableCompletion();
      if (typeof saved.close_to_tray === "boolean") onCloseToTray(saved.close_to_tray);
      if (typeof saved.notify_on_tracking_new === "boolean") onNotifyTrackingNew(saved.notify_on_tracking_new);
    }
    if (target === "appearance" && typeof saved.theme === "string") onTheme(saved.theme as Theme);
  }

  function saveInstant(key: string, rawValue: PrefValue, targetOverride?: string) {
    if (!connected || !prefs) return;
    const payloadValue = numberFields.has(key) ? Number(rawValue) : rawValue;
    const target = targetOverride ?? backendGroupFor(group, key);

    pendingInstant.current = { ...pendingInstant.current, [key]: payloadValue };
    setPrefs(previous => previous ? { ...previous, [key]: payloadValue } : previous);
    setDraft(previous => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    if (key === "theme") onTheme(payloadValue as Theme);

    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const saved = await request<Prefs>("settings.save", { group: target, values: { [key]: payloadValue } });
        lastCommitted.current = saved;
        const nextPending = { ...pendingInstant.current };
        if (Object.is(nextPending[key], payloadValue)) delete nextPending[key];
        pendingInstant.current = nextPending;
        setPrefs(Object.keys(nextPending).length ? { ...saved, ...nextPending } : saved);
        applySideEffects(target, saved, key);
        if (key === "lang") {
          const savedLanguage = languageOf(saved.lang);
          onLanguage(savedLanguage);
          toast(translator(savedLanguage)("设置已保存。"));
        } else {
          toast(t("设置已保存。"));
        }
      } catch (error) {
        const nextPending = { ...pendingInstant.current };
        const stillLatest = Object.is(nextPending[key], payloadValue);
        if (stillLatest) delete nextPending[key];
        pendingInstant.current = nextPending;
        if (stillLatest) {
          const fallback = lastCommitted.current[key];
          setPrefs(previous => {
            if (!previous) return previous;
            if (fallback === undefined) {
              const next = { ...previous };
              delete next[key];
              return next;
            }
            return { ...previous, [key]: fallback };
          });
          if (key === "theme" && typeof fallback === "string") onTheme(fallback as Theme);
        }
        toast(String(error), "error");
      }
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
        const target = backendGroupFor(group, key);
        if (!updates.has(target)) updates.set(target, {});
        updates.get(target)![key] = value;
      }
      let saved: Prefs = {};
      for (const [target, changes] of updates) {
        saved = await request<Prefs>("settings.save", { group: target, values: changes });
        lastCommitted.current = saved;
        setPrefs(Object.keys(pendingInstant.current).length ? { ...saved, ...pendingInstant.current } : saved);
        setDraft(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !(key in changes))));
      }
      if (typeof saved.download_directory === "string") onDestination(saved.download_directory);
      if (group === "notifications") {
        if (saved.notify_on_complete === false) onDisableCompletion();
        if (typeof saved.close_to_tray === "boolean") onCloseToTray(saved.close_to_tray);
        if (typeof saved.notify_on_tracking_new === "boolean") onNotifyTrackingNew(saved.notify_on_tracking_new);
      }
      if (group === "appearance" && typeof saved.theme === "string") onTheme(saved.theme as Theme);
      if (Object.hasOwn(values, "lang")) {
        const savedLanguage = languageOf(saved.lang);
        onLanguage(savedLanguage);
        toast(translator(savedLanguage)("设置已保存。"));
      } else {
        toast(t("设置已保存。"));
      }
    });
  }

  const value = (key: string) => draft[key] ?? prefs?.[key];
  const help = (text: string) => <HelpTip text={t(text)} label={t("查看说明")} />;
  const numberInput = (key: string, label: string, attrs: { min?: number; max?: number; step?: string }) => (
    <input
      className="v-input v-input-num"
      aria-label={t(label)}
      type="number"
      required
      {...attrs}
      value={String(value(key) ?? "")}
      onChange={event => edit(key, event.target.value)}
    />
  );
  const proxyAddress = String(value("proxy_url") ?? "");
  const trimmedUa = agent.trim();
  const badUa = !!trimmedUa && (
    trimmedUa.length < 8
    || trimmedUa.length > 512
    || !/^[\x20-\x7e]+$/.test(trimmedUa)
    || /^(user-agent:|https?:\/\/)/i.test(trimmedUa)
    || /^["']|["']$/.test(trimmedUa)
    || /[<>]/.test(trimmedUa)
  );
  const credential = trimmedCookie.replace(/^cf_clearance=/i, "");
  const badCookie = !!trimmedCookie && (
    /[\s;,"'<>]/.test(trimmedCookie)
    || /^(cookie:|https?:\/\/)/i.test(trimmedCookie)
    || credential.length < 6
    || credential.length > 2048
    || !/^[A-Za-z0-9._~:/+\-]+={0,2}$/.test(credential)
  );
  const siteTestReasonLabels: Record<string, string> = {
    challenge: "仍触发人机验证（请确认出口 IP 与浏览器一致，或重新获取 cf_clearance 与 User-Agent）",
    rate: "触发站点限频（HTTP 429），请稍后再试",
    forbidden: "站点拒绝访问（HTTP 403/401）",
    tls: "安全连接 / 证书校验失败",
    proxy: "代理连接失败，请核对「设置 → 连接」",
    timeout: "连接超时",
    network: "网络连接失败",
    server: "站点服务器暂时不可用",
    http: "站点返回了 HTTP 错误",
  };
  const disabled = busy || !connected;
  const canInstall = updateMode === "signed";
  const updateBusy = ["checking", "downloading"].includes(update?.status ?? "");
  const updateOffer = update?.status === "available" || update?.status === "download_failed";
  const activeGroupMeta = groups.find(([id]) => id === group)!;
  const ActiveGroupIcon = activeGroupMeta[2];
  useEffect(() => {
    onGroupChange?.(activeGroupMeta[1]);
  }, [activeGroupMeta[1], onGroupChange]);
  const proxyMode = String(value("proxy_mode") ?? "direct");
  const showConnectionFooter = proxyMode === "manual" || Object.keys(draft).length > 0;
  const siteOrder = (value("browse_site_order") as string[] | undefined) ?? [];

  return <main className="main preferences" hidden={!active}>
    <header className="page-header"><div><h1>{t("设置")}</h1><p role="status">{dirty ? t("设置有未保存的修改") : "Velour"}</p></div></header>
    <div className="settings-layout">
    <nav aria-label={t("设置分组")} className="tracking-tabs">
      {groups.map(([id, title, Icon]) => <Button key={id} aria-current={group === id ? "page" : undefined}
        disabled={busy} onClick={() => void change(id)}>
        <Icon size={15} aria-hidden="true" />
        <span>{t(title)}</span>
      </Button>)}
    </nav>
    <div className="settings-content">
    <div className="settings-scroll">
      <div className="settings-body-inner">
        {(onCloseError || (!prefs && feedback?.error)) && <div className="notice danger" role="alert">
          {onCloseError || feedback?.text}
          {onCloseError && <Button onClick={() => void reconnect()}>{t("重新连接")}</Button>}
          {!onCloseError && feedback?.error && !prefs && <Button onClick={() => void load()}>{t("重试读取")}</Button>}
        </div>}
        <div className="settings-group-head">
          <ActiveGroupIcon size={18} aria-hidden="true" />
          <h2>{t(activeGroupMeta[1])}</h2>
        </div>

      {group === "migration" ? <MigrationPanel profilePath={profilePath} language={language} /> :
      !prefs ? <p className="settings-note">{t(connected ? "正在读取设置…" : "正在等待下载服务…")}</p> : <>
        {group === "download" && <form className="settings-form" onSubmit={event => { event.preventDefault(); save(); }}>
          <fieldset disabled={disabled} className="settings-sections-stack">
            <SettingSection title={t("存储与并发")}>
              <SettingRow label={t("下载目录")} stacked>
                <input
                  className="v-input v-input-full"
                  aria-label={t("下载目录")}
                  type="text"
                  value={String(value("download_directory") ?? "")}
                  onChange={event => edit("download_directory", event.target.value)}
                />
                <Button type="button" onClick={() => void perform(async () => {
                  const path = await invoke<string | null>("choose_download_folder", { language });
                  if (path) edit("download_directory", path);
                })}><FolderOpen size={15} aria-hidden="true" /> {t("选择目录")}</Button>
              </SettingRow>
              <SettingRow
                label={t("最低剩余空间（GiB）")}
                help={help("发起任务前及下载过程中每秒都会检查目标磁盘可用空间，低于此值将自动暂停并提示；填 0 关闭检查。")}
              >
                {numberInput("minimum_free_gb", "最低剩余空间（GiB）", { min: 0, max: 1024, step: "any" })}
              </SettingRow>
              <SettingRow label={t("同时下载任务数")}>
                {numberInput("download_concurrency", "同时下载任务数", { min: 1, max: 32 })}
              </SettingRow>
            </SettingSection>

            <SettingSection title={t("画质与命名")}>
              <SettingRow label={t("默认画质")}>
                <select
                  className="v-select"
                  aria-label={t("默认画质")}
                  value={String(value("resolution") ?? "highest")}
                  onChange={event => saveInstant("resolution", event.target.value)}
                >
                  {choices([["highest", "最高"], ["lowest", "最低"], ...["1080", "720", "480", "360"].map(v => [v, v + "p"] as [string, string])])}
                </select>
              </SettingRow>
              <SettingRow label={t("命名方式")}>
                <SegmentedControl
                  label={t("命名方式")}
                  value={String(value("filename_mode") ?? "full-title")}
                  onChange={next => saveInstant("filename_mode", next)}
                  options={[
                    { value: "full-title", label: t("完整标题") },
                    { value: "code-only", label: t("作品编号") },
                  ]}
                />
              </SettingRow>
              <SettingRow
                label={t("文件名模板")}
                help={help("自定义保存的文件名格式，例如 {title}。留空时使用默认规则。")}
              >
                <input
                  className="v-input v-input-wide"
                  aria-label={t("文件名模板")}
                  type="text"
                  placeholder="{title}"
                  value={String(value("filename_template") ?? "")}
                  onChange={event => edit("filename_template", event.target.value)}
                />
              </SettingRow>
            </SettingSection>

            <SettingSection title={t("计划与剪贴板")}>
              <SettingRow
                label={t("计划开始时间（HH:MM，留空立即开始）")}
                help={help("按 24 小时制填写（如 22:30），新任务将等待到指定时间再开始下载；留空则立即开始。")}
              >
                <input
                  className="v-input v-input-num"
                  aria-label={t("计划开始时间（HH:MM，留空立即开始）")}
                  type="text"
                  placeholder="22:30"
                  value={String(value("download_schedule") ?? "")}
                  onChange={event => edit("download_schedule", event.target.value)}
                />
              </SettingRow>
              <SettingRow
                label={t("自动将复制的作品链接存入待下载")}
                help={help("在应用后台监测剪贴板中的受支持作品链接，并自动加入待下载队列。")}
              >
                <ToggleSwitch
                  label={t("自动将复制的作品链接存入待下载")}
                  checked={value("auto_collect_clipboard") === true}
                  onChange={checked => saveInstant("auto_collect_clipboard", checked)}
                />
              </SettingRow>
            </SettingSection>

            <details className="v-setting-details">
              <summary>
                <span>{t("线程、重试与速度限制")}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </summary>
              <div className="v-setting-details-body">
                <SettingRow label={t("每个视频的下载线程")}>
                  {numberInput("max_workers_per_video", "每个视频的下载线程", { min: 1, max: 16 })}
                </SettingRow>
                <SettingRow label={t("自动重试次数")}>
                  {numberInput("auto_retry_count", "自动重试次数", { min: 0, max: 10 })}
                </SettingRow>
                <SettingRow label={t("速度上限（MiB/s，0 为不限速）")}>
                  {numberInput("speed_limit_mbps", "速度上限（MiB/s，0 为不限速）", { min: 0, max: 10000, step: "any" })}
                </SettingRow>
                <SettingRow
                  label={t("低速重排阈值（KiB/s，0 为关闭）")}
                  help={help("下载速度持续低于该阈值时自动重新排队重试，填 0 关闭。")}
                >
                  {numberInput("slow_requeue_kbps", "低速重排阈值（KiB/s，0 为关闭）", { min: 0, max: 100000 })}
                </SettingRow>
              </div>
            </details>
          </fieldset>
          <footer className="settings-footer-bar">
            <Button type="button" disabled={!Object.keys(draft).length || disabled} onClick={() => setDraft({})}>
              {t("还原本组修改")}
            </Button>
            <Button className="primary" type="submit" disabled={!Object.keys(draft).length || disabled}>
              {t("保存本组设置")}
            </Button>
          </footer>
        </form>}

        {group === "connection" && <form className="settings-form" onSubmit={event => { event.preventDefault(); save(); }}>
          <fieldset disabled={disabled} className="settings-sections-stack">
            <SettingSection title={t("全局网络代理")}>
              <SettingRow
                label={t("代理模式")}
                help={help("所有站点共用此代理。TUN 由系统路由接管，通常可选直连。")}
              >
                <SegmentedControl
                  label={t("代理模式")}
                  value={proxyMode}
                  onChange={next => {
                    if (next === "manual") {
                      edit("proxy_mode", "manual");
                    } else {
                      setDraft(previous => {
                        const copy = { ...previous };
                        delete copy.proxy_mode;
                        delete copy.proxy_url;
                        return copy;
                      });
                      saveInstant("proxy_mode", next);
                    }
                  }}
                  options={[
                    { value: "direct", label: t("直连") },
                    { value: "system", label: t("跟随系统") },
                    { value: "manual", label: t("手动代理") },
                  ]}
                />
              </SettingRow>
              {tun && <SettingRow label={t("隧道网卡状态")}>
                <span className="v-status-pill" data-tone="ok" role="status">
                  {t("检测到活动的隧道网卡，具体路由取决于系统规则。")}
                </span>
              </SettingRow>}
              {proxyMode === "manual" && <SettingRow
                label={t("手动代理地址")}
                description={prefs.proxy_has_credentials && !proxyAddress ? t("已配置 {endpoint}", { endpoint: String(prefs.proxy_endpoint) }) : undefined}
                help={help("包含 @ 账号凭据时会自动切换为密码框掩码显示。")}
              >
                <input
                  className="v-input v-input-wide"
                  aria-label={t("手动代理地址")}
                  type={proxyAddress.includes("@") ? "password" : "text"}
                  autoComplete="off"
                  value={proxyAddress}
                  onChange={event => edit("proxy_url", event.target.value)}
                  placeholder={prefs.proxy_has_credentials ? t("已有凭据，留空保留") : "http://127.0.0.1:7890"}
                />
              </SettingRow>}
              <SettingRow label={t("系统代理检测")}>
                <Button type="button" onClick={() => void perform(async () => {
                  const detected = await invoke<boolean | null>("active_tun").catch(() => null);
                  setTun(detected);
                  const result = await request<{ status: string; endpoint: string }>("settings.system-proxy");
                  const msg = result.endpoint ? t("系统代理 {endpoint}", { endpoint: result.endpoint })
                    : detected && result.status === "disabled" ? t("未配置系统 HTTP 代理。TUN 不提供代理地址。")
                    : t(proxyStatusLabels[result.status] ?? "系统代理未返回可用地址（{status}）", { status: result.status });
                  toast(msg, "info");
                })}>{t("检测系统代理")}</Button>
              </SettingRow>
            </SettingSection>

            <SettingSection title={t("域名与凭据")}>
              <SettingRow label={t("按域名配置凭据与 User-Agent")}>
                <button type="button" className="v-nav-btn" onClick={() => void change("sites")}>
                  <span>{t("前往「站点访问」")}</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </SettingRow>
            </SettingSection>
          </fieldset>
          {showConnectionFooter && <footer className="settings-footer-bar">
            <Button type="button" disabled={!Object.keys(draft).length || disabled} onClick={() => setDraft({})}>
              {t("还原本组修改")}
            </Button>
            <Button className="primary" type="submit" disabled={!Object.keys(draft).length || disabled}>
              {t("保存本组设置")}
            </Button>
          </footer>}
        </form>}

        {group === "sites" && site && <form className="settings-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            if (badCookie || badUa) return;
            const saved = await request<Site>("settings.save-site", { values: { host: site.host, ua: trimmedUa, ...(credential ? { cookie: credential } : {}) } });
            setSite(saved); setAgent(saved.ua); setCookie("");
            void runSiteTest(saved.host);
          }, t("站点访问设置已保存，正在测试访问…"));
        }}>
          <fieldset disabled={disabled} className="settings-sections-stack">
            <SettingSection title={t("域名访问凭据")}>
              <div className="site-cred-summary" role="status">
                <span className="site-cred-pill" data-active={site.ua ? "true" : undefined}>
                  {t(site.ua ? "User-Agent：已配置" : "User-Agent：未配置")}
                </span>
                <span className="site-cred-pill" data-active={site.has_cookie ? "true" : undefined}>
                  {site.has_cookie
                    ? t("cf_clearance：已配置 · {preview}（{n} 字符）", {
                      preview: site.cookie_preview || "••••",
                      n: site.cookie_length ?? 0,
                    })
                    : t("cf_clearance：未配置")}
                </span>
              </div>
              <SettingRow
                label={t("站点")}
                description={t("仅为选中的域名设置浏览器标识和 Cookie。网络代理在「连接」中统一设置。")}
              >
                <select
                  className="v-select"
                  aria-label={t("站点访问域名")}
                  value={site.host}
                  onChange={event => {
                    const nextHost = event.target.value;
                    void (async () => {
                      if (!siteDirty || await confirm({
                        title: t("设置有未保存的修改"),
                        description: t("放弃尚未保存的站点设置？"),
                        confirmLabel: t("放弃修改"),
                        danger: true,
                      })) void loadSite(nextHost);
                    })();
                  }}
                >
                  {choices(site.available.map(host => [host, host]))}
                </select>
              </SettingRow>
              <SettingRow
                label={t("浏览器标识（User-Agent，可选）")}
                help={help("在已通过验证的浏览器按 F12 → 控制台输入 navigator.userAgent 回车，复制引号内整段字符串（也可在网络请求标头复制 user-agent）。")}
                description={badUa ? (
                  <span role="alert" style={{ color: "var(--warning)" }}>
                    {t("格式不正确：需为 8–512 位单行英文字符，不含引号或 user-agent: 前缀。示例：Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36")}
                  </span>
                ) : t("示例：Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36")}
                stacked
              >
                <input
                  className="v-input v-input-full"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={badUa}
                  aria-label={t("浏览器标识（User-Agent，可选）")}
                  value={agent}
                  placeholder="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
                  onChange={event => setAgent(event.target.value)}
                />
              </SettingRow>
              <SettingRow
                label="Cookie · cf_clearance"
                help={help("cf_clearance 为 HttpOnly Cookie，无法用 document.cookie 读取。请在已通过验证的浏览器按 F12 → 应用程序 → Cookie → 选择当前域名，双击复制 cf_clearance 的值（也可从网络请求标头 cookie 中提取）。")}
                description={trimmedCookie ? (
                  <span role="status" data-tone={badCookie ? "warn" : "ok"}
                    style={{ color: badCookie ? "var(--warning)" : "var(--success)" }}>
                    {t(badCookie
                      ? "格式不正确：请仅粘贴值本身（6–2048 位，不含空格、分号、引号或整段 Cookie）。示例：AbCdEf123456_xyz-789.012"
                      : "格式检查通过，点击保存后将自动测试访问。")}
                  </span>
                ) : site.has_cookie ? (
                  <span className="site-cred-saved" role="status">
                    {t("已保存：{preview}（{n} 字符）。留空保存会保留原值，填入新值可替换。", {
                      preview: site.cookie_preview || "••••",
                      n: site.cookie_length ?? 0,
                    })}
                  </span>
                ) : t("示例：AbCdEf123456_xyz-789.012（留空保存即不配置；若粘贴 cf_clearance=xxx 也会自动提取值）。")}
                stacked
              >
                <input
                  className="v-input v-input-full"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={badCookie}
                  aria-label={t("站点凭据")}
                  value={cookie}
                  placeholder={site.has_cookie
                    ? t("已保存 {preview}，输入新值可替换", { preview: site.cookie_preview || "••••" })
                    : "AbCdEf123456_xyz-789.012"}
                  onChange={event => setCookie(event.target.value)}
                />
              </SettingRow>
              {siteTest.status !== "idle" && (
                <div className="site-test-result" role="status"
                  data-state={siteTest.status === "testing" ? "testing" : siteTest.result?.ok ? "ok" : "error"}>
                  {siteTest.status === "testing" ? (
                    <span>{t("正在使用当前配置测试访问 {host}…", { host: site.host })}</span>
                  ) : siteTest.error ? (
                    <span>{t("访问测试失败：{error}", { error: siteTest.error })}</span>
                  ) : siteTest.result?.ok ? (
                    <span>{t("访问测试通过：{host} · HTTP {status} · {sec} 秒", {
                      host: siteTest.result.host,
                      status: siteTest.result.status,
                      sec: (siteTest.result.elapsed_ms / 1000).toFixed(2),
                    })}</span>
                  ) : (
                    <span>{t("访问测试未通过：{reason}", {
                      reason: t(siteTestReasonLabels[siteTest.result?.reason || ""] || "网络或站点响应异常"),
                    })}{siteTest.result?.status ? ` (HTTP ${siteTest.result.status})` : ""}</span>
                  )}
                </div>
              )}
            </SettingSection>
          </fieldset>
          <footer className="settings-footer-bar">
            <Button type="button" disabled={disabled || (!site.has_cookie && !site.ua)} onClick={() => {
              void (async () => {
                if (await confirm({
                  title: t("清除站点设置"),
                  description: t("清除该站点的访问配置？"),
                  confirmLabel: t("清除站点设置"),
                  danger: true,
                })) void perform(async () => {
                  const saved = await request<Site>("settings.save-site", { values: { host: site.host, clear: true } });
                  setSite(saved); setAgent(saved.ua); setCookie(""); setSiteTest({ status: "idle" });
                }, t("站点访问设置已清除。"));
              })();
            }}>{t("清除站点设置")}</Button>
            <Button type="button" disabled={disabled || siteTest.status === "testing" || siteDirty}
              onClick={() => void runSiteTest(site.host)}>{t("测试访问")}</Button>
            <Button className="primary" type="submit" disabled={disabled || !siteDirty || badCookie || badUa}>{t("保存站点设置")}</Button>
          </footer>
        </form>}

        {group === "discovery" && <fieldset disabled={disabled} className="settings-sections-stack">
          <SettingSection title={t("浏览与全选")}>
            <SettingRow label={t("发现页默认站点")}>
              <select
                className="v-select"
                aria-label={t("发现页默认站点")}
                value={String(value("browse_default_site") ?? "")}
                onChange={event => saveInstant("browse_default_site", event.target.value, "connection")}
              >
                {choices(siteOrder.map(site => [site, site]))}
              </select>
            </SettingRow>
            <SettingRow
              label={t("发现页全选时跳过下载过的作品")}
              help={help("在发现页点击全选时，自动跳过已存在于历史记录或下载队列的作品。")}
            >
              <ToggleSwitch
                label={t("发现页全选时跳过下载过的作品")}
                checked={value("select_skip_downloaded") === true}
                onChange={checked => saveInstant("select_skip_downloaded", checked, "tracking")}
              />
            </SettingRow>
            <SettingRow
              label={t("发现页全选时跳过黑名单作者的作品")}
              help={help("在发现页点击全选时，自动跳过已被加入黑名单创作者的作品。")}
            >
              <ToggleSwitch
                label={t("发现页全选时跳过黑名单作者的作品")}
                checked={value("select_skip_blacklist") === true}
                onChange={checked => saveInstant("select_skip_blacklist", checked, "tracking")}
              />
            </SettingRow>
            <SettingRow label={t("发现页修改名单后刷新当前页")}>
              <ToggleSwitch
                label={t("发现页修改名单后刷新当前页")}
                checked={value("browse_refresh_after_creator_edit") === true}
                onChange={checked => saveInstant("browse_refresh_after_creator_edit", checked, "tracking")}
              />
            </SettingRow>
          </SettingSection>

          <details className="v-setting-details">
            <summary>
              <span>{t("发现站点顺序")}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </summary>
            <div className="v-setting-details-body">
              {siteOrder.map((siteName, index, sites) => (
                <SettingRow key={siteName} label={siteName}>
                  {[-1, 1].map(direction => {
                    const targetIndex = index + direction;
                    const label = t(direction < 0 ? "上移" : "下移");
                    return <Button
                      key={direction}
                      type="button"
                      disabled={!sites[targetIndex]}
                      aria-label={siteName + " · " + label}
                      onClick={() => {
                        const next = [...sites];
                        [next[targetIndex], next[index]] = [next[index], next[targetIndex]];
                        saveInstant("browse_site_order", next, "connection");
                      }}
                    >{label}</Button>;
                  })}
                </SettingRow>
              ))}
            </div>
          </details>
        </fieldset>}

        {group === "tracking" && <fieldset disabled={disabled} className="settings-sections-stack">
          <SettingSection title={t("订阅检查与下载")}>
            <SettingRow label={t("下载方式")}>
              <SegmentedControl
                label={t("下载方式")}
                value={String(value("subscription_mode") ?? "confirm")}
                onChange={next => saveInstant("subscription_mode", next)}
                options={[
                  { value: "confirm", label: t("确认后下载") },
                  { value: "silent", label: t("静默自动下载") },
                  { value: "off", label: t("禁用订阅作品下载") },
                ]}
              />
            </SettingRow>
            <SettingRow label={t("打开应用时自动检查订阅")}>
              <ToggleSwitch
                label={t("打开应用时自动检查订阅")}
                checked={value("subscription_check_on_startup") === true}
                onChange={checked => saveInstant("subscription_check_on_startup", checked)}
              />
            </SettingRow>
            <SettingRow label={t("定时自动检查订阅")}>
              <select
                className="v-select"
                aria-label={t("定时自动检查订阅")}
                value={String(value("subscription_auto_check_minutes") ?? "0")}
                onChange={event => saveInstant("subscription_auto_check_minutes", event.target.value)}
              >
                {choices([
                  ["0", "关闭（仅手动）"], ["30", "每 30 分钟"], ["60", "每 1 小时"],
                  ["180", "每 3 小时"], ["360", "每 6 小时"], ["720", "每 12 小时"], ["1440", "每 24 小时"],
                ])}
              </select>
            </SettingRow>
          </SettingSection>

          <details className="v-setting-details">
            <summary>
              <span>{t("黑名单拦截范围")}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </summary>
            <div className="v-setting-details-body">
              <SettingRow label={t("在订阅下载时拦截黑名单作者")}>
                <ToggleSwitch
                  label={t("在订阅下载时拦截黑名单作者")}
                  checked={value("block_subscription") === true}
                  onChange={checked => saveInstant("block_subscription", checked)}
                />
              </SettingRow>
              <SettingRow label={t("在发现页下载时拦截黑名单作者")}>
                <ToggleSwitch
                  label={t("在发现页下载时拦截黑名单作者")}
                  checked={value("block_browse") === true}
                  onChange={checked => saveInstant("block_browse", checked)}
                />
              </SettingRow>
              <SettingRow label={t("发现页单个下载")} indent disabled={!value("block_browse")}>
                <ToggleSwitch
                  label={t("发现页单个下载")}
                  checked={value("block_browse_single") === true}
                  disabled={!value("block_browse")}
                  onChange={checked => saveInstant("block_browse_single", checked)}
                />
              </SettingRow>
              <SettingRow label={t("发现页批量下载")} indent disabled={!value("block_browse")}>
                <ToggleSwitch
                  label={t("发现页批量下载")}
                  checked={value("block_browse_batch") === true}
                  disabled={!value("block_browse")}
                  onChange={checked => saveInstant("block_browse_batch", checked)}
                />
              </SettingRow>
              <SettingRow label={t("手动输入链接")}>
                <ToggleSwitch
                  label={t("手动输入链接")}
                  checked={value("block_links") === true}
                  onChange={checked => saveInstant("block_links", checked)}
                />
              </SettingRow>
              <SettingRow label={t("从文件导入链接")}>
                <ToggleSwitch
                  label={t("从文件导入链接")}
                  checked={value("block_file_import") === true}
                  onChange={checked => saveInstant("block_file_import", checked)}
                />
              </SettingRow>
              <SettingRow label={t("剪贴板自动收集")}>
                <ToggleSwitch
                  label={t("剪贴板自动收集")}
                  checked={value("block_clipboard") === true}
                  onChange={checked => saveInstant("block_clipboard", checked)}
                />
              </SettingRow>
              <SettingRow label={t("重试任务")}>
                <ToggleSwitch
                  label={t("重试任务")}
                  checked={value("block_retry") === true}
                  onChange={checked => saveInstant("block_retry", checked)}
                />
              </SettingRow>
              <SettingRow label={t("继续已暂停任务")}>
                <ToggleSwitch
                  label={t("继续已暂停任务")}
                  checked={value("block_resume") === true}
                  onChange={checked => saveInstant("block_resume", checked)}
                />
              </SettingRow>
              <SettingRow
                label={t("无法识别创作者时")}
                help={help("当无法匹配作品的创作者信息时，选择先暂存待确认或弹窗询问。")}
              >
                <SegmentedControl
                  label={t("无法识别创作者时")}
                  value={String(value("unknown_artist") ?? "hold")}
                  onChange={next => saveInstant("unknown_artist", next)}
                  options={[
                    { value: "hold", label: t("暂不提交") },
                    { value: "ask", label: t("询问后提交") },
                  ]}
                />
              </SettingRow>
            </div>
          </details>
        </fieldset>}

        {group === "subtitles" && <div className="settings-sections-stack">
          <fieldset disabled={disabled} className="settings-sections-stack">
            <SettingSection title={t("字幕与语音识别")}>
              <SettingRow label={t("默认字幕")}>
                <select
                  className="v-select"
                  aria-label={t("默认字幕")}
                  value={String(value("subtitle_mode") ?? "none")}
                  onChange={event => saveInstant("subtitle_mode", event.target.value)}
                >
                  {choices([["none", "关闭"], ["ja", "日文"], ["en", "英文"], ["zh", "中文"], ["all", "全部"]])}
                </select>
              </SettingRow>
              <SettingRow
                label={t("识别质量")}
                help={help("更高的识别质量会占用更多计算资源并需要更长处理时间。")}
              >
                <SegmentedControl
                  label={t("识别质量")}
                  value={String(value("recognition_quality") ?? "auto")}
                  onChange={next => saveInstant("recognition_quality", next)}
                  options={[
                    { value: "auto", label: t("自动") },
                    { value: "quality", label: t("优先质量") },
                    { value: "balanced", label: t("平衡") },
                    { value: "fast", label: t("优先速度") },
                  ]}
                />
              </SettingRow>
            </SettingSection>
          </fieldset>

          {profile && <form className="settings-form" onSubmit={event => {
            event.preventDefault();
            void perform(async () => {
              const { api_key, ...other } = translationDraft;
              const saved = await request<Profile>("settings.save-translation", {
                values: { provider: profile.provider, ...other, ...(api_key ? { api_key } : {}) },
              });
              setProfile(saved); setTranslationDraft({ base_url: saved.base_url, model: saved.model, api_key: "" });
            }, t("翻译服务已保存。"));
          }}>
            <fieldset disabled={disabled} className="settings-sections-stack">
              <SettingSection title={t("翻译服务")}>
                <SettingRow label={t("服务提供方")}>
                  <select
                    className="v-select"
                    aria-label={t("翻译服务提供方")}
                    value={profile.provider}
                    onChange={event => {
                      const nextProvider = event.target.value;
                      void (async () => {
                        if (!profileDirty || await confirm({
                          title: t("设置有未保存的修改"),
                          description: t("放弃尚未保存的翻译设置？"),
                          confirmLabel: t("放弃修改"),
                          danger: true,
                        })) void loadProfile(nextProvider);
                      })();
                    }}
                  >
                    {choices(providers)}
                  </select>
                </SettingRow>
                {profile.provider !== "local" && <>
                  <SettingRow label={t("服务地址")}>
                    <input
                      className="v-input v-input-wide"
                      aria-label={t("翻译服务地址")}
                      value={translationDraft.base_url}
                      onChange={event => setTranslationDraft({ ...translationDraft, base_url: event.target.value })}
                    />
                  </SettingRow>
                  <SettingRow label={t("模型")}>
                    <input
                      className="v-input v-input-wide"
                      aria-label={t("翻译模型")}
                      value={translationDraft.model}
                      onChange={event => setTranslationDraft({ ...translationDraft, model: event.target.value })}
                    />
                  </SettingRow>
                  <SettingRow label={t("API 密钥")}>
                    <input
                      className="v-input v-input-wide"
                      aria-label={t("翻译 API 密钥")}
                      type="password"
                      placeholder={t(profile.key_source === "protected" ? "已保存，留空保留" : profile.key_source === "environment" ? "由环境变量提供" : "可留空")}
                      value={translationDraft.api_key}
                      onChange={event => setTranslationDraft({ ...translationDraft, api_key: event.target.value })}
                    />
                  </SettingRow>
                </>}
              </SettingSection>
            </fieldset>
            <footer className="settings-footer-bar">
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
              <Button className="primary" type="submit" disabled={disabled}>{t("使用并保存此服务")}</Button>
            </footer>
          </form>}
        </div>}

        {group === "appearance" && <fieldset disabled={disabled} className="settings-sections-stack">
          <SettingSection title={t("界面与主题")}>
            <SettingRow label={t("界面语言")}>
              <select
                className="v-select"
                aria-label={t("界面语言")}
                value={String(value("lang") ?? language)}
                onChange={event => saveInstant("lang", event.target.value)}
              >
                {choices(languages.map(([code, label]) => [code, label]))}
              </select>
            </SettingRow>
            <SettingRow label={t("主题")}>
              <SegmentedControl
                label={t("主题")}
                value={theme}
                onChange={next => saveInstant("theme", next)}
                options={[
                  { value: "system", label: t("跟随系统"), icon: <Monitor size={13} aria-hidden="true" /> },
                  { value: "light", label: t("浅色"), icon: <Sun size={13} aria-hidden="true" /> },
                  { value: "dark", label: t("深色"), icon: <Moon size={13} aria-hidden="true" /> },
                ]}
              />
            </SettingRow>
            <SettingRow
              label={t("界面密度")}
              help={help("紧凑模式缩小行距与边距，适合小窗口或同屏查看更多内容。")}
            >
              <SegmentedControl
                label={t("界面密度")}
                value={density}
                onChange={next => {
                  onDensity(next as Density);
                  toast(t("设置已保存。"));
                }}
                options={[
                  { value: "compact", label: t("紧凑") },
                  { value: "standard", label: t("标准") },
                ]}
              />
            </SettingRow>
          </SettingSection>

          <SettingSection title={t("数据与备份")}>
            <SettingRow
              label={t("数据目录")}
              description={profilePath ? <code className="v-code-pill">{profilePath}</code> : undefined}
            >
              <button type="button" className="v-nav-btn" onClick={() => void change("migration")}>
                <span>{t("前往「数据目录」")}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </SettingRow>
            <SettingRow label={t("配置与名单备份")}>
              <Button type="button" disabled={disabled} onClick={() => void perform(async () => {
                const result = await invoke<{ path: string; authors: number } | null>("export_backup", { language });
                if (result) {
                  toast(t("已导出配置备份到 {path}。", { path: result.path }));
                }
              })}>{t("导出配置备份")}</Button>
              <Button type="button" disabled={disabled} onClick={() => void perform(async () => {
                const result = await invoke<{ preferences: Prefs; authors: number } | null>("import_backup", { language });
                if (result) {
                  lastCommitted.current = result.preferences;
                  setPrefs(result.preferences);
                  setDraft({});
                  if (typeof result.preferences.theme === "string") onTheme(result.preferences.theme as Theme);
                  if (typeof result.preferences.lang === "string") onLanguage(languageOf(result.preferences.lang));
                  if (typeof result.preferences.close_to_tray === "boolean") onCloseToTray(result.preferences.close_to_tray);
                  if (typeof result.preferences.notify_on_tracking_new === "boolean") onNotifyTrackingNew(result.preferences.notify_on_tracking_new);
                  toast(t("已恢复配置与 {n} 位创作者记录。", { n: result.authors }));
                }
              })}>{t("导入配置备份")}</Button>
            </SettingRow>
          </SettingSection>
        </fieldset>}

        {group === "notifications" && <fieldset disabled={disabled} className="settings-sections-stack">
          <SettingSection title={t("托盘与提醒")}>
            <SettingRow
              label={t("关闭窗口时最小化到系统托盘")}
              help={help("开启后点击右上角关闭按钮会隐藏到系统托盘并保持后台运行。")}
            >
              <ToggleSwitch
                label={t("关闭窗口时最小化到系统托盘")}
                checked={value("close_to_tray") === true}
                onChange={checked => saveInstant("close_to_tray", checked)}
              />
            </SettingRow>
            <SettingRow label={t("下载完成时通知")}>
              <ToggleSwitch
                label={t("下载完成时通知")}
                checked={value("notify_on_complete") === true}
                onChange={checked => saveInstant("notify_on_complete", checked)}
              />
            </SettingRow>
            <SettingRow label={t("追踪发现新作品时通知")}>
              <ToggleSwitch
                label={t("追踪发现新作品时通知")}
                checked={value("notify_on_tracking_new") === true}
                onChange={checked => saveInstant("notify_on_tracking_new", checked)}
              />
            </SettingRow>
          </SettingSection>

          {value("notify_on_complete") === true && <SettingSection title={t("完成通知样式")}>
            <SettingRow label={t("完成通知样式")}>
              <SegmentedControl
                label={t("完成通知样式")}
                value={String(value("completion_notification_style") ?? "strip")}
                onChange={next => saveInstant("completion_notification_style", next)}
                options={[
                  { value: "strip", label: t("简洁提示") },
                  { value: "card", label: t("通知卡片") },
                  { value: "tasks", label: t("带任务入口的卡片") },
                ]}
              />
            </SettingRow>
            <SettingRow label={t("通知效果预览")}>
              <Button
                type="button"
                disabled={disabled}
                onClick={() => onCompletionPreview(String(value("completion_notification_style") ?? "strip"))}
              >
                {t("预览完成通知")}
              </Button>
            </SettingRow>
          </SettingSection>}
        </fieldset>}

        {group === "updates" && <fieldset disabled={disabled} className="settings-sections-stack">
          <SettingSection title={t("自动检查")}>
            <SettingRow
              label={t("禁用启动时自动检查更新和提示")}
              help={help("开启后启动时不会自动访问发布页检查新版本，仍可随时手动检查。")}
            >
              <ToggleSwitch
                label={t("禁用启动时自动检查更新和提示")}
                checked={value("disable_auto_update") === true}
                onChange={checked => saveInstant("disable_auto_update", checked)}
              />
            </SettingRow>
          </SettingSection>

          <SettingSection title={t("发布版本")}>
            <SettingRow label={t("当前版本")}>
              <span className="v-status-pill">{update?.version || "—"}</span>
            </SettingRow>
            <SettingRow
              label={t("更新状态")}
              description={<>
                <span role="status" style={{ display: "block" }}>
                  {update?.status === "available" ? (update.cancelled ? t("已取消下载。") : t("发现新版本 {version}", { version: update.latest ?? "" }))
                    : update?.status === "downloading" ? t("正在下载并验证 {version}…", { version: update.latest ?? "" })
                    : update?.status === "ready" ? t("{version} 已下载。安装前会校验发布签名。", { version: update.latest ?? "" })
                    : update?.status === "download_failed" ? update.error : t(updateLabels[update?.status ?? "idle"] ?? updateLabels.idle)}
                </span>
                {updateMode === "portable" && <span style={{ display: "block", marginTop: 4 }}>{t("免安装版请从发布页下载新版并解压到新目录。")}</span>}
                {updateMode === "unconfigured" && <span style={{ display: "block", marginTop: 4 }}>{t("当前构建未配置发布公钥，请从发布页获取新版。")}</span>}
              </>}
              stacked={update?.status === "downloading"}
            >
              {update?.status === "downloading" && <progress className="update-progress" aria-label={t("更新下载进度")}
                max={update.total || 1} value={update.done || 0} />}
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
            </SettingRow>
          </SettingSection>
        </fieldset>}
      </>}
      </div>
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

  return <section className="settings-sections-stack" aria-label={t("旧版 Browser 数据迁移")}>
    {busy && <p className="settings-note" role="status">{busy}</p>}
    {error && <p className="notice danger" role="alert">{error}</p>}
    {!status && !!error && <div><Button onClick={() => void run(t("正在读取迁移状态…"), load)}>{t("重试")}</Button></div>}

    {status && status.mode === "production" ? <>
      <SettingSection title={t("旧版 Browser 数据迁移")}>
        <SettingRow label={t("当前模式")}>
          <span className="v-status-pill" data-tone="ok">{t("正式数据目录")}</span>
        </SettingRow>
        <SettingRow label={t("数据兼容性")}>
          <span className="v-status-pill">{t("已直接兼容旧版 Browser")}</span>
        </SettingRow>
        {(status.dataDir || profilePath) && <SettingRow label={t("配置与队列目录")} stacked>
          <code className="v-code-pill">{status.dataDir || profilePath}</code>
        </SettingRow>}
        {status.subtitleDir && <SettingRow label={t("本地字幕工具目录")} stacked>
          <code className="v-code-pill">{status.subtitleDir}</code>
        </SettingRow>}
        <SettingRow
          label={t("目录说明")}
          description={t("当前版本直接读写系统数据目录中的下载队列、设置、站点凭据、订阅数据库与本地字幕模型，历史记录保持可操作状态。")}
        >
          <span />
        </SettingRow>
      </SettingSection>
    </> : status && <>
      <SettingSection title={t("旧版 Browser 数据迁移")}>
        <SettingRow label={t("当前使用")}>
          <span className="v-status-pill">{t(workspaceNames[status.current])}</span>
        </SettingRow>
        <SettingRow label={t("下次启动")}>
          <span className="v-status-pill">{t(workspaceNames[status.next])}</span>
        </SettingRow>
        {profilePath && <SettingRow label={t("数据目录")} stacked>
          <code className="v-code-pill">{profilePath}</code>
        </SettingRow>}
      </SettingSection>

      {!status.managed ? <SettingSection>
        <SettingRow label={t("此窗口从指定的数据目录启动。请从默认入口重新打开以切换配置。")}>
          <span />
        </SettingRow>
      </SettingSection> : status.ready ? <SettingSection title={t("迁移副本")}>
        {report && <SettingRow
          label={t("复制完成")}
          description={<span role="status">
            {t("复制完成。共 {tasks} 条任务记录、{drafts} 条发现草稿、{resume} 项任务的续传缓存。", {
              tasks: report.tasks, drafts: report.drafts, resume: report.resumeTasks,
            })}
            {report.subscriptions && <> {t("订阅库含 {authors} 位作者和 {works} 条作品记录。", {
              authors: report.authors, works: report.works,
            })}</>}
          </span>}
        >
          <span className="v-status-pill" data-tone="ok">{t("已就绪")}</span>
        </SettingRow>}
        {!!report?.missingPaths && <SettingRow
          label={t("{n} 个旧版下载目录无法访问，相关任务将使用新目录。", { n: report.missingPaths })}
        >
          <span />
        </SettingRow>}
        <SettingRow
          label={t("切换下次启动配置")}
          description={t("两个配置分别保存。切换后请关闭并重新打开预览。迁移副本首次使用时已关闭启动时订阅检查和更新检查，可在各自的设置页重新开启。")}
        >
          <Button disabled={!!busy || status.next === "migrated"} onClick={() => void run(t("正在保存启动选择…"), async () =>
            setStatus(await invoke<MigrationStatus>("migration_select", { migrated: true }))
          )}>{t("下次启动使用迁移副本")}</Button>
          <Button disabled={!!busy || status.next === "original"} onClick={() => void run(t("正在保存启动选择…"), async () =>
            setStatus(await invoke<MigrationStatus>("migration_select", { migrated: false }))
          )}>{t("下次启动使用原预览配置")}</Button>
        </SettingRow>
      </SettingSection> : <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        void run(t("正在复制并校验旧版数据…"), async () => {
          await invoke<MigrationReport>("migration_prepare", { queue: queue.trim(), includeCredentials: credentials });
          await load();
        });
      }}>
        <SettingSection title={t("创建迁移副本")}>
          <SettingRow
            label={t("旧版下载记录 CSV")}
            description={t("先关闭旧版 Browser。迁移会复制下载记录、发现草稿、订阅数据和可识别的续传缓存。未完成任务使用独立下载目录，旧版成品保留在原目录供查看。")}
            stacked
          >
            <input
              className="v-input v-input-full"
              aria-label={t("旧版下载记录 CSV")}
              value={queue}
              disabled={!!busy}
              onChange={event => setQueue(event.target.value)}
              required
            />
            <Button type="button" disabled={!!busy} onClick={() => void run(t("正在打开文件选择器…"), async () => {
              const path = await invoke<string | null>("choose_migration_queue", { language });
              if (path) setQueue(path);
            })}><FolderOpen size={15} aria-hidden="true" /> {t("选择 CSV")}</Button>
          </SettingRow>
          <SettingRow label={t("同时复制站点、代理和翻译凭据")}>
            <ToggleSwitch
              label={t("同时复制站点、代理和翻译凭据")}
              checked={credentials}
              disabled={!!busy}
              onChange={setCredentials}
            />
          </SettingRow>
        </SettingSection>
        <footer className="settings-footer-bar">
          <Button className="primary" type="submit" disabled={!!busy || !queue.trim()}>{t("创建迁移副本")}</Button>
        </footer>
      </form>}
    </>}
  </section>;
}
