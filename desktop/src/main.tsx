import { Button, DropdownMenu, SearchInput, TextArea } from "@spacedrive/primitives";
import { useVirtualizer } from "@tanstack/react-virtual";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CheckSquare, CircleHelp, Compass, Download, Ellipsis, FolderOpen, Info, ListFilter, MessageSquare, Pause, Play, Plus, Radio, Settings2, SlidersHorizontal, Square, Trash2, X } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BatchOptionsPanel, batchPayload, type BatchOptions } from "./batch-options";
import { CompletionToast, DesktopCompletionToast, type Completion } from "./completion";
import { Discovery } from "./discovery";
import { Tracking } from "./tracking";
import { SettingsPanel, type Density, type Theme } from "./settings";
import { ShortcutsDialog } from "./shortcuts";
import { TaskMessagesDialog, useTaskMessages } from "./task-messages";
import { formatTaskTime, languageOf, translator, type Language } from "./locale";
import { ConfirmProvider, ToastProvider } from "./ui/primitives";
import { Titlebar } from "./ui/titlebar";
import "./workbench.css";

type Row = {
  id: string; url: string; title: string; state: string; action: string;
  code?: string; updatedAt?: number;
  progress: number; speed: string; eta: string; error: string; destination: string;
  errorCode?: string; phase?: string;
  complete: boolean; video: string; subtitle: string;
  resume: string; scheduledAt: number; retryAt: number;
  category: string; workKey: string; local: boolean; queued: boolean; incomplete: boolean;
  source: string; creator: string; creatorLink?: string;
  canCancel: boolean; hasVideo: boolean; readOnly?: boolean;
};
type Imports = { running: number; paused: number; stopping: number; added: number };
type Decision = "remove" | "cancel" | "cancel_all" | "clear_all";
type Snapshot = { imports?: Imports; rows: Row[]; cursor: string | null; paused: boolean };
type FileReview = { id: number; paths: string[] };
function fileKind(path: string) {
  if (/\.(txt|csv|json)$/i.test(path)) return "后台导入链接";
  if (/\.(mp4|mkv|ts|mov|m4v|webm|avi)$/i.test(path)) return "本地字幕";
  return "跳过";
}
type CreatorQuestion = { token: string; url: string };
type Update = { question?: CreatorQuestion | null; imports?: Imports; cursor: string; paused: boolean; notices: string[]; completion?: Completion; clipboardAdded?: number } & (
  { rows: Row[] } | { base: string; changes: Row[]; order?: string[] }
);
type Hello = { protocol: number; profile: string; destination: string; theme?: Theme; lang?: Language; closeToTray?: boolean; notifyOnTrackingNew?: boolean };
type ActionResult = { id: string; accepted: boolean; error?: string; reason?: string };
type ActionReceipt = { id: string; title: string; status: "已受理" | "已跳过" | "失败"; detail?: string };
type AddResult = { input: string; status: string; jobId: string; consumed: boolean };
type LinkReview = { urls: string[]; pending: Array<{ id: string; title: string }> };
type TaskGroup = "pending" | "history" | "all";
type AddOrigin = { page: string; element: HTMLElement | null };
type StartupDraft = { url: string | null; destination: string | null };
type CloseFailure = { message: string; saved: boolean; waiting: boolean };
type Products = { status: "available" | "unavailable" | "unrecorded" | "missing_folder"; subtitles: string[] };

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method, params });
const canRemoveRecord = (row: Row) => !!row.id;
const actionNames: Record<string, string> = { start: "开始", pause: "暂停", resume: "继续", retry: "重试" };
const productLabels: Record<Products["status"], string> = {
  available: "找到与记录匹配的视频文件。",
  unavailable: "找不到与记录匹配的视频文件。",
  unrecorded: "此记录没有保存文件凭证。请打开保存目录核对。",
  missing_folder: "保存目录不存在或无法访问。",
};
const subtitleFileLabels: Record<string, string> = { ja: "日文字幕", en: "英文字幕", "zh-TW": "中文字幕" };
const taskOptions = [
  { id: "folder", label: "打开保存目录", available: (row: Row) => Boolean(row.destination || row.local) },
  { id: "watch", label: "打开视频", available: (row: Row) => row.hasVideo },
  { id: "subtitles", label: "继续处理字幕", available: (row: Row) => row.hasVideo && !row.readOnly
    && ["failed", "cancelled", "interrupted", "paused"].includes(row.subtitle) },
  { id: "creator", label: "在追踪中识别创作者", available: (row: Row) => Boolean(row.creatorLink) },
  { id: "cancel", label: "取消任务", available: (row: Row) => row.canCancel },
  { id: "remove", label: "移除记录", available: canRemoveRecord },
] as const;
const actionReasons: Record<string, string> = {
  state_changed: "任务状态已变化。", read_only: "迁移副本中的旧版成品为只读。",
  declined: "操作未接受，请检查任务状态。",
};
const taskDiagnostics: Record<string, string> = {
  network: "网络连接中断，请检查连接后重试。",
  disk_full: "下载目录空间不足。请释放空间后继续任务。",
  permission: "无法写入下载目录，请检查文件夹权限。",
  blocked: "站点限制访问或返回了无法解析的页面。请检查连接诊断。",
  parse_or_unknown: "站点返回了异常响应，请重试或检查站点是否可访问。",
};
const receiptPageSize = 20;
const statusLabels: Record<string, string> = {
  "待下載": "待下载", "準備中": "准备中", "下載中": "下载中", "已暫停": "已暂停", "暫停中": "暂停中",
  "等待中": "等待调度", "等待重試": "等待重试", "已排程": "已排程", "重新排隊中": "重新排队中",
  "已下載": "已下载", "未偵測到日語語音": "未检测到日语语音", "已取消": "已取消",
  "取消中": "取消中", "停止中": "停止中", "未完成": "未完成", "封鎖/解析失敗": "访问受限或解析失败",
  "字幕準備中": "字幕准备中", "字幕模型準備中": "字幕模型准备中",
  "字幕辨識中": "字幕识别中", "字幕翻譯中": "字幕翻译中"
};
const outcomeLabels: Record<string, string> = {
  pending: "等待处理", succeeded: "成功", failed: "失败", paused: "已暂停", cancelled: "已取消",
  interrupted: "已中断", no_speech: "无可识别语音", not_requested: "未启用", satisfied: "已有字幕",
};
const resumeLabels: Record<string, string> = {
  checking: "正在验证下载来源", needs_check: "继续前需验证部分文件", starting: "从头下载",
  resuming: "正在复用已验证的部分", full_response: "来源返回完整文件，正在核对已有部分",
  restart_required: "来源已有变化，需要重新下载",
};
const taskGroups: { id: TaskGroup; name: string }[] = [
  { id: "pending", name: "待处理" }, { id: "history", name: "下载历史" }, { id: "all", name: "全部" },
];
const hasHistory = (row: Row) => row.complete || row.hasVideo || row.video === "succeeded";
const activeStates = new Set(["準備中", "下載中", "字幕準備中", "字幕模型準備中", "字幕辨識中", "字幕翻譯中"]);
function statusTone(row: Row): "active" | "ok" | "error" | "muted" | "default" {
  if (row.error || row.state === "封鎖/解析失敗" || row.category === "failed" || (row.state === "已下載" && row.subtitle === "failed")) return "error";
  if (activeStates.has(row.state)) return "active";
  if (row.complete || row.video === "succeeded") return "ok";
  if (["已暫停", "已取消", "取消中", "停止中"].includes(row.state)) return "muted";
  return "default";
}
const activeRefreshInterval = 200;
const idleRefreshInterval = 500;
const detailMinWidth = 260;
const detailMaxWidth = 420;
const detailDefaultWidth = 300;
const detailWidthKey = "uav-preview-detail-width";
const clampDetailWidth = (width: number) => Math.min(detailMaxWidth, Math.max(detailMinWidth, width));
const linkInputs = (text: string) => [...new Set(text.split(/\s+/).filter(Boolean))];
const addStatus: Record<string, string> = {
  saved_new: "已添加", started_new: "已提交下载", started_existing: "已有任务已提交下载",
  listing_submitted: "已提交列表导入", listing_needs_start: "列表链接需要开始下载才能导入",
  existing: "已有任务", duplicate_input: "本次提交中重复", already_running: "任务正在下载",
  already_submitted: "任务已在下载队列", already_paused: "任务已暂停",
  blacklist: "已按黑名单拦截", confirm_creator: "需要确认创作者",
  unknown_creator: "创作者待确认", creator_check_unavailable: "创作者检查失败，请稍后重试",
  queue_capacity: "下载队列已满", unsupported: "链接暂不支持",
};
const addedStatuses = new Set(["saved_new", "started_new", "started_existing", "listing_submitted"]);

function applyUpdate(current: Snapshot, value: Update): Snapshot | null {
  if ("rows" in value) return { rows: value.rows, cursor: value.cursor, paused: value.paused, imports: value.imports };
  if (current.cursor !== value.base) return null;
  if (!value.changes.length && !value.order) {
    return current.cursor === value.cursor ? current : { ...current, cursor: value.cursor, paused: value.paused, imports: value.imports };
  }
  const rows = new Map(current.rows.map(row => [row.id, row]));
  for (const row of value.changes) rows.set(row.id, row);
  const ordered = value.order ? value.order.map(id => rows.get(id)) : [...rows.values()];
  if (ordered.some(row => !row)) return null;
  return { rows: ordered as Row[], cursor: value.cursor, paused: value.paused, imports: value.imports };
}

function App() {
  const [language, setLanguage] = useState<Language>("zh-Hans");
  const t = translator(language);
  const formatTime = (seconds: number) => formatTaskTime(seconds, language);
  const [hello, setHello] = useState<Hello | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ rows: [], cursor: null, paused: false });
  const stateLabel = (row: Row) => t(row.state === "等待中" && snapshot.paused
    ? "等待恢复队列调度" : statusLabels[row.state] || row.state);
  const currentSnapshot = useRef(snapshot);
  const refreshQueue = useRef<Promise<void>>(Promise.resolve());
  const [error, setError] = useState("");
  const { dialog: messagesDialog, history: taskMessages, message: notice, show: setNotice, clear: clearTaskMessages } = useTaskMessages();
  const shortcutsDialog = useRef<HTMLDialogElement>(null);
  const [notifyTrackingNew, setNotifyTrackingNew] = useState(true);
  const [completion, setCompletion] = useState<Completion>();
  const [linkOptions, setLinkOptions] = useState<BatchOptions>({});
  const [allowUnknownLink, setAllowUnknownLink] = useState(false);
  const completionRequest = useRef(Promise.resolve());
  const [taskOrigin, setTaskOrigin] = useState<"tracking" | "discovery">();
  const [taskFilter, setTaskFilter] = useState<Set<string>>();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<TaskGroup>(() => {
    const saved = localStorage.getItem("uav-preview-task-group");
    return saved === "history" || saved === "all" ? saved : "pending";
  });
  const [statusFilter, setStatusFilter] = useState("");
  const [subscriptionOnly, setSubscriptionOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState("");
  const [products, setProducts] = useState<{ id: string; value?: Products }>();
  const [copiedDiagnostic, setCopiedDiagnostic] = useState<{ id: string; code: string; message: string }>();
  const [detailWidth, setDetailWidth] = useState(() =>
    clampDetailWidth(Number(localStorage.getItem(detailWidthKey)) || detailDefaultWidth));
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [defaultDestination, setDefaultDestination] = useState("");
  const [draftDestination, setDraftDestination] = useState<string>();
  const importedLinks = useRef(new Set<string>());
  const [addResult, setAddResult] = useState<AddResult[]>([]);
  const draftCounts = useMemo(() => {
    const tokens = draft.split(/\s+/).filter(Boolean);
    const unique = new Set(tokens).size;
    return { unique, duplicates: tokens.length - unique };
  }, [draft]);
  const processed = useMemo(() => addResult.filter(item => item.consumed), [addResult]);
  const unresolved = useMemo(() => addResult.filter(item => !item.consumed), [addResult]);
  const [submittingLinks, setSubmittingLinks] = useState("");
  const [linkReview, setLinkReview] = useState<LinkReview>();
  const [includePending, setIncludePending] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeFailure, setCloseFailure] = useState<CloseFailure | null>(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [closeActionPending, setCloseActionPending] = useState(false);
  const closeDialog = useRef<HTMLDialogElement>(null);
  const closeSafeAction = useRef<HTMLButtonElement>(null);
  const busy = mutating || closing;
  const [connecting, setConnecting] = useState(true);
  const [page, setPage] = useState(() => localStorage.getItem("uav-preview-page") || "downloads");
  const settings = page === "settings";
  const discovering = page === "discovery";
  const tracking = page === "tracking";
  const [pendingWorks, setPendingWorks] = useState(0);
  const [creatorTarget, setCreatorTarget] = useState<string>();
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("uav-preview-theme");
    return saved === "light" || saved === "system" ? saved : "dark";
  });
  const [effectiveTheme, setEffectiveTheme] = useState<"dark" | "light">(() => {
    if (theme === "light") return "light";
    if (theme === "dark") return "dark";
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  });
  const [railCollapsed, setRailCollapsed] = useState(() => localStorage.getItem("velour-rail-collapsed") === "true");
  const [density, setDensity] = useState<Density>(() => localStorage.getItem("velour-ui-density") === "compact" ? "compact" : "standard");
  const [settingsGroupLabel, setSettingsGroupLabel] = useState("下载");
  const [appVersion, setAppVersion] = useState("");
  const [proxyRequest, setProxyRequest] = useState(0);
  const [siteAccessRequest, setSiteAccessRequest] = useState<{ seq: number; host: string }>({ seq: 0, host: "" });
  const [updateRequest, setUpdateRequest] = useState(0);
  const [trackingSettingsRequest, setTrackingSettingsRequest] = useState(0);
  const [dirtySettings, setDirtySettings] = useState(false);
  const [resetSettings, setResetSettings] = useState(0);
  const [nextPage, setNextPage] = useState<{ page: string; addFrom?: AddOrigin }>();
  const [newRelease, setNewRelease] = useState("");
  const [undoable, setUndoable] = useState(false);
  const [taskDecision, setTaskDecision] = useState<{ action: Decision; ids: string[] }>();
  const [receipt, setReceipt] = useState<{ items: ActionReceipt[]; summary: string }>();
  const [receiptPage, setReceiptPage] = useState(0);
  const receiptDialog = useRef<HTMLDialogElement>(null);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState<CreatorQuestion | null>(null);
  const stoppingCount = useMemo(() => {
    if (taskDecision?.action !== "remove") return 0;
    const ids = new Set(taskDecision.ids);
    return snapshot.rows.filter(row => ids.has(row.id) && row.action !== "start"
      && ["active", "queued"].includes(row.category)).length;
  }, [snapshot.rows, taskDecision]);
  const [fileReview, setFileReview] = useState<FileReview>();
  const fileDialog = useRef<HTMLDialogElement>(null);
  const taskDialog = useRef<HTMLDialogElement>(null);
  const addDialog = useRef<HTMLDialogElement>(null);
  const linkReviewDialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const detailPanel = useRef<HTMLElement | null>(null);
  const detailDrag = useRef<{ x: number; width: number } | null>(null);
  const linkInput = useRef<HTMLTextAreaElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const addReturn = useRef<AddOrigin>(null);
  const closeDetails = () => {
    setDetail("");
    detailTrigger.current?.focus({ preventScroll: true });
  };

  const groupViews = useMemo(() => ({
    all: snapshot.rows,
    pending: snapshot.rows.filter(row => !row.complete),
    history: snapshot.rows.filter(hasHistory).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
  }), [snapshot.rows]);
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term && !statusFilter && !subscriptionOnly && !taskFilter) return groupViews[group];
    return groupViews[group].filter(row =>
      (!taskFilter || taskFilter.has(row.id)) &&
      (!statusFilter || row.category === statusFilter) &&
      (!subscriptionOnly || row.source === "subscription") &&
      (!term || [row.title, row.url, row.code || ""].some(value => value.toLowerCase().includes(term))));
  }, [groupViews, group, query, subscriptionOnly, taskFilter, statusFilter]);
  const filtered = Boolean(query.trim() || statusFilter || subscriptionOnly || taskFilter);
  const rangeAnchor = useRef<string | null>(null);
  const visibleIds = useMemo(() => new Set(rows.map(row => row.id)), [rows]);
  const chosen = useMemo(() => rows.filter(row => selected.has(row.id)), [rows, selected]);
  const imports = snapshot.imports;
  const subscriptionBatch = (subscriptionOnly || taskFilter) ? rows.filter(row =>
    row.source === "subscription" && !row.complete && !row.readOnly && row.state !== "已取消"
    && ["start", "resume", "retry"].includes(row.action)) : [];
  const removable = chosen.filter(canRemoveRecord);
  const queueActions = useMemo(() => {
    const start: string[] = [];
    const resume: string[] = [];
    for (const row of snapshot.rows) {
      if (row.action === "start") start.push(row.id);
      if (row.action === "resume") resume.push(row.id);
    }
    return { start, resume };
  }, [snapshot.rows]);
  const inspector = snapshot.rows.find(row => row.id === detail);
  const inspectedID = inspector?.id;
  const inspection = products?.id === inspectedID ? products?.value : undefined;
  const inspectProducts = inspector?.video === "succeeded" || inspector?.hasVideo;
  const inspectedSubtitle = inspector?.subtitle;
  useEffect(() => {
    if (!inspectedID || !inspectProducts || !hello || closing || page !== "downloads") return;
    let current = true;
    setProducts(undefined);
    void request<Products>("tasks.product", { id: inspectedID, action: "inspect" }).then(value => {
      if (current && value.status in productLabels) setProducts({ id: inspectedID, value });
    }).catch(() => {
      if (current) setProducts({ id: inspectedID });
    });
    return () => { current = false; };
  }, [inspectedID, inspectProducts, inspectedSubtitle, hello, closing, page]);
  useLayoutEffect(() => {
    detailPanel.current?.focus({ preventScroll: true });
  }, [inspectedID, page]);
  useLayoutEffect(() => {
    const dialog = addDialog.current;
    if (!dialog) return;
    if (adding && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => linkInput.current?.focus());
    } else if (!adding && dialog.open) {
      dialog.close();
    }
  }, [adding]);
  useEffect(() => {
    localStorage.setItem(detailWidthKey, String(detailWidth));
  }, [detailWidth]);
  useEffect(() => {
    if (!completion) return;
    const expiry = setTimeout(() => setCompletion(undefined), 5000);
    return () => clearTimeout(expiry);
  }, [completion]);
  const virtual = useVirtualizer({
    count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => (density === "compact" ? 50 : 60),
    getItemKey: index => rows[index].id, overscan: 9,
  });

  function refresh(full = false, collectClipboard = false) {
    const next = refreshQueue.current.catch(() => {}).then(async () => {
      const current = currentSnapshot.current;
      const value = await request<Update>("tasks.snapshot", { cursor: full ? null : current.cursor, collectClipboard });
      setQuestion(value.question ?? null);
      const notices = [...value.notices];
      if (value.clipboardAdded) notices.push(t("已将剪贴板中的 {n} 条链接存入待下载。", { n: value.clipboardAdded }));
      const completions = value.completion ? [value.completion] : [];
      let cache = applyUpdate(current, value);
      if (!cache) {
        const replacement = await request<Update>("tasks.snapshot");
        cache = applyUpdate(current, replacement);
        notices.push(...replacement.notices);
        if (replacement.completion) completions.push(replacement.completion);
      }
      if (!cache) throw new Error(t("无法对齐队列状态。请重新连接下载服务。"));
      currentSnapshot.current = cache;
      setSnapshot(cache);
      if (notices.length) setNotice(notices.join("\n"));
      if (completions.length) setCompletion(previous => ({
        ids: [...new Set([...(previous?.ids ?? []), ...completions.flatMap(item => item.ids)])],
        style: completions[completions.length - 1].style,
      }));
    });
    refreshQueue.current = next;
    return next;
  }

  async function connect() {
    setConnecting(true);
    try {
      const info = await request<Hello>("hello", { protocol: 5 });
      setDefaultDestination(info.destination);
      if (info.theme) setTheme(info.theme);
      setLanguage(languageOf(info.lang));
      setNotifyTrackingNew(info.notifyOnTrackingNew !== false);
      void invoke("set_close_to_tray", { enabled: info.closeToTray !== false }).catch(() => {});
      await refresh(true);
      setError("");
      setHello(info);
      const startup = await invoke<StartupDraft | null>("take_startup_draft").catch(() => null);
      if (startup?.url || startup?.destination) {
        if (startup.url) {
          const url = startup.url;
          setDraft(previous => [...new Set([url, ...previous.split(/\s+/).filter(Boolean)])].join("\n"));
        }
        if (startup.destination) setDraftDestination(startup.destination);
        setPage("downloads");
        openAdd();
      }
    } catch (problem) {
      setError(String(problem));
    } finally {
      setConnecting(false);
    }
  }

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-Hant" : language;
    void invoke("update_tray_locale", { language }).catch(() => {});
  }, [language]);
  const activeCount = useMemo(
    () => snapshot.rows.filter(row => activeStates.has(row.state)).length,
    [snapshot.rows],
  );
  useEffect(() => {
    const tooltip = activeCount > 0
      ? t("Velour · {n} 个下载中", { n: activeCount })
      : "Velour";
    void invoke("update_tray_status", { tooltip }).catch(() => {});
  }, [activeCount, language]);

  useEffect(() => { void connect(); }, []);
  useEffect(() => {
    localStorage.setItem("uav-preview-page", page);
  }, [page]);
  useEffect(() => {
    void invoke<string>("app_version").then(setAppVersion).catch(() => {});
  }, []);
  useEffect(() => {
    localStorage.setItem("velour-rail-collapsed", String(railCollapsed));
  }, [railCollapsed]);
  useEffect(() => {
    document.documentElement.dataset.density = density;
    localStorage.setItem("velour-ui-density", density);
    virtual.measure();
  }, [density]);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const light = theme === "light" || (theme === "system" && preference.matches);
      const effective = light ? "light" : "dark";
      setEffectiveTheme(effective);
      document.documentElement.dataset.theme = effective;
      document.documentElement.classList.toggle("dark", !light);
      document.documentElement.classList.toggle("light", light);
      void invoke("set_window_theme", { theme: effective }).catch(() => {});
    };
    apply();
    preference.addEventListener("change", apply);
    return () => preference.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    const content = !closing && completion?.ids.length
      ? { ...completion, language, theme: document.documentElement.dataset.theme ?? "dark" }
      : null;
    completionRequest.current = completionRequest.current.then(() =>
      invoke<void>("show_completion", { content }).catch(() => {}));
  }, [completion, closing, language, theme]);

  function addOrigin(): AddOrigin {
    const focus = document.activeElement;
    return { page, element: focus instanceof HTMLElement && focus !== document.body ? focus : null };
  }

  function openAdd(origin = addOrigin()) {
    if (!adding || page !== "downloads") {
      addReturn.current = origin;
    }
    if (!draft.trim()) setAddResult([]);
    setAdding(true);
    requestAnimationFrame(() => linkInput.current?.focus());
  }

  function closeAdd() {
    const returnTo = addReturn.current;
    addReturn.current = null;
    setAdding(false);
    if (returnTo) setPage(returnTo.page);
    requestAnimationFrame(() => {
      const previous = returnTo?.element;
      if (previous?.getClientRects().length) previous.focus({ preventScroll: true });
      else addTrigger.current?.focus({ preventScroll: true });
    });
  }

  function navigate(target: string, add = false) {
    if (page === target && !add) return;
    if (settings && dirtySettings && page !== target) {
      setNextPage({ page: target, addFrom: add ? addOrigin() : undefined });
      discardDialog.current?.showModal();
      return;
    }
    setPage(target);
    if (add) openAdd();
  }

  function showTasks(ids?: string[]) {
    setTaskOrigin(tracking ? "tracking" : discovering ? "discovery" : undefined);
    rangeAnchor.current = null;
    setGroup("all");
    setQuery("");
    setDetail("");
    setSelected(new Set());
    setStatusFilter("");
    setSubscriptionOnly(!ids);
    setTaskFilter(ids ? new Set(ids) : undefined);
    navigate("downloads");
    requestAnimationFrame(() => virtual.scrollToOffset(0));
  }

  function openCompletedTasks(ids: string[]) {
    setTaskOrigin(undefined);
    rangeAnchor.current = null;
    setSelected(new Set());
    setDetail("");
    setGroup("history");
    setQuery("");
    setStatusFilter("");
    setSubscriptionOnly(false);
    setTaskFilter(new Set(ids));
    navigate("downloads");
    virtual.scrollToOffset(0);
  }

  const handleCompletionAction = useEffectEvent(({ openTasks, ids, kind }: { openTasks: boolean; ids: string[]; kind?: string }) => {
    if (closing) return;
    if (openTasks) {
      if (kind === "tracking") navigate("tracking");
      else openCompletedTasks(ids);
    }
    setCompletion(current => {
      if (!current) return current;
      if (kind === "tracking" && current.kind === "tracking") return undefined;
      if (!current.ids.length) return current;
      const remaining = current.ids.filter(id => !ids.includes(id));
      if (remaining.length === current.ids.length) return current;
      return remaining.length ? { ...current, ids: remaining } : undefined;
    });
  });

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target;
    if (event.defaultPrevented || event.isComposing || event.repeat || !(target instanceof HTMLElement)
        || document.querySelector("dialog[open]")) return;
    if (event.key === "F1" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !closing) {
      event.preventDefault();
      shortcutsDialog.current?.showModal();
      return;
    }
    if (event.key === "Escape" && query && target.matches('.downloads-main .toolbar input')) {
      event.preventDefault();
      changeScope(() => setQuery(""));
      return;
    }
    if (event.key === "Escape" && adding && target.closest(".composer")) {
      event.preventDefault();
      closeAdd();
      return;
    }
    if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === "l" && hello && !busy) {
      event.preventDefault();
      navigate("downloads", true);
    } else if (key === "f") {
      const search = document.querySelector<HTMLInputElement>('main:not([hidden]) input[aria-keyshortcuts="Control+F"]');
      if (search) {
        event.preventDefault();
        search.focus();
        search.select();
      }
    } else if (key === "a" && target.closest(".table-scroll, .list-header") && rows.length
        && !target.closest('input:not([type="checkbox"]), textarea, [contenteditable="true"]')) {
      event.preventDefault();
      rangeAnchor.current = null;
      setSelected(new Set(visibleIds));
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleShortcut(event);
    // SpaceUI inputs stop keydown propagation in the bubble phase.
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  useEffect(() => {
    if (rangeAnchor.current && !visibleIds.has(rangeAnchor.current)) rangeAnchor.current = null;
    setSelected(previous => {
      const current = new Set([...previous].filter(id => visibleIds.has(id)));
      return current.size === previous.size ? previous : current;
    });
  }, [visibleIds]);
  useEffect(() => {
    if (!hello || closing) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const interval = () => currentSnapshot.current.rows.some(row => activeStates.has(row.state))
      ? activeRefreshInterval : idleRefreshInterval;
    const tick = async () => {
      const started = performance.now();
      try {
        if (!pending.current) await refresh(false, true);
      } catch (problem) {
        if (!stopped) {
          setHello(null);
          setError(String(problem));
        }
      }
      if (!stopped) timer = setTimeout(tick, Math.max(25, interval() - (performance.now() - started)));
    };
    timer = setTimeout(tick, interval());
    return () => { stopped = true; clearTimeout(timer); };
  }, [hello, closing]);
  const confirmQuit = useEffectEvent(() => {
    if (dirtySettings && !window.confirm(t("退出将放弃未保存的设置。是否退出？"))) return;
    void invoke("quit_app").catch(error => setNotice(String(error)));
  });
  useEffect(() => {
    const listeners: (() => void)[] = [];
    let disposed = false;
    const keep = (cleanup: () => void) => {
      if (disposed) cleanup(); else listeners.push(cleanup);
    };
    void listen<FileReview>("uav-file-review", event => {
      setFileReview(event.payload);
      if (!fileDialog.current?.open) fileDialog.current?.showModal();
    }).then(keep).catch(() => {});
    void listen("uav-closing", () => {
      setClosing(true);
      setCloseFailure(null);
      setConfirmAbandon(false);
      setCloseActionPending(false);
    }).then(keep).catch(() => {});
    void listen<CloseFailure>("uav-close-failed", event => {
      setCloseFailure(event.payload);
      setCloseActionPending(false);
    }).then(keep).catch(() => {});
    void listen("uav-update-close-failed", () => {
      setClosing(false);
    }).then(keep).catch(() => {});
    void listen<{ openTasks: boolean; ids: string[]; kind?: string }>("uav-completion-action", event => {
      handleCompletionAction(event.payload);
    }).then(keep).catch(() => {});
    void listen<string>("velour-tray-action", event => {
      if (event.payload === "quit") confirmQuit();
      if (event.payload === "pause-all") void act("pause_all", []);
    }).then(keep).catch(() => {});
    return () => {
      disposed = true;
      listeners.forEach(cleanup => cleanup());
    };
  }, []);

  const showCloseFailure = closeFailure !== null;
  useLayoutEffect(() => {
    const dialog = closeDialog.current;
    if (showCloseFailure && !dialog?.open) dialog?.showModal();
    if (!showCloseFailure && dialog?.open) dialog.close();
    if (showCloseFailure) closeSafeAction.current?.focus();
  }, [showCloseFailure, confirmAbandon]);

  function resolveClose(abandon: boolean) {
    if (!closeFailure || closeActionPending) return;
    setCloseActionPending(true);
    void invoke("resolve_close", { abandon }).catch(reason => {
      setCloseFailure({ ...closeFailure, message: String(reason) });
      setCloseActionPending(false);
    });
  }

  function changeScope(change: () => void) {
    setTaskOrigin(undefined);
    rangeAnchor.current = null;
    change();
    virtual.scrollToOffset(0);
  }

  function clearFilters() {
    changeScope(() => {
      setQuery("");
      setStatusFilter("");
      setSubscriptionOnly(false);
      setTaskFilter(undefined);
    });
    document.querySelector<HTMLInputElement>(".downloads-main .toolbar input")?.focus();
  }

  function selectRow(index: number, checked: boolean, extend: boolean) {
    const anchor = extend ? rows.findIndex(row => row.id === rangeAnchor.current) : -1;
    const start = anchor < 0 ? index : anchor;
    if (anchor < 0) rangeAnchor.current = rows[index].id;
    setSelected(current => {
      const next = new Set(current);
      for (let i = Math.min(start, index); i <= Math.max(start, index); i++) {
        if (checked) next.add(rows[i].id);
        else next.delete(rows[i].id);
      }
      return next;
    });
  }

  async function mutate(run: () => Promise<void>) {
    if (pending.current || closing || !hello) return;
    pending.current = true;
    setMutating(true);
    setNotice("");
    try {
      await run();
      await refresh();
    } catch (problem) {
      setNotice(String(problem));
    } finally {
      pending.current = false;
      setMutating(false);
    }
  }

  async function applyTaskAction(action: string, ids: string[], showReceipt = ids.length > 1) {
    setReceipt(undefined);
    const result = await request<ActionResult[] | { accepted?: boolean; count?: number; undoable?: boolean }>(
      "tasks.action", { action, ids, ...(action === "cancel" && { details: true }),
        ...(["clear_all", "cancel_all", "remove"].includes(action) && { confirmed: true }) });
    if (Array.isArray(result)) {
      const succeeded = new Set(result.filter(item => item.accepted).map(item => item.id));
      setSelected(previous => new Set([...previous].filter(id => !succeeded.has(id))));
      const titles = new Map(snapshot.rows.map(row => [row.id, row.title]));
      const items = result.map((item): ActionReceipt => {
        const reason = item.reason ? actionReasons[item.reason] : undefined;
        return { id: item.id, title: titles.get(item.id) ?? item.id,
          status: item.accepted ? "已受理" : reason || !item.error ? "已跳过" : "失败",
          detail: reason ? t(reason) : item.error ?? (item.accepted ? undefined : t(actionReasons.declined)) };
      });
      if (showReceipt) {
        const skipped = items.filter(item => item.status === "已跳过").length;
        setReceiptPage(0);
        setReceipt({ items, summary: t("已受理 {accepted} 项，跳过 {skipped} 项，失败 {failed} 项。", {
          accepted: succeeded.size, skipped, failed: items.length - succeeded.size - skipped,
        }) });
      } else if (items[0]?.detail) {
        setNotice(`${items[0].title} · ${items[0].detail}`);
      } else if (action === "cancel" && succeeded.size) {
        setNotice(t("已请求取消 {n} 项任务。", { n: succeeded.size }));
      }
    } else if (action === "clear_all") {
      setSelected(new Set());
      setDetail("");
      setUndoable(false);
      setTaskFilter(undefined);
      setNotice(t("已清空任务记录，已完成文件保留。"));
    } else if (action === "cancel_all") {
      setNotice(t("已请求取消全部任务和导入。"));
    } else if (action === "start_subscription") {
      setNotice(t("订阅任务已受理 {n} 项，共请求 {total} 项。", { n: result.count ?? 0, total: ids.length }));
    } else if (action === "remove") {
      const removed = new Set(ids);
      setSelected(previous => new Set([...previous].filter(id => !removed.has(id))));
      setUndoable(!!result.undoable);
      setDetail(previous => ids.includes(previous) ? "" : previous);
      setNotice(t("已移除 {n} 条任务记录。", { n: result.count ?? 0 }));
    } else if (action === "cancel") {
      setNotice(t("已请求取消 {n} 项任务。", { n: result.count ?? 0 }));
    }
  }

  function act(action: string, ids: string[]) {
    void mutate(() => applyTaskAction(action, ids));
  }

  function confirmTaskAction(action: Decision, ids: string[]) {
    setTaskDecision({ action, ids });
    taskDialog.current?.showModal();
  }

  function answerCreator(accepted: boolean) {
    if (!question) return;
    const { token } = question;
    void mutate(async () => {
      try {
        const result = await request<{ accepted: boolean }>("tasks.confirm-creator", { token, accepted });
        if (accepted && !result.accepted) setNotice(t("操作未接受，请检查任务状态。"));
      } finally {
        setQuestion(current => current?.token === token ? null : current);
      }
    });
  }

  function saveQueue() {
    void mutate(async () => {
      await request("tasks.save");
      setNotice(t("下载队列已保存。"));
    });
  }

  function taskProduct(action: string, row: Row) {
    void mutate(async () => {
      await request("tasks.product", { action, id: row.id });
    });
  }

  function taskOption(action: typeof taskOptions[number]["id"], row: Row, fromMenu = false) {
    if (action === "creator") {
      setCreatorTarget(row.creatorLink);
      navigate("tracking");
      return;
    }
    if (action === "cancel" || action === "remove") {
      if (fromMenu) requestAnimationFrame(() => confirmTaskAction(action, [row.id]));
      else confirmTaskAction(action, [row.id]);
    } else taskProduct(action, row);
  }

  async function copyTaskDiagnostic(row: Row) {
    if (!row.errorCode) return;
    let message = "已复制任务诊断。";
    try {
      await navigator.clipboard.writeText(JSON.stringify({
        code: row.errorCode, phase: row.phase, video: row.video, subtitle: row.subtitle,
      }, null, 2));
    } catch {
      message = "无法复制任务诊断。";
    }
    setCopiedDiagnostic({ id: row.id, code: row.errorCode, message });
  }

  function reviewLinks(single?: string) {
    setLinkReview({
      urls: single ? [single] : linkInputs(draft),
      pending: currentSnapshot.current.rows.filter(row => row.action === "start" && !row.readOnly)
        .map(row => ({ id: row.id, title: row.title })),
    });
    setIncludePending(false);
    linkReviewDialog.current?.showModal();
  }

  function editLink(input: string) {
    const field = linkInput.current;
    if (!field) return;
    const offset = Array.from(draft.matchAll(/\S+/g)).find(match => match[0] === input)?.index;
    if (offset === undefined) return;
    field.focus();
    field.setSelectionRange(offset, offset + input.length);
  }

  function add(start: boolean, review?: LinkReview, existingIds: string[] = []) {
    void mutate(async () => {
      const inputs = linkInputs(draft);
      const urls = review?.urls ?? inputs;
      const targets = new Set(urls);
      const retained = addResult.filter(item => !item.consumed && !targets.has(item.input));
      const consumed = new Set<string>();
      const startedIds = new Set<string>();
      const receipts: AddResult[] = [...retained];
      setAddResult([]);
      try {
        for (let index = 0; index < urls.length; index += 100) {
          setSubmittingLinks(t("正在提交第 {n} 批链接…", { n: index / 100 + 1 }));
          const result = await request<AddResult[]>("tasks.submit-draft", { urls: urls.slice(index, index + 100), start,
            imported: urls.slice(index, index + 100).filter(url => importedLinks.current.has(url)),
            destination: draftDestination?.trim() || undefined, options: batchPayload(linkOptions),
            allowUnknown: allowUnknownLink });
          for (const item of result) {
            if (item.consumed) {
              consumed.add(item.input);
              importedLinks.current.delete(item.input);
              if (item.jobId && addedStatuses.has(item.status)) startedIds.add(item.jobId);
            }
            receipts.push(item);
          }
        }
      } finally {
        setSubmittingLinks("");
        setAddResult(receipts);
        setAllowUnknownLink(false);
        setDraft(inputs.filter(url => !consumed.has(url)).join("\n"));
        if (consumed.size < inputs.length || receipts.some(item => !addedStatuses.has(item.status))) {
          requestAnimationFrame(() => {
            const field = linkInput.current;
            field?.focus({ preventScroll: true });
            field?.closest(".composer-body, .composer")?.scrollTo(0, 0);
          });
        }
      }
      if (consumed.size === inputs.length) {
        setDraftDestination(undefined);
        setLinkOptions({});
      }
      if (consumed.size === inputs.length && receipts.every(item => addedStatuses.has(item.status))) {
        addReturn.current = null;
        setAdding(false);
        requestAnimationFrame(() => addTrigger.current?.focus());
        setNotice(t("已添加 {n} 条任务。", { n: consumed.size }));
      }
      const pendingIds = existingIds.filter(id => !startedIds.has(id));
      if (pendingIds.length) await applyTaskAction("start", pendingIds, true);
    });
  }

  const drop = useEffectEvent((event: DragEvent) => {
    event.preventDefault();
    const data = event.dataTransfer;
    if (!data || !hello || busy || document.querySelector("dialog[open]")) return;
    if (data.files.length) {
      const host = (window as unknown as { chrome?: { webview?: {
        postMessageWithAdditionalObjects?: (message: string, files: File[]) => void;
      } } }).chrome?.webview;
      try {
        if (!host?.postMessageWithAdditionalObjects) throw new Error();
        host.postMessageWithAdditionalObjects("uav-file-drop", Array.from(data.files));
      } catch {
        setNotice(t("请使用添加文件按钮选择文件"));
      }
      return;
    }
    const urls = linkInputs(data.getData("text/plain") || data.getData("text/uri-list"))
      .filter(url => /^https?:\/\//i.test(url));
    if (!urls.length) return;
    setDraft(previous => [...new Set([...linkInputs(previous), ...urls])].join("\n"));
    setAddResult([]);
    setAllowUnknownLink(false);
    navigate("downloads", true);
  });
  useEffect(() => {
    const allow = (event: DragEvent) => event.preventDefault();
    const receive = (event: DragEvent) => drop(event);
    window.addEventListener("dragover", allow);
    window.addEventListener("drop", receive);
    return () => {
      window.removeEventListener("dragover", allow);
      window.removeEventListener("drop", receive);
    };
  }, []);

  function finishFiles(accepted: boolean) {
    if (!fileReview) return;
    const { id } = fileReview;
    setFileReview(undefined);
    fileDialog.current?.close();
    if (!accepted) {
      void invoke("finish_files", { id, accepted }).catch(() => {});
      return;
    }
    void mutate(async () => {
      const result = await invoke<{ lists: number; videos: number; skipped: number }>("finish_files",
        { id, accepted, destination: adding ? draftDestination?.trim() || null : null });
      setNotice(t("后台导入 {lists} 个列表，字幕任务 {videos} 项，跳过 {skipped} 项。", result));
    });
  }

  function readLinkFiles() {
    void mutate(async () => {
      const result = await invoke<{ urls: string[] } | null>("read_link_files", { language });
      if (!result) return;
      if (!result.urls.length) {
        setNotice(t("所选文件中没有可用的作品链接。"));
        return;
      }
      const previous = new Set(linkInputs(draft));
      for (const url of result.urls) if (!previous.has(url)) importedLinks.current.add(url);
      setDraft([...new Set([...previous, ...result.urls])].join("\n"));
      setAddResult([]);
      setAllowUnknownLink(false);
      setNotice(t("已从文件读取 {n} 条链接，请核对后提交。", { n: result.urls.length }));
    });
  }

  function selectDownloadFolder() {
    void mutate(async () => {
      const folder = await invoke<string | null>("choose_download_folder", { language });
      if (folder) setDraftDestination(folder);
    });
  }

  function exportQueue() {
    void mutate(async () => {
      const file = await invoke<{ path: string } | null>("export_queue", { language });
      if (file) setNotice(t("任务记录已导出到 {path}", { path: file.path }));
    });
  }

  function subtitleLocalFiles() {
    void mutate(async () => {
      const result = await invoke<{ added: number; skipped: number } | null>("subtitle_local_files", { language });
      if (!result) return;
      setNotice(t("本地字幕任务已加入 {added} 项，跳过 {skipped} 项。", result));
    });
  }

  const allChecked = rows.length > 0 && chosen.length === rows.length;
  const bulkActions = [...new Set(chosen.map(row => row.action).filter(Boolean))];
  const filteredStartIds = rows.filter(row => row.action === "start").map(row => row.id);
  const filteredResumeIds = rows.filter(row => row.action === "resume").map(row => row.id);

  function toggleQuickTheme() {
    const next: Theme = effectiveTheme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("uav-preview-theme", next);
    if (hello && !closing) {
      void request("settings.save", { group: "appearance", values: { theme: next } }).catch(() => {});
    }
  }

  const pageLabel = settings
    ? `${t("设置")} · ${t(settingsGroupLabel)}`
    : t(discovering ? "发现" : tracking ? "追踪" : "下载");
  return <ConfirmProvider language={language}><ToastProvider><div className="app-shell">
    <Titlebar
      language={language}
      pageLabel={pageLabel}
      collapsed={railCollapsed}
      onToggleCollapse={() => setRailCollapsed(value => !value)}
      effectiveTheme={effectiveTheme}
      onToggleTheme={toggleQuickTheme}
    />
    <div className="workspace">
    <dialog className="discover-dialog" ref={closeDialog} aria-labelledby="close-failure-heading" onCancel={event => {
      event.preventDefault();
      if (!closeActionPending) setConfirmAbandon(false);
    }}>
      {closeFailure && <>
        <h2 id="close-failure-heading">{t(confirmAbandon ? "确认退出应用？" : "暂时无法关闭应用")}</h2>
        <p>{t(closeFailure.saved ? "下载队列已保存，下载服务仍在退出。"
          : confirmAbandon ? "强制退出可能丢失上次保存后的任务更改。"
            : "尚未收到下载队列的保存确认。可以继续等待或修复错误后重试。")}</p>
        <details className="close-diagnostic" open={!confirmAbandon}>
          <summary>{t("错误详情")}</summary>
          <p>{closeFailure.message}</p>
        </details>
        <footer className="actions">
          {confirmAbandon ? <>
            <Button ref={closeSafeAction} disabled={closeActionPending} onClick={() => setConfirmAbandon(false)}>{t("返回")}</Button>
            <Button className="velour-btn-danger" disabled={closeActionPending} onClick={() => resolveClose(true)}>{t("强制退出")}</Button>
          </> : <>
            <Button ref={closeSafeAction} className="primary" disabled={closeActionPending} onClick={() => resolveClose(false)}>
              {t(closeFailure.saved || closeFailure.waiting ? "继续等待" : "重试保存并退出")}</Button>
            <Button disabled={closeActionPending} onClick={() => setConfirmAbandon(true)}>{t("强制退出…")}</Button>
          </>}
        </footer>
      </>}
    </dialog>
    <aside className="rail" aria-label={t("工作区")} data-collapsed={railCollapsed}>
      <nav>
        <Button className="nav-button" aria-label={t("发现")} title={t("发现")} aria-current={discovering ? "page" : undefined} onClick={() => navigate("discovery")}><Compass size={17} /> <span className="nav-label">{t("发现")}</span></Button>
        <Button className="nav-button" aria-label={t("下载")} title={t("下载")} aria-describedby={groupViews.pending.length > 0 ? "downloads-nav-count" : undefined} aria-current={page === "downloads" ? "page" : undefined} onClick={() => navigate("downloads")}>
          <Download size={17} /> <span className="nav-label">{t("下载")}</span>
          {groupViews.pending.length > 0 && <small id="downloads-nav-count" className="tracking-nav-count" aria-label={t("{n} 项待处理任务", { n: groupViews.pending.length })} title={t("{n} 项待处理任务", { n: groupViews.pending.length })}>{groupViews.pending.length}</small>}
        </Button>
        <Button className="nav-button" aria-label={t("追踪")} title={t("追踪")} aria-describedby={pendingWorks > 0 ? "tracking-nav-count" : undefined} aria-current={tracking ? "page" : undefined} onClick={() => navigate("tracking")}>
          <Radio size={17} /> <span className="nav-label">{t("追踪")}</span>{pendingWorks > 0 && <small id="tracking-nav-count" className="tracking-nav-count" aria-label={t("{n} 项新作品待确认", { n: pendingWorks })} title={t("{n} 项新作品待确认", { n: pendingWorks })}>{pendingWorks}</small>}
        </Button>
        <Button className="nav-button" aria-label={t("设置")} title={t("设置")} aria-describedby={newRelease ? "release-nav-notice" : undefined} aria-current={settings ? "page" : undefined} onClick={() => navigate("settings")}><Settings2 size={17} /> <span className="nav-label">{t("设置")}</span>
          {newRelease && <small id="release-nav-notice" className="tracking-nav-count" aria-label={t("发现发布版本 {version}", { version: newRelease })} title={t("发现发布版本 {version}", { version: newRelease })}>{t("新")}</small>}
        </Button>
      </nav>
      <div className="rail-utilities">
        <Button className="nav-button" aria-label={t("任务消息")} title={t("任务消息")} aria-haspopup="dialog"
          disabled={closing} onClick={() => messagesDialog.current?.showModal()}>
          <MessageSquare size={17} /><span className="nav-label">{t("任务消息")}</span>
        </Button>
        <Button className="nav-button" aria-label={t("快捷键")} title={t("快捷键")} aria-haspopup="dialog"
          aria-keyshortcuts="F1" disabled={closing} onClick={() => shortcutsDialog.current?.showModal()}>
          <CircleHelp size={17} /><span className="nav-label">{t("快捷键")}</span>
        </Button>
      </div>
      <div className="service" title={t(hello ? "下载服务已连接" : "下载服务未连接")}><span className={hello ? "health ready" : "health"} /><span className="service-label">{t(hello ? "下载服务已连接" : "下载服务未连接")}</span></div>
      {appVersion && <div className="rail-version">Velour v{appVersion}</div>}
    </aside>
    <TaskMessagesDialog dialog={messagesDialog} messages={taskMessages} language={language} onClear={clearTaskMessages} />
    <ShortcutsDialog dialog={shortcutsDialog} language={language} />
    <Discovery language={language} active={discovering} connected={!!hello && !closing} connectionError={error} reconnect={connect}
      onProxy={() => { setProxyRequest(n => n + 1); navigate("settings"); }}
      onSiteAccess={host => { setSiteAccessRequest(prev => ({ seq: prev.seq + 1, host })); navigate("settings"); }}
      onCheckUpdate={() => { setUpdateRequest(n => n + 1); navigate("settings"); }}
      rows={snapshot.rows} onTasks={showTasks} downloadChanged={refresh} paused={snapshot.paused} />
    <Tracking language={language} active={tracking} connected={!!hello && !closing} error={error} reconnect={connect}
      onSettings={() => {
        setTrackingSettingsRequest(value => value + 1);
        navigate("settings");
      }}
      refreshTasks={refresh} onPending={setPendingWorks}
      onNewWorks={count => {
        if (!notifyTrackingNew) return;
        setCompletion({ ids: [`tracking-${Date.now()}`], style: "tasks", kind: "tracking", count });
      }}
      queueRows={snapshot.rows} paused={snapshot.paused} onTasks={showTasks}
      creatorTarget={creatorTarget} onCreatorTargetUsed={() => setCreatorTarget(undefined)} />
    <SettingsPanel proxyRequest={proxyRequest} siteAccessRequest={siteAccessRequest} updateRequest={updateRequest} trackingRequest={trackingSettingsRequest} active={settings} connected={!!hello && !closing} profilePath={hello?.profile}
      language={language} onLanguage={setLanguage}
      onDestination={setDefaultDestination}
      onCompletionPreview={style => setCompletion(current => current?.ids.length ? current : { ids: [], style })}
      onDisableCompletion={() => setCompletion(undefined)}
      onCloseToTray={enabled => void invoke("set_close_to_tray", { enabled }).catch(() => {})}
      onNotifyTrackingNew={setNotifyTrackingNew}
      theme={theme} onTheme={setTheme} density={density} onDensity={setDensity} onGroupChange={setSettingsGroupLabel} onDirty={setDirtySettings} resetSignal={resetSettings}
      onUpdate={setNewRelease} onCloseError={error} reconnect={connect} />
    <dialog className="discover-dialog" ref={discardDialog} aria-labelledby="discard-settings">
      <h2 id="discard-settings">{t("设置有未保存的修改")}</h2>
      <p>{t("切换页面后，本次没有保存的修改将被放弃。")}</p>
      <footer className="actions">
        <Button onClick={() => discardDialog.current?.close()}>{t("继续编辑")}</Button>
        <Button className="velour-btn-danger" onClick={() => {
          setResetSettings(resetSettings + 1);
          if (nextPage) {
            setPage(nextPage.page);
            if (nextPage.addFrom) openAdd(nextPage.addFrom);
          }
          discardDialog.current?.close();
        }}>{t("放弃修改并离开")}</Button>
      </footer>
    </dialog>
    <dialog className="discover-dialog composer" ref={addDialog} aria-label={t("添加链接")}
      onCancel={event => { event.preventDefault(); if (!busy) closeAdd(); }}
      onClick={event => { if (event.target === addDialog.current && !busy) closeAdd(); }}>
      {adding && <>
        <header className="composer-head">
          <h2>{t("添加链接")}</h2>
          <Button type="button" aria-label={t("关闭")} disabled={busy} onClick={closeAdd}><X size={16} aria-hidden="true" /></Button>
        </header>
        <div className="composer-body">
          <div className="draft-heading">
            <label htmlFor="links">{t("作品链接")}</label>
            {!!processed.length ? <strong role="status">{t("已处理 {done} 条，待处理 {left} 条", {
              done: processed.length, left: draftCounts.unique,
            })}</strong> : draftCounts.unique > 0 && <span>{t("本批输入 · {n} 项", { n: draftCounts.unique })}</span>}
            {draftCounts.duplicates > 0 && <span>{t("已合并 {n} 条重复链接", { n: draftCounts.duplicates })}</span>}
          </div>
          <TextArea ref={linkInput} id="links" autoFocus rows={3} value={draft} readOnly={busy} onChange={event => {
            const remaining = new Set(linkInputs(event.target.value));
            importedLinks.current = new Set([...importedLinks.current].filter(url => remaining.has(url)));
            setDraft(event.target.value);
            setAddResult(previous => previous.filter(item => !item.consumed && remaining.has(item.input)));
            setAllowUnknownLink(false);
          }} placeholder={t("粘贴作品链接，每行一条")} />
          {!!unresolved.length && <ul className="results">{unresolved.map(item =>
            <li key={item.input}>
              <span>{t(addStatus[item.status] ?? "暂未提交")} · {item.input}</span>
              <Button disabled={busy} onClick={() => editLink(item.input)}>{t("修改链接")}</Button>
              {item.status !== "unsupported" &&
                <Button disabled={busy || !hello} onClick={() => reviewLinks(item.input)}>{t("单独审核并下载")}</Button>}
            </li>)}</ul>}
          {!!processed.length && <details className="processed-links" open={!draftCounts.unique}>
            <summary>{t("查看已处理的链接（{n}）", { n: processed.length })}</summary>
            <ul className="results">{processed.map(item =>
              <li key={item.input} data-accepted={addedStatuses.has(item.status)}>
                <span>{t(addStatus[item.status] ?? "暂未提交")} · {item.input}</span>
                {item.jobId && <Button disabled={busy} onClick={() => {
                  addReturn.current = null;
                  setAdding(false);
                  showTasks([item.jobId]);
                }}>{t("查看任务")}</Button>}
              </li>)}</ul>
          </details>}
          {unresolved.some(item => item.status === "confirm_creator") && <label className="composer-check">
            <input type="checkbox" disabled={busy} checked={allowUnknownLink}
              onChange={event => setAllowUnknownLink(event.target.checked)} /> {t("确认本批中创作者待确认的作品")}
          </label>}
          {unresolved.some(item => item.status === "unknown_creator") && <p role="note">
            {t("部分作品暂无法识别创作者，已按「设置 → 追踪 → 无法识别创作者时：暂不提交」拦下；无需关闭黑名单拦截，可改为「询问后提交」以按次放行。")}
          </p>}
          <div className="actions">
            <Button disabled={!hello || busy} onClick={() => void invoke("pick_files", { language }).catch(error => setNotice(String(error)))}>
              {t("添加文件")}</Button>
            <Button disabled={!hello || busy} onClick={readLinkFiles}>{t("从文件读入链接")}</Button>
            <Button disabled={!hello || busy} onClick={selectDownloadFolder}><FolderOpen size={14} aria-hidden="true" /> {t("选择本批下载目录")}</Button>
            {draftDestination && <Button disabled={busy} onClick={() => setDraftDestination(undefined)}>{t("使用默认目录")}</Button>}
          </div>
          <label className="settings-field">{t("下载目录")}
            <input className="v-input" value={draftDestination ?? defaultDestination} placeholder={defaultDestination}
              disabled={busy} onChange={event => setDraftDestination(event.target.value)} />
          </label>
          <BatchOptionsPanel language={language} value={linkOptions} onChange={setLinkOptions} disabled={busy} />
          {submittingLinks && <p role="status">{submittingLinks}</p>}
        </div>
        <footer className="composer-footer">
          <Button onClick={closeAdd}>{t("关闭")}</Button>
          <Button disabled={!draft.trim() || busy} onClick={() => add(false)}>{t("存入待下载")}</Button>
          <Button className="primary" disabled={!draft.trim() || busy} onClick={() => reviewLinks()}>
            {t("审核并下载")}</Button>
        </footer>
      </>}
    </dialog>
    <dialog className="discover-dialog link-review" ref={linkReviewDialog} aria-labelledby="link-review-title"
      onClose={() => setLinkReview(undefined)}>
      {linkReview && <>
        <h2 id="link-review-title">{t("审核链接下载")}</h2>
        <label className="settings-field">{t("本批输入 · {n} 项", { n: linkReview.urls.length })}
          <TextArea readOnly rows={4} value={linkReview.urls.join("\n")} />
        </label>
        <p>{t("新任务保存到 {folder}", { folder: draftDestination?.trim() || defaultDestination })}</p>
        {linkReview.pending.length > 0 && <div>
          <label><input type="checkbox" checked={includePending} onChange={event => setIncludePending(event.target.checked)} />{" "}
            {t("同时提交 {n} 项已有待下载任务", { n: linkReview.pending.length })}</label>
          {includePending && <label className="settings-field">{t("额外纳入的任务沿用各自的设置和目录")}
            <TextArea readOnly rows={4} value={linkReview.pending.map(task => task.title).join("\n")} />
          </label>}
        </div>}
        {snapshot.paused && <p>{t("队列调度已暂停。新任务会等待。恢复调度后，已暂停的任务仍需手动继续。")}</p>}
        <footer className="actions">
          <Button onClick={() => linkReviewDialog.current?.close()}>{t("返回")}</Button>
          <Button className="primary" disabled={busy || !hello} onClick={() => {
            linkReviewDialog.current?.close();
            add(true, linkReview, includePending ? linkReview.pending.map(task => task.id) : []);
          }}>{t(snapshot.paused ? "加入队列等待恢复" : "开始下载")}</Button>
        </footer>
      </>}
    </dialog>
    <dialog className="discover-dialog" ref={fileDialog} aria-label={t("添加文件")}
      onCancel={event => { event.preventDefault(); finishFiles(false); }}>
      <h2>{t("添加文件")} · {fileReview?.paths.length}</h2>
      <p>{t("链接存入待下载，视频使用当前字幕设置。")}</p>
      <p>{t("下载目录")} · {(adding && draftDestination?.trim()) || defaultDestination}</p>
      <ul>{fileReview?.paths.map((path, index) => <li key={index}><div>{t(fileKind(path))}<small>{path}</small></div></li>)}</ul>
      <footer className="actions">
        <Button onClick={() => finishFiles(false)}>{t("取消")}</Button>
        <Button disabled={!hello || busy || !fileReview?.paths.some(path => fileKind(path) !== "跳过")}
          onClick={() => finishFiles(true)}>{t("确认导入")}</Button>
      </footer>
    </dialog>
    <dialog className="discover-dialog" ref={taskDialog} aria-labelledby="task-decision">
      <h2 id="task-decision">{t(taskDecision?.action === "clear_all" ? "清空全部任务记录"
        : taskDecision?.action === "cancel_all" ? "取消全部任务及导入" : taskDecision?.action === "remove" ? "移除任务记录？" : "取消所选任务？")}</h2>
      <p>{t(taskDecision?.action === "clear_all" ? "停止所有任务和导入，清理未完成缓存并移除全部记录，包括筛选外和已完成的记录。保留成品，无法撤销。"
        : taskDecision?.action === "cancel_all" ? "停止所有任务和导入，包括筛选外的任务。清理未完成缓存，保留记录和成品。"
        : taskDecision?.action === "remove"
        ? "移除 {n} 条任务记录，保留已经下载的文件。"
        : "停止 {n} 项任务并清理尚未完成的下载缓存。", { n: taskDecision?.ids.length ?? 0 })}</p>
      {taskDecision?.action === "remove" && <p>{t("将停止其中 {n} 项活动或排队任务并清理未完成缓存。", {
        n: stoppingCount,
      })}</p>}
      {taskDecision?.action === "remove" && (taskDecision.ids.length > 1) &&
        <p>{t("批量移除无法撤销。")}</p>}
      <footer className="actions"><Button onClick={() => taskDialog.current?.close()}>{t("返回")}</Button>
        <Button className="velour-btn-danger" onClick={() => {
          taskDialog.current?.close();
          if (taskDecision) act(taskDecision.action, taskDecision.ids);
        }}>{t(taskDecision?.action === "clear_all" ? "清空全部任务记录" : taskDecision?.action === "remove" ? "移除记录" : "确认取消任务")}</Button></footer>
    </dialog>
    <dialog className="discover-dialog" ref={receiptDialog} aria-labelledby="task-receipt-heading">
      <h2 id="task-receipt-heading">{t("批量操作结果")}</h2>
      {receipt && <>
        <p>{receipt.summary}</p>
        <ul className="task-receipt-list">
          {receipt.items.slice(receiptPage * receiptPageSize, (receiptPage + 1) * receiptPageSize).map(item =>
            <li key={item.id}><div><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</div>
              <span className={item.status === "失败" ? "task-error" : ""}>{t(item.status)}</span></li>)}
        </ul>
        <footer className="actions">
          {receipt.items.length > receiptPageSize && <>
            <Button disabled={receiptPage === 0} onClick={() => setReceiptPage(receiptPage - 1)}>{t("上一页")}</Button>
            <span role="status">{receiptPage + 1} / {Math.ceil(receipt.items.length / receiptPageSize)}</span>
            <Button disabled={(receiptPage + 1) * receiptPageSize >= receipt.items.length}
              onClick={() => setReceiptPage(receiptPage + 1)}>{t("下一页")}</Button>
          </>}
          <Button onClick={() => receiptDialog.current?.close()}>{t("关闭")}</Button>
        </footer>
      </>}
    </dialog>
    {page !== "downloads" && closing && !showCloseFailure && <div className="notice workspace-notice" role="status">{t("正在保存下载队列…")}</div>}
    {page !== "downloads" && question && !closing && <div role="alert" className="notice workspace-notice">
      <span>{t("创作者待确认，是否仅本次继续？")}</span>
      <Button onClick={() => navigate("downloads")}>{t("查看任务")}</Button>
    </div>}
    {page !== "downloads" && !question && notice && !closing && <div className="notice workspace-notice" role="status">
      <Info size={16} /><span>{notice}</span><Button aria-label={t("关闭提示")} onClick={() => setNotice("")}><X size={16} /></Button>
    </div>}
    {completion && !closing && <CompletionToast completion={completion} language={language}
      onOpen={() => {
        if (completion.kind === "tracking") navigate("tracking");
        else openCompletedTasks(completion.ids);
        setCompletion(undefined);
      }} onDismiss={() => setCompletion(undefined)} />}
    <main className="main downloads-main" hidden={discovering || tracking || settings}>
      <header className="page-header">
        <div><h1>{t("下载")}</h1><p role="status">{filtered || rows.length !== snapshot.rows.length
          ? t("显示 {n} 项，共 {total} 项", { n: rows.length, total: snapshot.rows.length })
          : t("{n} 条任务", { n: snapshot.rows.length })}</p></div>
        {taskOrigin && <Button onClick={() => {
          const origin = taskOrigin;
          setTaskOrigin(undefined);
          navigate(origin);
        }}>{t(taskOrigin === "tracking" ? "返回追踪" : "返回发现")}</Button>}
        {filtered && rows.length > 0 && !taskFilter && <Button className="clear-filters" onClick={clearFilters}>{t("清除筛选")}</Button>}
        <Button ref={addTrigger} aria-keyshortcuts="Control+L" className="primary" disabled={!hello || busy} onClick={() => adding ? closeAdd() : openAdd()}><Plus size={17} /> {t("添加链接")}</Button>
      </header>
      {error && <div role="alert" className="notice danger">{error}<Button disabled={connecting} onClick={() => void connect()}>{t("重新连接")}</Button></div>}
      {closing ? <div role="status" className="notice">{t("正在保存下载队列…")}</div>
        : notice && <div role="status" className="downloads-notice-float"><span className="v-toast-dot" aria-hidden="true" /><span className="downloads-notice-text">{notice}</span><Button aria-label={t("关闭提示")} onClick={() => setNotice("")}><X size={14} aria-hidden="true" /></Button></div>}
      {question && <div className="notice" role="alert">
        <span>{t("创作者待确认，是否仅本次继续？")} · {question.url}</span>
        <Button disabled={!hello || busy} onClick={() => answerCreator(false)}>{t("跳过")}</Button>
        <Button disabled={!hello || busy} onClick={() => answerCreator(true)}>{t("确认继续")}</Button>
      </div>}
      {undoable && <div className="notice"><Button disabled={busy || !hello} onClick={() => void mutate(async () => {
        const result = await request<{ restored: boolean }>("tasks.undo-remove");
        setUndoable(false);
        setNotice(t(result.restored ? "任务记录已恢复。" : "当前记录无法恢复。"));
      })}>{t("撤销移除")}</Button></div>}
      <>
        <div className="toolbar">
          <SearchInput aria-keyshortcuts="Control+F" aria-label={t("搜索任务")} placeholder={t("搜索任务")} value={query} onChange={event => changeScope(() => setQuery(event.target.value))} />
          <div className="filters v-seg" role="group" aria-label={t("任务分组")}><ListFilter size={15} aria-hidden="true" />{taskGroups.map(item =>
            <Button key={item.id} aria-pressed={group === item.id} onClick={() => changeScope(() => {
              setGroup(item.id);
              setStatusFilter("");
              setTaskFilter(undefined);
              localStorage.setItem("uav-preview-task-group", item.id);
            })}>{t(item.name)} <span className="task-group-count">{groupViews[item.id].length}</span></Button>)}</div>
          {group !== "history" && <select className="task-status-filter v-select" aria-label={t("状态")} value={statusFilter}
            onChange={event => changeScope(() => setStatusFilter(event.target.value))}>
            <option value="">{t("全部状态")}</option>
            <option value="active">{t("进行中")}</option>
            <option value="queued">{t("等待中")}</option>
            <option value="failed">{t("失败")}</option>
            <option value="paused">{t("暂停或取消")}</option>
          </select>}
          <Button aria-pressed={subscriptionOnly} className="task-source-filter v-pill-btn"
            onClick={() => changeScope(() => setSubscriptionOnly(!subscriptionOnly))}>{t("仅订阅下载")}</Button>
          <div className="v-pill-group">
            <Button className="v-pill-btn" aria-pressed={allChecked} disabled={!rows.length} title="Ctrl+A"
              onClick={() => {
                rangeAnchor.current = null;
                setSelected(allChecked ? new Set() : new Set(visibleIds));
              }}>
              {allChecked ? <CheckSquare size={13} aria-hidden="true" /> : <Square size={13} aria-hidden="true" />}
              {t(allChecked ? "取消全选" : "全选当前")}
            </Button>
            {rows.length > 0 && (filteredStartIds.length > 0 ? (
              <Button className="v-pill-btn" disabled={busy || !hello} onClick={() => act("start", filteredStartIds)}>
                <Play size={13} aria-hidden="true" /> {t("开始全部")}
              </Button>
            ) : filteredResumeIds.length > 0 ? (
              <Button className="v-pill-btn" disabled={busy || !hello} onClick={() => act("resume", filteredResumeIds)}>
                <Play size={13} aria-hidden="true" /> {t("继续全部")}
              </Button>
            ) : (
              <Button className="v-pill-btn" disabled>
                <Play size={13} aria-hidden="true" /> {t("开始全部")}
              </Button>
            ))}
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild disabled={!hello || busy}>
              <Button className="v-pill-btn"><SlidersHorizontal size={13} aria-hidden="true" /> {t("任务管理")}</Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" sideOffset={5} collisionPadding={10}>
              <DropdownMenu.Item disabled={!queueActions.start.length} onSelect={() => act("start", queueActions.start)}>
                {t(snapshot.paused ? "将全部待下载任务加入队列" : "开始全部待下载任务")}</DropdownMenu.Item>
              <DropdownMenu.Item disabled={!queueActions.resume.length} onSelect={() => act("resume", queueActions.resume)}>
                {t(snapshot.paused ? "将全部已暂停任务重新加入队列" : "继续全部已暂停任务")}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => void mutate(async () => { await request("tasks.open-destination"); })}>
                {t("打开默认下载目录")}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => requestAnimationFrame(() => {
                void invoke("pick_files", { language }).catch(error => setNotice(String(error)));
              })}>{t("添加文件")}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={saveQueue}>{t("立即保存队列")}</DropdownMenu.Item>
              <DropdownMenu.Item disabled={!snapshot.rows.length}
                onSelect={() => requestAnimationFrame(exportQueue)}>{t("导出任务记录")}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => requestAnimationFrame(subtitleLocalFiles)}>
                {t("为本地视频生成字幕")}</DropdownMenu.Item>
              <DropdownMenu.Item disabled={!snapshot.rows.some(row => row.canCancel) && !imports?.running && !imports?.paused}
                onSelect={() => requestAnimationFrame(() => confirmTaskAction("cancel_all", []))}>{t("取消全部任务及导入")}</DropdownMenu.Item>
              <DropdownMenu.Item disabled={!snapshot.rows.length}
                onSelect={() => requestAnimationFrame(() => confirmTaskAction("clear_all", []))}>{t("清空全部任务记录")}</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          {(snapshot.paused || snapshot.rows.length > 0) && <Button className="queue-action v-pill-btn" data-paused={snapshot.paused ? "true" : undefined} disabled={busy || !hello}
            title={t(snapshot.paused ? "恢复调度后，已暂停的任务仍需手动继续。" : "暂停所有运行中和已入队的任务，并停止调度新任务。")}
            onClick={() => act(snapshot.paused ? "resume_dispatch" : "pause_all", [])}>
            {snapshot.paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
            {t(snapshot.paused ? "恢复队列调度" : "全局暂停下载")}</Button>}
        </div>
        {snapshot.paused && <div className="notice" role="status">{t("队列调度已暂停。新任务会等待。恢复调度后，已暂停的任务仍需手动继续。")}</div>}
        {imports && !!(imports.running + imports.paused + imports.stopping) && <div className="notice" role="status">
          <span>{t("导入中 {running}，暂停 {paused}，停止中 {stopping}，累计新增 {added} 项。", { ...imports })}</span>
          <Button disabled={busy || !hello || !(imports.running + imports.paused)}
            onClick={() => act("stop_imports", [])}>{t("停止全部导入")}</Button>
        </div>}
        {!!subscriptionBatch.length && <div className="notice">
          <Button disabled={busy || !hello} onClick={() => act("start_subscription", subscriptionBatch.map(row => row.id))}>
            {t(snapshot.paused ? "恢复全局调度并下载" : "开始下载")} · {t("订阅下载")} ({subscriptionBatch.length})
          </Button>
        </div>}
        {taskFilter && <div className="notice">
          <span>{t(group === "history" ? "正在查看本次完成的任务" : "仅显示关联任务")}</span>
          {rows.length > 0 && <Button onClick={clearFilters}>{t("清除筛选")}</Button>}
        </div>}
        {receipt && <div className="notice"><span role="status">{receipt.summary}</span>
          <Button onClick={() => receiptDialog.current?.showModal()}>{t("查看批量结果")}</Button>
          <Button aria-label={t("关闭提示")} onClick={() => setReceipt(undefined)}><X size={16} /></Button>
        </div>}
        <div className="downloads-stage" data-has-selection={chosen.length > 0 ? "true" : undefined}>
        <div className="list-header row-grid">
          <input type="checkbox" aria-keyshortcuts="Control+A" aria-label={t("选择当前筛选的全部任务")} checked={allChecked} disabled={!rows.length}
            ref={input => { if (input) input.indeterminate = chosen.length > 0 && !allChecked; }}
            onChange={event => {
              rangeAnchor.current = null;
              setSelected(event.target.checked ? new Set(visibleIds) : new Set());
            }} />
          <span>{t("任务")}</span><span>{t("状态")}</span><span>{t(group === "history" ? "最近更新" : "进度")}</span><span className="task-source">{t("来源")}</span><span>{t("操作")}</span>
        </div>
        <div className="table-scroll" ref={scroll}>
          {!rows.length ? <div className="empty"><Download size={29} />
            <h2>{connecting ? t("正在连接下载服务") : !hello ? t("下载服务未就绪")
              : filtered ? t("没有匹配的任务")
              : group === "history" ? t("暂无下载历史") : group === "pending" ? t("没有待处理的任务") : t("下载队列为空")}</h2>
            {hello && filtered && <Button onClick={clearFilters}>{t("清除筛选")}</Button>}
            {hello && !filtered && snapshot.rows.length > 0 && group !== "all" &&
              <Button onClick={() => changeScope(() => {
                setGroup("all");
                localStorage.setItem("uav-preview-task-group", "all");
              })}>{t("显示全部任务")}</Button>}
            {hello && !snapshot.rows.length && group !== "history" && !filtered && !adding &&
              <Button onClick={() => openAdd()}>{t("添加第一个任务")}</Button>}
          </div> : <div className="virtual-table" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map(({ index, start }) => {
              const row = rows[index];
              const active = activeStates.has(row.state);
              const showProgress = active || (row.progress > 0 && row.state === "已暫停");
              const due = row.state === "已排程" ? row.scheduledAt : row.state === "等待重試" ? row.retryAt : 0;
              const dueTime = due > 0 ? formatTime(due) : "";
              const status = row.state === "已下載" && row.subtitle === "failed" ? t("字幕失败") : stateLabel(row);
              const tone = statusTone(row);
              const options = taskOptions.filter(option => option.available(row));
              return <div key={row.id} className="task-row row-grid" style={{ transform: `translateY(${start}px)` }} data-selected={selected.has(row.id)}>
                <input type="checkbox" aria-label={t("选择 {title}", { title: row.title })} checked={selected.has(row.id)} title={t("按住 Shift 点击可连续选择")}
                  onChange={event => selectRow(index, event.target.checked, (event.nativeEvent as MouseEvent).shiftKey)} />
                <button className="task-name" title={row.title} aria-expanded={detail === row.id} onClick={event => {
                  detailTrigger.current = event.currentTarget;
                  setDetail(row.id);
                }}><strong>{row.title}</strong><span>{row.destination}</span></button>
                <div className="task-status" title={status}>
                  <span className="task-status-badge" data-tone={tone}>{status}</span>
                  {dueTime && <span className="task-due" title={dueTime}>{dueTime}</span>}
                </div>
                {group === "history" ? <span className="history-date">{row.updatedAt ? formatTime(row.updatedAt) : "—"}</span> : <div className="transfer">
                  {showProgress && (row.progress >= 0 ? <><progress aria-label={t("任务进度")} max={100} value={row.progress} />
                    <span>{row.progress}% {active && row.speed && <span className="speed">{row.speed}</span>}</span></>
                    : <progress aria-label={t("正在处理")} />)}
                </div>}
                <span className="task-source">{row.source === "subscription" ? t("订阅下载") : "—"}</span>
                <div className="row-actions">
                  {row.action && <Button disabled={busy || !hello} title={t(actionNames[row.action])}
                    onClick={() => act(row.action, [row.id])}><span>{t(actionNames[row.action])}</span></Button>}
                  {options.length > 0 && <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild disabled={busy || !hello}>
                      <Button className="task-menu-trigger" aria-label={t("{title} 的更多操作", { title: row.title })} title={t("更多操作")}>
                        <Ellipsis size={15} />
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content align="end" sideOffset={5} collisionPadding={10}>
                      {options.map(option => <DropdownMenu.Item key={option.id} disabled={busy || !hello}
                        onSelect={() => taskOption(option.id, row, true)}>{t(option.label)}</DropdownMenu.Item>)}
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>}
                </div>
              </div>;
            })}
          </div>}
        </div>
        {chosen.length > 0 && <div className="batch v-floating-dock" role="region" aria-label={t("批量操作")}>
          <span className="v-dock-count">{t("已选 {n} 项").replace("{n}", String(chosen.length))}</span>
          <span className="v-dock-sep" aria-hidden="true" />
          {bulkActions.map(action =>
            <Button key={action} disabled={busy || !hello} onClick={() => act(action, chosen.filter(row => row.action === action).map(row => row.id))}>
              {t("{action} {n} 项", { action: t(actionNames[action]), n: chosen.filter(row => row.action === action).length })}</Button>)}
          {chosen.some(row => row.canCancel) && <Button disabled={busy || !hello}
            onClick={() => confirmTaskAction("cancel", chosen.filter(row => row.canCancel).map(row => row.id))}>{t("取消所选任务")}</Button>}
          {removable.length > 0 && <Button className="velour-btn-danger-soft" disabled={busy || !hello}
            onClick={() => confirmTaskAction("remove", removable.map(row => row.id))}>
            <Trash2 size={13} aria-hidden="true" /> {t("移除 {n} 条记录", { n: removable.length })}</Button>}
          <Button onClick={() => { rangeAnchor.current = null; setSelected(new Set()); }}>{t("清除选择")}</Button>
        </div>}
        </div>
      </>
    </main>
    {!settings && !discovering && !tracking && inspector && <>
    <div role="separator" aria-label={t("调整任务详情宽度")} aria-orientation="vertical" aria-controls="task-inspector"
      aria-valuemin={detailMinWidth} aria-valuemax={detailMaxWidth} aria-valuenow={detailWidth}
      title={t("调整任务详情宽度")} tabIndex={0} className="inspector-resize"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        detailDrag.current = { x: event.clientX, width: detailWidth };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const drag = detailDrag.current;
        if (drag && event.currentTarget.hasPointerCapture(event.pointerId)) {
          setDetailWidth(clampDetailWidth(drag.width + drag.x - event.clientX));
        }
      }}
      onLostPointerCapture={() => { detailDrag.current = null; }}
      onDoubleClick={() => setDetailWidth(detailDefaultWidth)}
      onKeyDown={event => {
        const widths: Record<string, number> = {
          ArrowLeft: detailWidth + 16, ArrowRight: detailWidth - 16,
          Home: detailMinWidth, End: detailMaxWidth,
        };
        if (event.key === "Escape") closeDetails();
        else if (event.key in widths) {
          event.preventDefault();
          setDetailWidth(clampDetailWidth(widths[event.key]));
        }
      }} />
    <aside ref={detailPanel} id="task-inspector" tabIndex={-1} className="inspector" style={{ flexBasis: detailWidth }}
      aria-label={t("任务详情")} onKeyDown={event => { if (event.key === "Escape") closeDetails(); }}>
      <header><h2>{t("任务详情")}</h2><Button aria-label={t("关闭详情")} onClick={closeDetails}><X size={17}/></Button></header>
      <div className="inspector-card">
        <h3>{inspector.title}</h3>
        <div className="inspector-status-row">
          <span className="task-status-badge" data-tone={statusTone(inspector)}>{stateLabel(inspector)}</span>
        </div>
        <div className="actions">
          {taskOptions.filter(option => option.available(inspector) && (
            (option.id !== "watch" && option.id !== "subtitles") || !inspection || inspection.status === "available"
          )).map(option =>
            <Button key={option.id} disabled={busy || !hello} onClick={() => taskOption(option.id, inspector)}>{t(option.label)}</Button>)}
        </div>
      </div>
      <div className="inspector-card">
        <dl className="inspector-meta"><dt>{t("状态")}</dt><dd>{stateLabel(inspector)}</dd>
          <dt>{t("保存位置")}</dt><dd>{inspector.destination || "—"}</dd><dt>{t("来源")}</dt><dd>{inspector.url}</dd>
          {inspector.readOnly && <><dt>{t("迁移")}</dt><dd>{t("旧版成品保留在原目录，可只读查看。")}</dd></>}
          {inspector.source === "subscription" && <><dt>{t("追踪")}</dt><dd>{t("订阅下载")}{inspector.creator && ` · ${inspector.creator}`}</dd></>}
          <dt>{t("视频")}</dt><dd>{t(outcomeLabels[inspector.video] || inspector.video || "—")}</dd>
          <dt>{t("字幕")}</dt><dd>{t(outcomeLabels[inspector.subtitle] || inspector.subtitle || "—")}</dd>
          {products && products.id === inspector.id && <>
            <dt>{t("文件核对")}</dt>
            <dd>{products.value ? t(productLabels[products.value.status]) : t("暂时无法核对文件。")}</dd>
            {!!products.value?.subtitles.length && <>
              <dt>{t("同名字幕文件")}</dt><dd>{products.value.subtitles.map(language => t(subtitleFileLabels[language] || language)).join(" · ")}</dd>
            </>}
          </>}
          {!!inspector.updatedAt && <><dt>{t("最近更新")}</dt><dd>{formatTime(inspector.updatedAt)}</dd></>}
          {resumeLabels[inspector.resume] && <><dt>{t("续传")}</dt><dd>{t(resumeLabels[inspector.resume])}</dd></>}
          {inspector.scheduledAt > 0 && <><dt>{t("计划开始")}</dt><dd>{formatTime(inspector.scheduledAt)}</dd></>}
          {inspector.retryAt > 0 && <><dt>{t("下次重试")}</dt><dd>{formatTime(inspector.retryAt)}</dd></>}
          {inspector.eta && <><dt>{t("预计剩余")}</dt><dd>{inspector.eta}</dd></>}
          {inspector.error && <><dt>{t("错误详情")}</dt><dd className="task-error">
            {inspector.errorCode && taskDiagnostics[inspector.errorCode] ? t(taskDiagnostics[inspector.errorCode]) : inspector.error}
          </dd></>}
          {inspector.errorCode && <><dt>{t("错误代码")}</dt><dd><code className="v-code-pill">{inspector.errorCode}</code></dd></>}
        </dl>
      </div>
      {inspector.errorCode && <div className="actions">
        <Button onClick={() => void copyTaskDiagnostic(inspector)}>{t("复制任务诊断")}</Button>
        {copiedDiagnostic?.id === inspector.id && copiedDiagnostic?.code === inspector.errorCode &&
          <span role="status">{t(copiedDiagnostic.message)}</span>}
      </div>}
    </aside></>}
  </div></div></ToastProvider></ConfirmProvider>;
}

createRoot(document.getElementById("root")!).render(
  location.hash === "#completion" ? <DesktopCompletionToast /> : <App />,
);
