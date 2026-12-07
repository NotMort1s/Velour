import { Button } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type Theme = "dark" | "light" | "system";
type PrefValue = string | number | boolean | string[];
type Prefs = Record<string, PrefValue>;
type Group = "download" | "connection" | "subtitles" | "appearance" | "notifications" | "updates";
type Profile = { provider: string; base_url: string; model: string; key_source: string };
type Site = { host: string; ua: string; has_cookie: boolean; available: string[] };
type Update = { status: string; version: string; latest?: string; automatic?: boolean };
type Feedback = { text: string; error?: boolean };

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method, params });
const groups: [Group, string][] = [
  ["download", "下载"], ["connection", "连接"], ["subtitles", "字幕"],
  ["appearance", "外观"], ["notifications", "通知"], ["updates", "更新"],
];
const choices = (values: [string, string][]) => values.map(([value, label]) => <option key={value} value={value}>{label}</option>);
const providers: [string, string][] = [
  ["local", "本地翻译"], ["openai", "OpenAI"], ["anthropic", "Anthropic"], ["gemini", "Gemini"], ["openai-compatible", "OpenAI 兼容服务"],
];
const numberFields = new Set(["minimum_free_gb", "download_concurrency", "max_workers_per_video",
  "slow_requeue_kbps", "auto_retry_count", "speed_limit_mbps"]);
const updateLabels: Record<string, string> = {
  idle: "尚未检查", checking: "正在检查发布版本…", disabled: "已按设置跳过启动检查",
  failed: "无法读取发布信息。请检查连接后重试。", current: "当前版本已是最新",
};

export function SettingsPanel({ active, connected, profilePath, theme, onTheme, onDirty, resetSignal, onUpdate, onCloseError, reconnect }:
  { active: boolean; connected: boolean; profilePath?: string; theme: Theme;
    onTheme: (theme: Theme) => void; onDirty: (dirty: boolean) => void; resetSignal: number;
    onUpdate: (version: string) => void; onCloseError: string; reconnect: () => Promise<void> }) {
  const [group, setGroup] = useState<Group>("download");
  const [prefs, setPrefs] = useState<Prefs>();
  const [draft, setDraft] = useState<Prefs>({});
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<Profile>();
  const [translationDraft, setTranslationDraft] = useState({ base_url: "", model: "", api_key: "" });
  const [site, setSite] = useState<Site>();
  const [cookie, setCookie] = useState("");
  const [agent, setAgent] = useState("");
  const [update, setUpdate] = useState<Update>();
  const startup = useRef(false);
  const readID = useRef(0);
  const checkedNotice = useRef("");

  const profileDirty = !!profile && (translationDraft.base_url !== profile.base_url
    || translationDraft.model !== profile.model || !!translationDraft.api_key);
  const siteDirty = !!site && (!!cookie || agent !== site.ua);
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
    if (update?.status !== "checking" || !connected) return;
    const timer = setTimeout(() => {
      void request<Update>("updates.status").then(setUpdate).catch(() => setUpdate({ status: "failed", version: "" }));
    }, 420);
    return () => clearTimeout(timer);
  }, [update, connected]);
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
      if (next === "connection") await loadSite("hanime1.me", read);
    } catch (error) {
      if (read === readID.current) setFeedback({ text: String(error), error: true });
    }
  }

  useEffect(() => {
    if (active && connected) void load();
  }, [active, connected]);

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

  function change(next: Group) {
    if (next === group || busy) return;
    if (dirty && !window.confirm("当前设置有未保存的修改。放弃修改并切换分组？")) return;
    if ("theme" in draft && typeof prefs?.theme === "string") onTheme(prefs.theme as Theme);
    setGroup(next);
    setDraft({}); setFeedback(undefined);
    setProfile(undefined); setSite(undefined); setCookie(""); setAgent("");
    void load(next);
  }

  function edit(key: string, value: PrefValue) {
    setDraft(previous => {
      const next = { ...previous, [key]: value };
      if (Object.is(value, prefs?.[key])) delete next[key];
      return next;
    });
  }

  function save() {
    void perform(async () => {
      const values = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, numberFields.has(key) ? Number(value) : value]));
      if (values.proxy_url === "" && prefs?.proxy_has_credentials) delete values.proxy_url;
      if (!Object.keys(values).length) { setDraft({}); return; }
      const saved = await request<Prefs>("settings.save", { group, values });
      setPrefs(saved); setDraft({});
      if (group === "appearance") onTheme(saved.theme as Theme);
    }, "设置已保存。");
  }

  const value = (key: string) => draft[key] ?? prefs?.[key];
  const textField = (key: string, name: string, type = "text", attrs: { min?: number; max?: number; step?: string; placeholder?: string } = {}) =>
    <label key={key} className="settings-field">{name}<input aria-label={name} type={type} required={type === "number"} {...attrs}
      value={String(value(key) ?? "")} onChange={event => edit(key, event.target.value)} /></label>;
  const selectField = (key: string, name: string, options: [string, string][]) =>
    <label key={key} className="settings-field">{name}<select aria-label={name} value={String(key === "theme" ? theme : value(key) ?? "")}
      onChange={event => { edit(key, event.target.value); if (key === "theme") onTheme(event.target.value as Theme); }}>
      {choices(options)}</select></label>;
  const toggle = (key: string, name: string) =>
    <label className="settings-toggle"><input type="checkbox" checked={value(key) === true}
      onChange={event => edit(key, event.target.checked)} />{name}</label>;
  const disabled = busy || !connected;

  return <main className="main preferences" hidden={!active}>
    <header className="page-header"><div><h1>设置</h1><p>UAV Browser</p></div></header>
    <nav aria-label="设置分组" className="tracking-tabs">
      {groups.map(([id, title]) => <Button key={id} aria-current={group === id ? "page" : undefined}
        disabled={busy} onClick={() => change(id)}>{title}</Button>)}
    </nav>
    {(onCloseError || feedback) && <div className={`notice ${onCloseError || feedback?.error ? "danger" : ""}`}
      role={onCloseError || feedback?.error ? "alert" : "status"}>
      {onCloseError || feedback?.text}
      {onCloseError && <Button onClick={() => void reconnect()}>重新连接</Button>}
      {!onCloseError && feedback?.error && !prefs && <Button onClick={() => void load()}>重试读取</Button>}
    </div>}
    <div className="settings-scroll">
      {!prefs ? <p>{connected ? "正在读取设置…" : "正在等待下载服务…"}</p> : <>
        <form className="settings-form" onSubmit={event => { event.preventDefault(); save(); }}>
          <fieldset disabled={disabled} className="settings-grid">
            {group === "download" && <>
              <div className="settings-directory">{textField("download_directory", "下载目录")}
                <Button type="button" onClick={() => void perform(async () => {
                  const path = await invoke<string | null>("choose_download_folder");
                  if (path) edit("download_directory", path);
                })}><FolderOpen size={16} /> 选择目录</Button></div>
              {textField("minimum_free_gb", "最低剩余空间（GiB）", "number", { min: 0, max: 1024, step: "any" })}
              {textField("download_concurrency", "同时下载任务数", "number", { min: 1, max: 32 })}
              {textField("max_workers_per_video", "每个视频的下载线程", "number", { min: 1, max: 16 })}
              {textField("auto_retry_count", "自动重试次数", "number", { min: 0, max: 10 })}
              {textField("speed_limit_mbps", "速度上限（MiB/s，0 为不限速）", "number", { min: 0, max: 10000, step: "any" })}
              {textField("slow_requeue_kbps", "低速重排阈值（KiB/s，0 为关闭）", "number", { min: 0, max: 100000 })}
              {selectField("resolution", "默认画质", [["highest", "最高"], ["lowest", "最低"], ...["1080", "720", "480", "360"].map(value => [value, value + "p"] as [string, string])])}
              {selectField("filename_mode", "命名方式", [["full-title", "完整标题"], ["code-only", "作品编号"]])}
              {textField("filename_template", "文件名模板", "text", { placeholder: "{title}" })}
              {textField("download_schedule", "计划开始时间（HH:MM，留空立即开始）", "text", { placeholder: "22:30" })}
            </>}
            {group === "connection" && <>
              {selectField("proxy_mode", "代理模式", [["direct", "直连"], ["system", "跟随系统"], ["manual", "手动代理"]])}
              {value("proxy_mode") === "manual" && textField("proxy_url", "手动代理地址", "password",
                { placeholder: prefs.proxy_has_credentials ? "已有凭据，留空保留" : "http://127.0.0.1:7890" })}
              {value("proxy_mode") === "manual" && !!prefs.proxy_endpoint && <p className="settings-note">已配置 {String(prefs.proxy_endpoint)}</p>}
              {selectField("browse_default_site", "发现页默认站点", (prefs.browse_site_order as string[]).map(site => [site, site]))}
              <Button type="button" onClick={() => void perform(async () => {
                const result = await request<{ status: string; endpoint: string }>("settings.system-proxy");
                setFeedback({ text: result.endpoint ? `系统代理 ${result.endpoint}` : `系统代理未返回可用地址（${result.status}）` });
              })}>检测系统代理</Button>
            </>}
            {group === "subtitles" && <>
              {selectField("subtitle_mode", "默认字幕", [["none", "关闭"], ["ja", "日文"], ["en", "英文"], ["zh", "中文"], ["all", "全部"]])}
              {selectField("recognition_quality", "识别质量", [["auto", "自动"], ["quality", "优先质量"], ["balanced", "平衡"], ["fast", "优先速度"]])}
            </>}
            {group === "appearance" && <>
              {selectField("theme", "主题", [["dark", "深色"], ["light", "浅色"], ["system", "跟随系统"]])}
              <label className="settings-field">预览数据目录<code>{profilePath}</code></label>
            </>}
            {group === "notifications" && toggle("notify_on_complete", "下载完成时在应用内提示")}
            {group === "updates" && toggle("disable_auto_update", "禁用启动时自动检查更新和提示")}
          </fieldset>
          <footer className="actions">
            <Button type="button" disabled={!Object.keys(draft).length || disabled} onClick={() => {
              if ("theme" in draft) onTheme(prefs.theme as Theme);
              setDraft({});
            }}>还原本组修改</Button>
            <Button className="primary" type="submit" disabled={!Object.keys(draft).length || disabled}>保存本组设置</Button>
          </footer>
        </form>
        {group === "connection" && site && <form className="settings-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            const saved = await request<Site>("settings.save-site", { values: { host: site.host, ua: agent, ...(cookie ? { cookie } : {}) } });
            setSite(saved); setAgent(saved.ua); setCookie("");
          }, "站点访问设置已保存。");
        }}>
          <h2>站点访问</h2>
          <fieldset disabled={disabled} className="settings-grid">
            <label className="settings-field">站点<select aria-label="站点访问域名" value={site.host} onChange={event => {
              if (!siteDirty || window.confirm("放弃尚未保存的站点设置？")) void loadSite(event.target.value);
            }}>{choices(site.available.map(host => [host, host]))}</select></label>
            <label className="settings-field">用户代理<input aria-label="站点用户代理" value={agent} onChange={event => setAgent(event.target.value)} /></label>
            <label className="settings-field">站点凭据<input type="password" aria-label="站点凭据" value={cookie}
              placeholder={site.has_cookie ? "已保存，留空保留" : "可留空"} onChange={event => setCookie(event.target.value)} /></label>
          </fieldset>
          <footer className="actions"><Button type="button" disabled={disabled || (!site.has_cookie && !site.ua)} onClick={() => {
            if (window.confirm("清除该站点的访问配置？")) void perform(async () => {
              const saved = await request<Site>("settings.save-site", { values: { host: site.host, clear: true } });
              setSite(saved); setAgent(saved.ua); setCookie("");
            }, "站点访问设置已清除。");
          }}>清除站点设置</Button><Button type="submit" disabled={disabled || !siteDirty}>保存站点设置</Button></footer>
        </form>}
        {group === "subtitles" && profile && <form className="settings-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            const { api_key, ...other } = translationDraft;
            const saved = await request<Profile>("settings.save-translation", {
              values: { provider: profile.provider, ...other, ...(api_key ? { api_key } : {}) },
            });
            setProfile(saved); setTranslationDraft({ base_url: saved.base_url, model: saved.model, api_key: "" });
          }, "翻译服务已保存。");
        }}>
          <h2>翻译服务</h2>
          <fieldset className="settings-grid" disabled={disabled}>
            <label className="settings-field">服务提供方<select aria-label="翻译服务提供方" value={profile.provider} onChange={event => {
              if (!profileDirty || window.confirm("放弃尚未保存的翻译设置？")) void loadProfile(event.target.value);
            }}>{choices(providers)}</select></label>
            {profile.provider !== "local" && <>
              <label className="settings-field">服务地址<input aria-label="翻译服务地址" value={translationDraft.base_url} onChange={event => setTranslationDraft({ ...translationDraft, base_url: event.target.value })} /></label>
              <label className="settings-field">模型<input aria-label="翻译模型" value={translationDraft.model} onChange={event => setTranslationDraft({ ...translationDraft, model: event.target.value })} /></label>
              <label className="settings-field">API 密钥<input aria-label="翻译 API 密钥" type="password" placeholder={profile.key_source === "protected" ? "已保存，留空保留" : profile.key_source === "environment" ? "由环境变量提供" : "可留空"}
                value={translationDraft.api_key} onChange={event => setTranslationDraft({ ...translationDraft, api_key: event.target.value })} /></label>
            </>}
          </fieldset>
          <footer className="actions">
            {profile.key_source === "protected" && <Button type="button" disabled={disabled} onClick={() => {
              if (!window.confirm("清除已保存的翻译密钥？")) return;
              void perform(async () => {
                const saved = await request<Profile>("settings.save-translation", { values: {
                  provider: profile.provider, base_url: profile.base_url, model: profile.model, clear_key: true,
                } });
                setProfile(saved); setTranslationDraft({ base_url: saved.base_url, model: saved.model, api_key: "" });
              }, "翻译密钥已清除。");
            }}>清除已存密钥</Button>}
            <Button type="submit" disabled={disabled}>使用并保存此服务</Button>
          </footer>
        </form>}
        {group === "updates" && <section className="settings-form">
          <h2>发布版本</h2>
          <p>当前版本 {update?.version || "—"}</p>
          <p role="status">{update?.status === "available" ? `发现发布版本 ${update.latest}` : updateLabels[update?.status ?? "idle"]}</p>
          <p className="settings-note">SpaceUI 预览可查看发布信息，安装更新仍需手动选择对应安装包。</p>
          <div className="actions">
            <Button disabled={disabled || update?.status === "checking"} onClick={() => void perform(async () =>
              setUpdate(await request<Update>("updates.check")))}>手动检查</Button>
            <Button disabled={disabled} onClick={() => void perform(async () => { await request("updates.open"); })}>打开发布页</Button>
          </div>
        </section>}
      </>}
    </div>
  </main>;
}
