import { Button, SearchInput } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { Ban, CheckCircle2, CircleHelp, EyeOff, FolderSearch, Play, RefreshCw, Settings2, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { translator, type Language } from "./locale";
import { trackingLabels } from "./tracking-locale";
import { ToggleSwitch } from "./ui/primitives";

type Author = { id: string; name: string; list: "white" | "black" | "ignore"; paused: number; baselined: number; scan_page?: number; error_code?: string; http_status?: number };
type Work = { url: string; author_id: string; author: string; title: string; state: string; ready: boolean; known: boolean; local?: boolean; error_code?: string; job_url: string };
type Candidate = { membership?: string; candidate: string; artist?: string; artist_source?: string; file?: string; files?: string[]; title?: string; url?: string; reason?: string };
type Step = { phase?: string; name?: string; done?: number; total?: number; page?: number; complete?: number; failed?: number; partial?: number; deferred?: number; skipped?: number; ignored?: number; error_code?: string; http_status?: number };
type Settings = { subscription_check_on_startup: boolean; subscription_auto_check_minutes?: number; subscription_mode: "confirm" | "silent" | "off"; select_skip_downloaded: boolean; select_skip_blacklist: boolean; block_browse: boolean; block_subscription: boolean; browse_refresh_after_creator_edit: boolean };
type View = { cursor: string; operation: string; busy: boolean; transferring: boolean; cancelling: boolean; error: string; progress: Step; authorProgress: Record<string, Step>;
  transferId?: number; transferOutcome?: string; transferError?: string; transferCancelling?: boolean;
  outcome: string;
  retryWait: number;
  nextAutoCheckAt?: number | null;
  authors: Author[]; updates: Work[]; review: Candidate[]; settings: Settings; destination: string; scanDirectory: string;
  receipt: { requested?: number; added?: number; duplicates?: number; started?: number; job_urls?: Record<string, string>; skipped?: Record<string, string> } };
type Tab = "works" | "white" | "black" | "ignore" | "review";

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method: `tracking.${method}`, params });
const stages: Record<string, string> = {
  startup: "读取追踪记录", check: "检查订阅", membership: "更新作者名单", identify: "识别创作者",
  scan: "本地识别", settings: "保存追踪设置", queued: "等待检查", profiles: "检查作者",
  preparing: "建立基线", checking: "检查作品", verifying: "核对新作品", queueing: "提交下载任务",
  complete: "检查完成", failed: "检查失败", partial: "部分完成", deferred: "站点限流，等待重试",
  listing: "查找本地文件", credits: "核对创作者", titles: "检索作品标题",
};
const reasons: Record<string, string> = {
  rate_limited: "站点限流", scan_limited: "站点限流", timeout: "请求超时", unavailable: "未发现可用资源",
  network: "连接失败", lookup_failed: "查询失败", unknown_creator: "创作者待确认",
  ambiguous: "存在多个候选作品", local_linked: "已关联本地文件", subscription_ineligible: "作者或作品状态已变化",
  not_found: "未匹配到作品", dispatch_paused: "下载队列已暂停", queue_capacity: "下载队列已满",
  no_match: "未匹配到作品", changed: "文件内容已变化", blocked: "站点拒绝访问",
  request_timeout: "请求超时", network_error: "连接失败", page_invalid: "站点页面无法识别",
  database_error: "无法读取或写入追踪记录", legacy_blocked: "站点拒绝访问", check_error: "检查失败",
  cloudflare: "站点要求浏览器验证", forbidden: "站点拒绝访问",
};
const stateLabels: Record<string, string> = {
  handed: "已有任务", baseline: "历史作品", pending: "新作品", ignored: "已忽略", intent: "已提交待确认",
};
const keyFor = (work: Work) => `${work.author_id}|${work.url}`;
const canReview = (row: Candidate) => !!(row.artist && row.artist_source);

export function Tracking({ language, active, connected, error, reconnect, refreshTasks, onPending, onNewWorks, queueRows, paused, onTasks, onSettings,
  creatorTarget, onCreatorTargetUsed }:
  { language: Language; active: boolean; connected: boolean; error: string; reconnect: () => Promise<void>;
    refreshTasks: () => Promise<void>; onPending: (count: number) => void; onNewWorks?: (count: number) => void;
    paused: boolean; onSettings: () => void; onTasks: (ids?: string[]) => void; queueRows: { id: string; url: string; workKey: string }[]; creatorTarget?: string; onCreatorTargetUsed: () => void }) {
  const t = translator(language, trackingLabels);
  const reasonText = (code: string) => t(reasons[code.split(":")[0]] || "暂未处理");
  const [view, setView] = useState<View>();
  const [tab, setTab] = useState<Tab>("works");
  const [filter, setFilter] = useState("pending");
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [selection, setSelection] = useState(new Set<string>());
  const [selectedAuthors, setSelectedAuthors] = useState(new Set<string>());
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [candidates, setCandidates] = useState(new Set<string>());
  const [directory, setDirectory] = useState("");
  const directoryEdited = useRef(false);
  const [link, setLink] = useState("");
  const authorLinkInput = useRef<HTMLInputElement>(null);
  const [reviewFilter, setReviewFilter] = useState<"confirmed" | "unresolved">("confirmed");
  const [reviewSearch, setReviewSearch] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [resolve, setResolve] = useState<Candidate>();
  const [matchLink, setMatchLink] = useState("");
  const [clearList, setClearList] = useState<"white" | "black" | "ignore">();
  const [confirmWork, setConfirmWork] = useState<Work>();
  const [assignedAuthor, setAssignedAuthor] = useState("");
  const cursor = useRef<string | undefined>(undefined);
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const help = useRef<HTMLDialogElement>(null);
  const clear = useRef<HTMLDialogElement>(null);
  const merge = useRef<HTMLDialogElement>(null);
  const assign = useRef<HTMLDialogElement>(null);

  const queue = useMemo(() => {
    const index = new Map<string, string>();
    for (const row of queueRows) {
      if (row.url) index.set(row.url, row.id);
      if (row.workKey) index.set(row.workKey, row.id);
    }
    return index;
  }, [queueRows]);
  const batchIds = [...new Set(Object.values(view?.receipt.job_urls ?? {}).flatMap(url => queue.get(url) ?? []))];
  const already = (row: Work) => row.state === "handed" || queue.has(row.job_url || row.url);
  const downloadable = (row: Work) => row.ready && !row.local && !already(row) && row.state !== "ignored";
  const updates = view?.updates;
  const mode = view?.settings.subscription_mode;

  const seenPending = useRef<Set<string> | null>(null);
  useEffect(() => {
    const readyPending = (updates ?? []).filter(row => row.state === "pending" && downloadable(row));
    onPending(mode === "confirm" ? readyPending.length : 0);
    if (!updates) return;
    const keys = new Set(readyPending.map(keyFor));
    if (seenPending.current === null) {
      seenPending.current = keys;
      return;
    }
    let added = 0;
    for (const key of keys) {
      if (!seenPending.current.has(key)) added += 1;
    }
    seenPending.current = keys;
    if (added > 0 && onNewWorks) onNewWorks(added);
  }, [updates, queue, mode]);

  useEffect(() => {
    if (!connected) {
      cursor.current = undefined;
      return;
    }
    let running = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await request<View | { cursor: string }>("status", { cursor: cursor.current });
        if (!running) return;
        cursor.current = value.cursor;
        if ("authors" in value) {
          setView(value);
          if (!directoryEdited.current) setDirectory(value.scanDirectory);
        }
      } catch (problem) {
        if (running && active) setMessage(String(problem));
      } finally {
        if (running) timer = setTimeout(poll, active ? 450 : 1300);
      }
    };
    void poll();
    return () => { running = false; clearTimeout(timer); };
  }, [connected, active]);

  useEffect(() => {
    if (active && connected) void request("refresh").catch(problem => setMessage(String(problem)));
  }, [active, connected]);
  useEffect(() => {
    if (!active || !creatorTarget) return;
    setTab("review");
    setLink(creatorTarget);
    onCreatorTargetUsed();
    requestAnimationFrame(() => authorLinkInput.current?.focus());
  }, [active, creatorTarget, onCreatorTargetUsed]);
  const handed = JSON.stringify(view?.receipt.job_urls ?? null);
  useEffect(() => {
    if (!view?.receipt.job_urls) return;
    const completed = view.receipt.job_urls;
    setSelection(previous => new Set([...previous].filter(key => !(key.split("|", 2)[1] in completed))));
    void refreshTasks().catch(() => {});
  }, [handed, view?.transferId]);

  async function command(method: string, params = {}) {
    if (!connected || sending.current) return;
    sending.current = true;
    setPending(true);
    setMessage("");
    try {
      await request(method, params);
      cursor.current = undefined;
    } catch (problem) {
      setMessage(String(problem));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const works = useMemo(() => (updates ?? []).filter(row => {
    if (row.state === "baseline" && !backfill) return false;
    if (filter === "pending" && (!["pending", "intent", "baseline"].includes(row.state) || already(row) || row.local)) return false;
    if (filter === "ready" && !downloadable(row)) return false;
    if (filter === "queue" && !already(row) && !row.local) return false;
    if (filter === "ignored" && row.state !== "ignored") return false;
    return `${row.title} ${row.author}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  }), [updates, queue, filter, backfill, query]);
  const pageSize = 60;
  const pages = Math.ceil(works.length / pageSize);
  const current = Math.max(0, Math.min(page, pages - 1));
  const first = current * pageSize;
  const incomplete = (view?.authors ?? []).filter(row => {
    if (row.list !== "white" || row.paused) return false;
    const phase = view?.authorProgress[row.id]?.phase;
    return phase !== "complete" && (["failed", "partial", "deferred"].includes(phase ?? "")
      || !row.baselined || (row.scan_page ?? 0) > 1 || !!row.error_code);
  });
  const authors = (tab === "white" && incompleteOnly ? incomplete : view?.authors ?? []).filter(row => row.list === tab
    && row.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selectable = works.filter(downloadable);
  const pageWorks = works.slice(first, first + pageSize);
  const pageSelectable = pageWorks.filter(downloadable);
  const allPageSelected = pageSelectable.length > 0 && pageSelectable.every(row => selection.has(keyFor(row)));
  const picked = selectable.filter(row => selection.has(keyFor(row)));
  const pickedAuthors = authors.filter(row => selectedAuthors.has(row.id));
  const allAuthorsSelected = authors.length > 0 && pickedAuthors.length === authors.length;
  const review = view?.review ?? [];
  const confirmed = review.filter(canReview);
  const unresolved = review.filter(row => !canReview(row));
  const reviewTerm = reviewSearch.trim().toLocaleLowerCase();
  const matchesReview = (row: Candidate) => !reviewTerm || [row.artist, row.file, row.title, row.url, ...(row.files ?? [])]
    .some(value => value?.toLocaleLowerCase().includes(reviewTerm));
  const visibleConfirmed = confirmed.filter(matchesReview);
  const visibleUnresolved = unresolved.filter(matchesReview);
  const showConfirmed = !!confirmed.length && (reviewFilter === "confirmed" || !unresolved.length);
  const eligible = visibleConfirmed.filter(row => !row.membership);
  const reviewPicked = eligible.filter(row => !choices[row.candidate] && candidates.has(row.candidate));
  const decisions = Object.fromEntries(eligible.filter(row => choices[row.candidate])
    .map(row => [row.candidate, choices[row.candidate]]));
  function resetReview() {
    setChoices({});
    setCandidates(new Set());
    setReviewSearch("");
    setReviewFilter("confirmed");
  }
  async function chooseDirectory() {
    try {
      const folder = await invoke<string | null>("choose_download_folder", { language });
      if (folder) {
        directoryEdited.current = true;
        setDirectory(folder);
      }
    } catch (problem) {
      setMessage(String(problem));
    }
  }
  const locked = !connected || pending || !!view?.busy;
  const submitLocked = !picked.length || picked.length > 1000 || !connected || pending || view?.transferring || mode === "off";
  const state = view?.progress ?? {};

  function toggle(selection: Set<string>, key: string, checked: boolean) {
    const next = new Set(selection);
    if (checked) next.add(key); else next.delete(key);
    return next;
  }

  function workAction(method: string, selected: Work[], extra = {}) {
    return command(method, { ...extra, works: selected.map(row => ({ url: row.url, author: row.author_id })) });
  }

  const autoMinutes = Number(view?.settings.subscription_auto_check_minutes ?? 0);
  const nextAutoLabel = useMemo(() => {
    if (!autoMinutes || !view?.nextAutoCheckAt) return "";
    const next = new Date(view.nextAutoCheckAt * 1000);
    const hh = String(next.getHours()).padStart(2, "0");
    const mm = String(next.getMinutes()).padStart(2, "0");
    const interval = autoMinutes >= 60 ? `${autoMinutes / 60}h` : `${autoMinutes}m`;
    return `${interval} · ${hh}:${mm}`;
  }, [autoMinutes, view?.nextAutoCheckAt]);

  const hasDock = (tab === "works" && picked.length > 0)
    || ((tab === "white" || tab === "black" || tab === "ignore") && pickedAuthors.length > 0);
  const trackingTabs = [
    ["works", "新作品", Sparkles],
    ["white", "白名单", CheckCircle2],
    ["black", "黑名单", Ban],
    ["ignore", "已忽略", EyeOff],
    ["review", "本地识别", FolderSearch],
  ] as const;

  return <main className="main tracking" hidden={!active}>
    <header className="page-header">
      <div><h1>{t("追踪")}</h1><p>{t("Hanime1 创作者订阅")}{nextAutoLabel ? ` · ${t("定时查新")} ${nextAutoLabel}` : ""}</p></div>
      <div className="actions">
        <Button onClick={() => help.current?.showModal()}><CircleHelp size={16} /> {t("使用说明")}</Button>
        <Button className="primary" disabled={locked} onClick={() => void command("check")}><RefreshCw size={16} /> {t("检查全部")}</Button>
      </div>
    </header>
    <nav className="tracking-tabs" aria-label={t("追踪视图")}>
      <div className="v-seg">
        {trackingTabs.map(([id, name, Icon]) =>
          <Button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); if (query) setSelection(new Set()); setSelectedAuthors(new Set()); setQuery(""); setPage(0); }}>
            <Icon size={14} aria-hidden="true" />
            <span>{t(name)}</span>
            {(id === "white" || id === "black" || id === "ignore") && view && <span className="task-group-count">{view.authors.filter(row => row.list === id).length}</span>}
          </Button>)}
      </div>
      <Button className="tracking-settings-btn" onClick={onSettings}><Settings2 size={14} aria-hidden="true" /> {t("追踪设置")}</Button>
    </nav>
    {(error || view?.error || message) && <div className="notice danger" role="alert">{error || view?.error || message}
      {error && <Button onClick={() => void reconnect()}>{t("重新连接")}</Button>}
    </div>}
    {view?.transferring && <div className="notice" role="status">
      <span>{t(view.transferCancelling ? "正在取消下载提交…" : "正在提交订阅下载…")}</span>
      <Button disabled={pending || view.transferCancelling} onClick={() => void command("cancel", { transfer: true })}>
        {t("取消提交")}</Button>
    </div>}
    {view?.transferError && <div className="notice danger" role="alert">{view.transferError}</div>}
    {view?.transferOutcome === "cancelled" && <div className="notice" role="status">
      {t("已停止提交，先前已加入队列的任务仍保留。")}
    </div>}
    {(view?.busy || state.phase || view?.outcome === "cancelled") && <div className="notice tracking-progress" role="status">
      <span>{t(view?.cancelling ? "正在取消…" : view?.outcome === "cancelled" ? "操作已取消"
          : stages[state.phase ?? ""] || stages[view?.operation ?? ""] || "操作进行中")}
        {state.total !== undefined && ` · ${state.done ?? 0}/${state.total}`}
        {state.complete !== undefined && <> · {t("完成 {done}，部分完成 {partial}，失败 {failed}，限流 {deferred}", {
          done: state.complete, partial: state.partial ?? 0, failed: state.failed ?? 0, deferred: state.deferred ?? 0,
        })}</>}
        {state.skipped !== undefined && <> · {t("已记录跳过 {skipped}，忽略 {ignored}", { skipped: state.skipped, ignored: state.ignored ?? 0 })}</>}
      </span>
      {!!state.total && <progress max={state.total} value={state.done ?? 0} aria-label={t("追踪进度")} />}
      {view?.busy && <Button disabled={view.cancelling} onClick={() => void command("cancel")}>{t("取消当前操作")}</Button>}
    </div>}
    {!!view?.retryWait && <div className="notice" role="status">{t("站点限流，距离下一次请求约 {n} 秒。", { n: view.retryWait })}</div>}
    <div className="tracking-stage" data-has-selection={hasDock ? "true" : undefined}>
    <div className="tracking-scroll">
      {tab === "works" && <>
        <div className="tracking-tools">
          <SearchInput aria-keyshortcuts="Control+F" aria-label={t("搜索订阅作品")} placeholder={t("搜索作品或作者")} value={query} onChange={event => { setPage(0); setSelection(new Set()); setQuery(event.target.value); }} />
          <select className="v-select" aria-label={t("作品状态")} value={filter} onChange={event => { setPage(0); setSelection(new Set()); setFilter(event.target.value); }}>
            <option value="pending">{t("未处理")}</option><option value="ready">{t("可下载")}</option><option value="queue">{t("已有任务或本地文件")}</option>
            <option value="ignored">{t("已忽略")}</option><option value="all">{t("全部")}</option>
          </select>
          <span className="tracking-toggle-pill">
            <ToggleSwitch label={t("包含历史作品")} checked={backfill} onChange={checked => {
              setBackfill(checked); setPage(0); setSelection(new Set());
            }} />
            <span>{t("包含历史作品")}</span>
          </span>
          <Button onClick={() => onTasks()}>{t("查看订阅任务")}</Button>
          <Button disabled={locked} onClick={() => void command("check", { retry: true })}>{t("重试失败检查")}</Button>
        </div>
        <div className="tracking-tools">
          <Button disabled={!pageSelectable.length} aria-pressed={allPageSelected} onClick={() => {
            const next = new Set(selection);
            if (allPageSelected) {
              pageSelectable.forEach(row => next.delete(keyFor(row)));
            } else {
              for (const row of pageSelectable) {
                if (next.size >= 1000) break;
                next.add(keyFor(row));
              }
            }
            setSelection(next);
          }}>{t(allPageSelected ? "取消全选本页" : "全选本页")}</Button>
          <Button disabled={!selectable.length} onClick={() => setSelection(new Set(selectable.slice(0, 1000).map(keyFor)))}>
            {t(selectable.length > 1000 ? "全选前 1000 项" : "全选全部可下载")}</Button>
          <span className="tracking-destination" title={view?.destination}>{t("下载目录")} · {view?.destination}</span>
          {mode === "off" && <span className="v-status-pill" data-tone="warn">{t("禁用订阅作品下载")}</span>}
          {pages > 1 && <>
            <Button disabled={!current} onClick={() => setPage(current - 1)}>{t("上一页")}</Button>
            <span role="status">{current + 1} / {pages} · {works.length}</span>
            <Button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>{t("下一页")}</Button>
          </>}
        </div>
        {view?.receipt.requested !== undefined && <div className="notice tracking-inline-notice" role="status">
          {t("已请求 {asked} 项，新增 {added}，已有 {duplicate}，开始 {started}。", {
            asked: view.receipt.requested, added: view.receipt.added ?? 0,
            duplicate: view.receipt.duplicates ?? 0, started: view.receipt.started ?? 0,
          })}
          {!!Object.keys(view.receipt.skipped ?? {}).length && <details>
            <summary>{t("已跳过")} ({Object.keys(view.receipt.skipped ?? {}).length})</summary>
            <ul>{Object.entries(view.receipt.skipped ?? {}).map(([url, code]) =>
              <li key={url}>{updates?.find(row => row.url === url)?.title || url} · {reasonText(code)} ({code.split(":")[0]})</li>
            )}</ul>
          </details>}
          {!!batchIds.length && <Button onClick={() => onTasks(batchIds)}>{t("查看本批任务")}</Button>}
        </div>}
        {works.length > 0 ? <div className="v-setting-card tracking-card"><ul className="tracking-list" aria-label={t("订阅作品")}>{works.slice(first, first + pageSize).map(row => {
          const task = queue.get(row.job_url || row.url);
          const key = keyFor(row);
          const cause = view?.receipt.skipped?.[row.url] || row.error_code;
          const badgeTone = cause && !row.local && !already(row) ? "error"
            : row.local || already(row) ? "ok"
            : row.ready ? "active"
            : row.state === "ignored" ? "muted" : "default";
          return <li key={key}>
            <input type="checkbox" aria-label={t("选择 {title}", { title: row.title })} disabled={!downloadable(row)}
              checked={selection.has(key) && downloadable(row)} onChange={event => setSelection(toggle(selection, key, event.target.checked))} />
            <div className="tracking-description"><strong>{row.title}</strong><small>{row.author}</small></div>
            <span className="task-status-badge" data-tone={badgeTone}>{cause && !row.local && !already(row) ? reasonText(cause)
              : t(row.local ? "已有本地文件" : already(row) ? "已有任务" : row.ready ? "可下载" : stateLabels[row.state] || "待核对")}</span>
            {task && <Button onClick={() => onTasks([task])}>{t("查看任务")}</Button>}
            {!already(row) && <div className="actions">
              {!row.known && row.state === "pending" && <Button disabled={locked} onClick={() => {
                setConfirmWork(row); setAssignedAuthor(""); assign.current?.showModal();
              }}>{t("确认创作者")}</Button>}
              <Button disabled={locked} onClick={() => void workAction("ignore", [row], { value: row.state !== "ignored" })}>
                {t(row.state === "ignored" ? "恢复追踪" : "忽略")}</Button>
            </div>}
          </li>;
        })}</ul></div> : <p className="tracking-empty">{t("当前筛选中没有作品。")}</p>}
      </>}
      {(tab === "white" || tab === "black" || tab === "ignore") && <>
        {tab === "ignore" && <p className="tracking-hint">{t("已忽略的作者不会检查新作品，也不会拦截下载，但在本地识别时会自动跳过。如需重新识别，请点击「彻底移除」。")}</p>}
        <div className="tracking-tools">
          <SearchInput aria-keyshortcuts="Control+F" aria-label={t("搜索作者")} placeholder={t("搜索作者")} value={query} onChange={event => { setSelectedAuthors(new Set()); setQuery(event.target.value); }} />
          <Button disabled={!authors.length} aria-pressed={allAuthorsSelected} onClick={() => {
            setSelectedAuthors(allAuthorsSelected ? new Set() : new Set(authors.map(row => row.id)));
          }}>{t(allAuthorsSelected ? "取消全选" : "全选")}</Button>
          {tab === "white" && <>
            <span className="tracking-toggle-pill">
              <ToggleSwitch label={t("仅看未完成检查")} checked={incompleteOnly} onChange={checked => {
                setSelectedAuthors(new Set()); setIncompleteOnly(checked);
              }} />
              <span>{t("仅看未完成检查")} ({incomplete.length})</span>
            </span>
            <Button disabled={locked || !incomplete.length} onClick={() => void command("check", { retry: true })}>{t("重试失败检查")}</Button>
          </>}
          <Button className="velour-btn-danger-soft" disabled={locked || !view?.authors.some(row => row.list === tab)} onClick={() => {
            setClearList(tab); clear.current?.showModal();
          }}><Trash2 size={13} aria-hidden="true" /> {t(tab === "white" ? "清空白名单" : tab === "black" ? "清空黑名单" : "清空已忽略")}</Button>
        </div>
        {authors.length > 0 ? <div className="v-setting-card tracking-card"><ul className="tracking-list" aria-label={t("作者名单")}>{authors.map(row => {
          const step = view?.authorProgress[row.id];
          const action = (value: string) => void command("author", { author: row.id, action: value });
          return <li key={row.id}>
            <input type="checkbox" aria-label={t("选择 {title}", { title: row.name })}
              checked={selectedAuthors.has(row.id)}
              onChange={event => setSelectedAuthors(toggle(selectedAuthors, row.id, event.target.checked))} />
            <div className="tracking-description"><strong>{row.name}</strong>
              <small>{t(row.paused ? "已暂停" : (step?.phase && stages[step.phase]) || (row.list === "white" && !row.baselined ? "基线待建立" : ""))}
                {step?.page ? <> · {t("第 {page} 页", { page: step.page })}</> : ""}
                {(step?.error_code || row.error_code) ? ` · ${reasonText(step?.error_code || row.error_code || "")}` : ""}
                {step?.http_status || row.http_status ? ` (HTTP ${step?.http_status || row.http_status})` : ""}
              </small></div>
            <div className="actions">
              {tab === "white" && <><Button disabled={locked || !!row.paused} onClick={() => void command("check", { author: row.id })}>{t("检查")}</Button>
                <Button disabled={locked} onClick={() => action("pause")}>{t(row.paused ? "恢复追踪" : "暂停追踪")}</Button></>}
              {tab !== "white" && <Button disabled={locked} onClick={() => action("white")}>{t("移到白名单")}</Button>}
              {tab !== "ignore" && <Button disabled={locked} title={t("保留占位记录，后续本地识别不会再次加入")} onClick={() => action("ignore")}>{t("移入已忽略")}</Button>}
              {tab !== "black" && <Button disabled={locked} onClick={() => action("black")}>{t("移到黑名单")}</Button>}
              <Button disabled={locked} title={t("清除记录，后续本地识别可重新发现")} onClick={() => action("remove")}>{t("彻底移除")}</Button>
            </div>
          </li>;
        })}</ul></div> : <p className="tracking-empty">{t(tab === "ignore" ? "暂无已忽略的作者。将作者移入已忽略后，本地识别不会再自动加入白名单。" : "没有符合条件的作者。可在发现页或本地识别中添加。")}</p>}
      </>}
      {tab === "review" && <>
        <div className="v-setting-card tracking-review-card">
          <form className="v-setting-row" onSubmit={event => {
            event.preventDefault(); resetReview(); void command("scan", { directory, recursive });
          }}>
            <div className="v-setting-row-control tracking-review-form">
              <input className="v-input v-input-wide" aria-label={t("作品目录")} placeholder={t("输入本地作品目录")} value={directory} onChange={event => {
                directoryEdited.current = true; setDirectory(event.target.value);
              }} />
              <Button type="button" disabled={locked} onClick={() => void chooseDirectory()}>{t("选择目录")}</Button>
              <span className="tracking-toggle-pill">
                <ToggleSwitch label={t("包含子目录")} checked={recursive} onChange={setRecursive} />
                <span>{t("包含子目录")}</span>
              </span>
              <Button className="primary" type="submit" disabled={locked || !directory.trim()}>{t("从本地作品找作者")}</Button>
            </div>
          </form>
          <form className="v-setting-row" onSubmit={event => {
            event.preventDefault(); resetReview(); void command("identify", { url: link });
          }}>
            <div className="v-setting-row-control tracking-review-form">
              <input className="v-input v-input-wide" ref={authorLinkInput} aria-label={t("Hanime1 作品链接")} placeholder={t("输入 Hanime1 作品链接")} value={link} onChange={event => setLink(event.target.value)} />
              <Button type="submit" disabled={locked || !link.trim()}>{t("识别链接作者")}</Button>
            </div>
          </form>
        </div>
        <section className="tracking-review">
          <div className="tracking-tools">
            <div className="v-seg">
              <Button aria-pressed={showConfirmed} disabled={!confirmed.length} onClick={() => setReviewFilter("confirmed")}>
                {t("已识别 · {n}", { n: confirmed.length })}</Button>
              <Button aria-pressed={!showConfirmed && !!unresolved.length} disabled={!unresolved.length} onClick={() => setReviewFilter("unresolved")}>
                {t("待确认 · {n}", { n: unresolved.length })}</Button>
            </div>
            <SearchInput aria-label={t("搜索作品或作者")} placeholder={t("搜索作品或作者")} value={reviewSearch}
              onChange={event => setReviewSearch(event.target.value)} />
          </div>
          {showConfirmed && <div className="actions tracking-review-actions">
            <Button onClick={() => setCandidates(new Set(eligible.map(row => row.candidate)))}>{t("全选已识别")}</Button>
            <Button disabled={locked || !Object.keys(decisions).length}
              onClick={() => void command("apply", { choices: decisions })}>{t("应用逐项设置")} ({Object.keys(decisions).length})</Button>
            <Button disabled={!candidates.size} onClick={() => setCandidates(new Set())}>{t("清除选择")}</Button>
            <Button disabled={locked || !reviewPicked.length} onClick={() => void command("apply", {
              target: "white", candidates: reviewPicked.map(row => row.candidate),
            })}>{t("加入白名单 · {n}", { n: reviewPicked.length })}</Button>
            <Button disabled={locked || !reviewPicked.length} onClick={() => void command("apply", {
              target: "black", candidates: reviewPicked.map(row => row.candidate),
            })}>{t("加入黑名单 · {n}", { n: reviewPicked.length })}</Button>
            <Button disabled={locked || !reviewPicked.length} onClick={() => void command("apply", {
              target: "ignore", candidates: reviewPicked.map(row => row.candidate),
            })}>{t("移入已忽略 · {n}", { n: reviewPicked.length })}</Button>
          </div>}
          {showConfirmed ? (visibleConfirmed.length > 0 && <div className="v-setting-card tracking-card"><ul className="tracking-list">{visibleConfirmed.map(row => <li key={row.candidate}>
            <input type="checkbox" aria-label={t("选择 {title}", { title: row.artist ?? "" })} disabled={!!row.membership || !!choices[row.candidate]} checked={!row.membership && !choices[row.candidate] && candidates.has(row.candidate)}
              onChange={event => setCandidates(toggle(candidates, row.candidate, event.target.checked))}/>
            <div className="tracking-description"><strong>{row.artist}</strong>
              <small title={row.files?.join("\n")}>{row.file || row.title || row.url}{row.files && row.files.length > 1 ? t(" 等 {n} 个文件", { n: row.files.length }) : ""}</small>
            </div>
            {row.membership ? <span className="task-status-badge" data-tone={row.membership === "white" ? "ok" : row.membership === "black" ? "error" : "muted"}>{t(row.membership === "white" ? "白名单" : row.membership === "black" ? "黑名单" : "已忽略")}</span> :
              <select className="v-select" disabled={locked} aria-label={t("逐项设置") + " · " + row.artist}
                value={choices[row.candidate] ?? ""} onChange={event =>
                  setChoices({ ...choices, [row.candidate]: event.target.value })}>
                <option value="">{t("跟随批量选择")}</option>
                <option value="white">{t("白名单")}</option>
                <option value="black">{t("黑名单")}</option>
                <option value="ignore">{t("已忽略（不追踪）")}</option>
                <optgroup label={t("关联为已有作者的别名")}>
                  {view?.authors.map(author => <option key={author.id} value={"alias:" + author.id}>
                    {author.name} · {t(author.list === "white" ? "白名单" : author.list === "black" ? "黑名单" : "已忽略")}</option>)}
                </optgroup>
              </select>}
          </li>)}</ul></div>) :
          (visibleUnresolved.length > 0 && <div className="v-setting-card tracking-card"><ul className="tracking-list">{visibleUnresolved.map(row => <li key={row.candidate}>
            <div className="tracking-description"><strong>{row.file || row.title || row.url || t("未知作品")}</strong>
              <small>{reasonText(row.reason || "unknown_creator")}</small></div>
            {row.file && <Button disabled={locked} onClick={() => { setResolve(row); setMatchLink(""); merge.current?.showModal(); }}>{t("关联作品链接")}</Button>}
          </li>)}</ul></div>)}
        </section>
      </>}
    </div>
    {tab === "works" && picked.length > 0 && <div className="tracking-dock v-floating-dock" role="region" aria-label={t("批量操作")}>
      <span className="v-dock-count tabular-count">{t("已选 {n} 项", { n: picked.length })}</span>
      {picked.length > 1000 && <span className="task-error" role="alert">{t("每批最多选择 1000 项")}</span>}
      <span className="v-dock-sep" aria-hidden="true" />
      <Button disabled={submitLocked} onClick={() => void workAction("submit", picked)}>{t("存入待下载")}</Button>
      <Button className="primary" disabled={submitLocked}
        onClick={() => void workAction("submit", picked, { start: true })}><Play size={14} /> {t(paused ? "恢复全局调度并下载" : "开始下载")}</Button>
      <Button onClick={() => setSelection(new Set())}>{t("清除选择")}</Button>
    </div>}
    {(tab === "white" || tab === "black" || tab === "ignore") && pickedAuthors.length > 0 && <div className="tracking-dock v-floating-dock" role="region" aria-label={t("批量操作")}>
      <span className="v-dock-count tabular-count">{t("已选 {n} 位作者", { n: pickedAuthors.length })}</span>
      <span className="v-dock-sep" aria-hidden="true" />
      {tab === "white" && <Button disabled={locked} onClick={() => {
        const ids = pickedAuthors.map(row => row.id);
        setSelectedAuthors(new Set());
        void command("author", { authors: ids, action: "pause" });
      }}>{t("切换暂停/恢复")}</Button>}
      {tab !== "white" && <Button disabled={locked} onClick={() => {
        const ids = pickedAuthors.map(row => row.id);
        setSelectedAuthors(new Set());
        void command("author", { authors: ids, action: "white" });
      }}>{t("批量移到白名单")}</Button>}
      {tab !== "ignore" && <Button disabled={locked} onClick={() => {
        const ids = pickedAuthors.map(row => row.id);
        setSelectedAuthors(new Set());
        void command("author", { authors: ids, action: "ignore" });
      }}>{t("批量移入已忽略")}</Button>}
      {tab !== "black" && <Button disabled={locked} onClick={() => {
        const ids = pickedAuthors.map(row => row.id);
        setSelectedAuthors(new Set());
        void command("author", { authors: ids, action: "black" });
      }}>{t("批量移到黑名单")}</Button>}
      <Button className="velour-btn-danger-soft" disabled={locked} onClick={() => {
        const ids = pickedAuthors.map(row => row.id);
        const affected = new Set(ids);
        const count = (updates ?? []).filter(row => affected.has(row.author_id) && row.state === "pending").length;
        if (!window.confirm(t("移除 {n} 位作者？{count} 项待处理记录将重置，无法撤销。", { n: ids.length, count }))) return;
        void command("author", { authors: ids, action: "remove" });
      }}><Trash2 size={13} aria-hidden="true" /> {t("批量彻底移除")}</Button>
      <Button onClick={() => setSelectedAuthors(new Set())}>{t("清除选择")}</Button>
    </div>}
    </div>
    <dialog className="discover-dialog" ref={help} aria-labelledby="tracking-help">
      <header><h2 id="tracking-help">{t("追踪使用说明")}</h2><Button aria-label={t("关闭说明")} onClick={() => help.current?.close()}><X size={16} /></Button></header>
      <p>{t("白名单按作品创作者追踪。首次检查建立基线，之后发现的新作品出现在「新作品」中。黑名单作者可按设置拦截下载。")}</p>
      <p>{t("已忽略的作者不会追踪新作品，也不会拦截下载，但在本地识别时会自动跳过，适合防止移出白名单的作者被再次加入。")}</p>
      <p>{t("检查期间可以处理已确认可下载的作品。「存入待下载」只写入队列，「开始下载」会提交执行。已有任务和本地文件会标出。")}</p>
      <p>{t("本地识别会区分已找到和待确认的作者。可以批量加入名单，或为待确认文件关联正确的作品链接。")}</p>
    </dialog>
    <dialog className="discover-dialog" ref={clear} aria-labelledby="tracking-clear">
      <h2 id="tracking-clear">{t(clearList === "white" ? "清空白名单？" : clearList === "black" ? "清空黑名单？" : "清空已忽略？")}</h2>
      <p>{t("此操作会彻底移除该名单中的全部作者，后续本地识别可重新发现。")}</p>
      <footer className="actions"><Button onClick={() => clear.current?.close()}>{t("取消")}</Button>
        <Button className="velour-btn-danger" onClick={() => { clear.current?.close(); if (clearList) void command("clear", { target: clearList }); }}>{t("确认清空名单")}</Button></footer>
    </dialog>
    <dialog className="discover-dialog" ref={merge} aria-labelledby="tracking-link">
      <form onSubmit={event => {
        event.preventDefault();
        if (!resolve) return;
        merge.current?.close(); void command("resolve", { candidate: resolve.candidate, url: matchLink });
      }}>
        <h2 id="tracking-link">{t("关联 Hanime1 作品")}</h2><p>{resolve?.file}</p>
        <input className="v-input v-input-full" aria-label={t("匹配的作品链接")} value={matchLink} onChange={event => setMatchLink(event.target.value)} />
        <footer className="actions"><Button type="button" onClick={() => merge.current?.close()}>{t("取消")}</Button>
          <Button className="primary" type="submit" disabled={!matchLink.trim() || locked}>{t("确认关联")}</Button></footer>
      </form>
    </dialog>
    <dialog className="discover-dialog" ref={assign} aria-labelledby="tracking-assign">
      <form onSubmit={event => {
        event.preventDefault();
        if (!confirmWork || !assignedAuthor) return;
        assign.current?.close();
        void command("assign", { author: assignedAuthor, work: { author: confirmWork.author_id, url: confirmWork.url } });
      }}>
        <h2 id="tracking-assign">{t("确认作品创作者")}</h2><p>{confirmWork?.title}</p>
        <select className="v-select" aria-label={t("关联白名单作者")} value={assignedAuthor} onChange={event => setAssignedAuthor(event.target.value)}>
          <option value="">{t("请选择作者")}</option>
          {view?.authors.filter(row => row.list === "white").map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
        <footer className="actions"><Button type="button" onClick={() => assign.current?.close()}>{t("取消")}</Button>
          <Button className="primary" type="submit" disabled={!assignedAuthor || locked}>{t("确认关联")}</Button></footer>
      </form>
    </dialog>
  </main>;
}
