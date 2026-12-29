import { useMarquee } from "./marquee";
import { Button, SearchInput } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronLeft, ChevronRight, Download, ExternalLink, Film, SquareDashedMousePointer, LayoutGrid, RefreshCw, SlidersHorizontal, Tags, X } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";

import { BatchOptionsPanel, batchPayload, type BatchOptions } from "./batch-options";
import { discoveryLabels } from "./discovery-locale";
import { translator, type Language } from "./locale";
import { ToggleSwitch, useConfirm } from "./ui/primitives";

type Video = { key: string; url: string; title: string; thumbnail: string; duration: string; version: string };
type CreatorAction = "white" | "black" | "ignore" | "remove_white" | "remove_black" | "remove_ignore" | "remove";
type Mark = { artist?: string; membership?: string; checked?: boolean; local?: boolean };
type Category = { id: string; name: string };
type Tag = { name: string; slug: string; group: string };
type FilterChoice = { value: string; label: string };
type Options = {
  sites: string[]; site: string; filters: Record<string, string[]>; draft: Video[]; unavailable?: string[]; current?: Video[];
  skipDownloaded: boolean; skipBlacklist: boolean; draftError: boolean;
  pornhubFilters?: Record<string, FilterChoice[]>; jableTags?: Tag[];
};
type Listing = { status: "ready"; page: number; hasNext: boolean; categories: Category[]; videos: Video[]; marks?: Record<string, Mark> };
type Failure = { status: "error"; message: string; diagnostic?: Record<string, string | number | boolean> };
type Scope = { site: string; query: string; page: number; category: string; filters: Record<string, string | string[]> };
type QueueRow = { id: string; incomplete: boolean; workKey: string; local: boolean; video: string; queued: boolean };
type Receipt = { key: string; status: string };
type Pending = { status: "loading" | "stale" | "cancelled" | "unavailable"; marks?: Record<string, Mark>; done?: number; total?: number };
type CardStyle = {
  size: number;
  titlePosition: "below" | "overlay";
  actionsPosition: "below" | "overlay";
  showCreatorButton: boolean;
};

const CARD_STYLE_KEY = "uav-discovery-card-style-v1";
const DEFAULT_CARD_STYLE: CardStyle = {
  size: 328,
  titlePosition: "overlay",
  actionsPosition: "overlay",
  showCreatorButton: false,
};
const CARD_PRESETS: Array<{ id: string; label: string; style: CardStyle }> = [
  { id: "poster", label: "沉浸悬浮", style: { size: 328, titlePosition: "overlay", actionsPosition: "overlay", showCreatorButton: false } },
  { id: "classic", label: "经典工作台", style: { size: 224, titlePosition: "below", actionsPosition: "below", showCreatorButton: false } },
  { id: "compact", label: "紧凑多列", style: { size: 184, titlePosition: "overlay", actionsPosition: "overlay", showCreatorButton: false } },
];

function loadCardStyle(): CardStyle {
  try {
    const raw = JSON.parse(localStorage.getItem(CARD_STYLE_KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        size: Math.min(380, Math.max(160, Number(raw.size) || DEFAULT_CARD_STYLE.size)),
        titlePosition: raw.titlePosition === "overlay" ? "overlay" : "below",
        actionsPosition: raw.actionsPosition === "below" ? "below" : "overlay",
        showCreatorButton: Boolean(raw.showCreatorButton),
      };
    }
  } catch { /* ignore */ }
  return DEFAULT_CARD_STYLE;
}

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method: `browse.${method}`, params });
const delay = (ms = 160) => new Promise<void>(resolve => setTimeout(resolve, ms));
const filters = [["genre", "genres", "类型"], ["sort", "sorts", "排序"], ["date", "dates", "日期"], ["duration", "durations", "时长"]];
const pornhubFields = [["o", "排序"], ["t", "日期"], ["duration", "时长"], ["hd", "画质"]];
const labels: Record<string, string> = {
  accepted: "已提交", duplicate: "队列已有记录", unsupported: "作品链接不可用",
  blacklist: "已按黑名单拦截", confirm_creator: "需要确认创作者", unknown_creator: "创作者待确认",
  creator_check_unavailable: "创作者检查失败，请稍后重试", queue_capacity: "下载队列已满",
};
const diagnostics: Record<string, string> = {
  rate: "站点限制了请求频率", challenge: "站点要求浏览器验证",
  network: "无法连接站点", timeout: "请求超时", proxy: "代理无法连接", forbidden: "站点拒绝了访问",
  dns: "无法解析站点域名", tls: "无法建立安全连接", server: "站点服务器暂时不可用",
  page: "站点返回的页面无法识别", missing: "站点找不到请求的页面",
  redirect: "站点跳转到了未受支持的域名", http: "站点返回了 HTTP 错误",
};
const connectionModes: Record<string, string> = { direct: "直连", system: "跟随系统", manual: "手动代理" };
const connectionStages: Record<string, string> = { listing: "读取作品列表", session: "建立站点会话" };
const SITE_HOSTS: Record<string, string> = {
  Hanime1: "hanime1.me",
  JableTV: "jable.tv",
  MissAV: "missav.ai",
  SupJav: "supjav.com",
  Huangguo: "huangguoai.com",
  Pornhub: "pornhub.com",
};
const CF_OVERRIDE_HOSTS = new Set(["hanime1.me", "jable.tv", "missav.ai", "supjav.com"]);
const recovery: Record<string, string> = {
  dns: "域名解析失败，请检查 DNS 或代理的域名解析设置。",
  tls: "安全连接失败，请检查系统时间和站点证书。",
  timeout: "可在「设置 → 连接」核对代理方式，再重试。",
  network: "可先用浏览器确认站点是否可访问，再核对应用的连接设置。",
  proxy: "请在「设置 → 连接」核对代理状态与地址。",
  page: "可打开站点核对页面是否正常，再重试当前筛选。",
  challenge: "请先在系统浏览器中检查该站点的访问状态。",
  rate: "请稍后重试，避免连续刷新。",
};
const recoverySteps: Record<string, string[]> = {
  challenge: [
    "切换代理节点或代理模式（部分节点 IP 易触发验证）。",
    "在浏览器中打开站点并完成一次验证。",
    "在同一网络下复制浏览器 User-Agent 与 cf_clearance 填入站点凭据后重试。",
  ],
  page: [
    "站点页面结构可能已变更，重复刷新通常无效。",
    "可先在浏览器中打开站点确认是否改版、维护或停用。",
    "检查应用是否有适配新结构的更新版本，或复制诊断信息反馈。",
  ],
  tls: [
    "请检查系统时间是否准确。",
    "若直连出现证书异常，请切换代理模式或节点后重试。",
  ],
  dns: [
    "请检查 DNS 设置或代理的域名解析是否正常。",
    "可在浏览器中打开站点确认当前网络是否可解析该域名。",
  ],
  proxy: [
    "请确认本地代理客户端已启动且端口地址正确。",
    "若未使用代理，可在「设置 → 连接」切换为直连或跟随系统。",
  ],
  timeout: [
    "请求超时，可能是网络抖动或代理延迟过高。",
    "可在「设置 → 连接」切换节点或核对代理模式后重试。",
  ],
  network: [
    "可先在浏览器中确认站点是否可访问。",
    "在「设置 → 连接」核对代理模式与节点后重试。",
  ],
  forbidden: [
    "站点拒绝了当前网络或请求特征的访问。",
    "请切换代理节点，或配置对应站点的访问凭据后重试。",
  ],
  rate: [
    "请求过于频繁，请稍作等待再重试。",
    "避免短时间内连续刷新或切换分页。",
  ],
};

function Cover({ video, eager = false }: { video: Video; eager?: boolean }) {
  const [broken, setBroken] = useState(false);
  return video.thumbnail && !broken
    ? <img src={video.thumbnail} alt="" loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"}
        decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <Film size={27} aria-hidden="true" />;
}

export function Discovery({ language, active, connected, connectionError, reconnect, rows, downloadChanged, paused, onTasks, onProxy, onSiteAccess, onCheckUpdate }:
  { language: Language; active: boolean; connected: boolean; connectionError: string; reconnect: () => Promise<void>;
    onProxy: () => void; onSiteAccess?: (host: string) => void; onCheckUpdate?: () => void;
    onTasks: (ids: string[]) => void; rows: QueueRow[]; downloadChanged: () => Promise<void>; paused: boolean }) {
  const t = translator(language, discoveryLabels);
  const confirm = useConfirm();
  const previousDialog = useRef<HTMLDialogElement>(null);
  const scanDialog = useRef<HTMLDialogElement>(null);
  const past = useRef(new Set<string>());
  const [scanning, setScanning] = useState("");
  const stopScan = useRef(false);
  const [tagSearch, setTagSearch] = useState("");
  const [options, setOptions] = useState<Options>();
  const [scope, setScope] = useState<Scope>();
  const [text, setText] = useState("");
  const [listing, setListing] = useState<Listing>();
  const [failure, setFailure] = useState<Failure>();
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [checking, setChecking] = useState(false);
  const [creditProgress, setCreditProgress] = useState<{ done: number; total: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [listingCancelled, setListingCancelled] = useState(false);
  const [creditsIncomplete, setCreditsIncomplete] = useState(false);
  const [draftFilters, setDraftFilters] = useState<Scope["filters"]>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [cardStudioOpen, setCardStudioOpen] = useState(false);
  useEffect(() => {
    if (!active || (!filterOpen && !cardStudioOpen)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setFilterOpen(false);
        setCardStudioOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, filterOpen, cardStudioOpen]);
  const [cardStyle, setCardStyle] = useState<CardStyle>(loadCardStyle);
  const updateCardStyle = (patch: Partial<CardStyle>) => {
    setCardStyle(prev => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(CARD_STYLE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const [tagQuery, setTagQuery] = useState("");
  const [jumpPage, setJumpPage] = useState("");
  const [selected, setSelected] = useState(new Map<string, Video>());
  const picks = useRef(selected);
  const [cleared, setCleared] = useState<Map<string, Video>>();
  const write = useRef(Promise.resolve());
  const [single, setSingle] = useState<Video>();
  const [singleOptions, setSingleOptions] = useState<BatchOptions>({});
  const [singleFolder, setSingleFolder] = useState<string>();
  const [review, setReview] = useState(false);
  const [batchOptions, setBatchOptions] = useState<BatchOptions>({});
  const [batchDestination, setBatchDestination] = useState<string>();
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [allowUnknown, setAllowUnknown] = useState(false);
  const [menu, setMenu] = useState<Video>();
  const [confirmed, setConfirmed] = useState<CreatorAction>();
  const dialog = useRef<HTMLDialogElement>(null);
  const decision = useRef<HTMLDialogElement>(null);
  const tagDialog = useRef<HTMLDialogElement>(null);
  const serial = useRef(0);
  const loadRequest = useRef<Promise<{ revision: number }> | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const ready = useRef(false);

  const taskIds = useMemo(() => new Map(rows.filter(row => !row.local).map(row => [row.workKey, row.id])), [rows]);
  const [submittedKeys, setSubmittedKeys] = useState<string[]>([]);
  const batchIds = submittedKeys.flatMap(key => taskIds.get(key) ?? []);
  const history = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.local) continue;
      if (row.video === "succeeded") map.set(row.workKey, "past");
      else if (row.queued && map.get(row.workKey) !== "past") map.set(row.workKey, "queued");
      else if (row.incomplete && !map.has(row.workKey)) map.set(row.workKey, "incomplete");
    }
    return map;
  }, [rows]);
  useEffect(() => {
    past.current = new Set([...history].filter(([, state]) => state === "past").map(([key]) => key));
  }, [history]);
  const tagTerm = tagQuery.trim().toLocaleLowerCase();
  const tags = options?.jableTags ?? [];
  const currentTag = tags.find(tag => tag.slug === scope?.filters.tag);
  const matchingTags = tagTerm ? tags.filter(tag => [tag.name, tag.slug, tag.group]
    .some(value => value.toLocaleLowerCase().includes(tagTerm))) : tags;
  const pageTarget = /^\d{1,5}$/.test(jumpPage) ? Number(jumpPage) : 0;
  const validPage = pageTarget >= 1 && pageTarget <= 10000 && pageTarget !== scope?.page;
  const filtersActive = Object.values(scope?.filters ?? {}).some(value =>
    Array.isArray(value) ? value.length > 0 : Boolean(value));

  async function load(next: Scope) {
    const current = ++serial.current;
    let listingReady = false;
    setScope(next);
    setJumpPage("");
    setLoading(true);
    setListingCancelled(false);
    setCreditsIncomplete(false);
    setFailure(undefined);
    setMarks({});
    setChecking(false);
    setCreditProgress(null);
    setSubmittedKeys([]);
    setMessage("");
    try {
      const started = request<{ revision: number }>("load", next);
      loadRequest.current = started;
      const { revision } = await started;
      while (current === serial.current) {
        const reply = await request<Listing | Failure | Pending>("status", { revision });
        if (current !== serial.current) return;
        if (reply.status === "error") { setFailure(reply); return; }
        if (reply.status === "stale" || reply.status === "cancelled") return;
        if (reply.status === "ready") {
          listingReady = true;
          setListing(reply);
          if (reply.marks) setMarks(reply.marks);
          grid.current?.scrollTo(0, 0);
          setLoading(false);
          if (next.site !== "Hanime1" || !reply.videos.length) return;
          setChecking(true);
          while (current === serial.current) {
            const credit = await request<Pending | { status: "ready"; marks: Record<string, Mark> }>("credits", { revision });
            if (current !== serial.current) return;
            if ("marks" in credit && credit.marks) setMarks(credit.marks);
            if (credit.status === "ready") { setCreditProgress(null); return; }
            if (credit.status === "stale" || credit.status === "cancelled") return;
            if (credit.status === "unavailable") throw new Error("Creator lookup unavailable");
            if (typeof credit.total === "number" && credit.total > 0) {
              setCreditProgress({ done: credit.done ?? 0, total: credit.total });
            }
            await delay(150);
          }
          return;
        }
        await delay(120);
      }
    } catch (error) {
      if (current === serial.current) {
        if (listingReady) {
          setCreditsIncomplete(true);
          setMessage(t("部分创作者暂时无法识别。"));
        }
        else setFailure({ status: "error", message: String(error) });
      }
    } finally {
      if (current === serial.current) {
        setLoading(false);
        setChecking(false);
        setCreditProgress(null);
      }
    }
  }

  function cancelLoad(creditsOnly: boolean) {
    const started = loadRequest.current;
    const current = ++serial.current;
    setLoading(false);
    setChecking(false);
    if (creditsOnly) {
      setCreditsIncomplete(true);
      setMessage(t("已停止创作者识别，已识别的标记已保留。"));
    } else {
      setListingCancelled(true);
    }
    void started?.then(({ revision }) => request("cancel", { revision, creditsOnly })).catch(error => {
      if (current === serial.current) setMessage(String(error));
    });
  }

  useEffect(() => {
    if (!connected) {
      if (ready.current) serial.current++;
      ready.current = false;
      setLoading(false);
      setChecking(false);
      setCleared(undefined);
      return;
    }
    if (!active || ready.current) return;
    ready.current = true;
    const startup = ++serial.current;
    void request<Options>("options").then(value => {
      if (serial.current !== startup) return;
      setOptions(value);
      picks.current = new Map((value.current ?? []).map(video => [video.key, video]));
      setSelected(picks.current);
      setCleared(undefined);
      return load({ site: value.site, page: 1, category: "", query: "", filters: {} });
    }).catch(error => {
      if (serial.current !== startup) return;
      ready.current = false;
      setFailure({ status: "error", message: String(error) });
    });
  }, [active, connected]);
  useEffect(() => {
    if (active && connected && options) void request<Options>("options").then(setOptions).catch(() => {});
  }, [active, connected]);
  useEffect(() => {
    if (review && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [review]);
  useEffect(() => {
    if (menu && decision.current && !decision.current.open) decision.current.showModal();
  }, [menu]);

  async function restore(action: "restore" | "discard") {
    if (action === "discard" && !(await confirm({
      title: t("丢弃上次选择"),
      description: t("丢弃上次选择，包括暂不可用的作品？"),
      confirmLabel: t("丢弃上次选择"),
      danger: true,
    }))) return;
    try {
      await write.current;
      const value = await request<Options>("previous", { action });
      setOptions(value);
      picks.current = new Map((value.current ?? []).map(video => [video.key, video]));
      setSelected(picks.current);
      setCleared(undefined);
      previousDialog.current?.close();
    } catch (problem) {
      previousDialog.current?.close();
      setMessage(String(problem));
    }
  }

  async function refreshFilters() {
    try {
      let start = true;
      while (ready.current) {
        const result = await request<{ filters?: Options["filters"] }>("filters", { start });
        if (result.filters) {
          setOptions(old => old && { ...old, filters: result.filters! });
          return;
        }
        start = false;
        await delay();
      }
    } catch (problem) { setMessage(String(problem)); }
  }

  async function selectResults() {
    const current = serial.current;
    if (scanning || !loadRequest.current) return;
    stopScan.current = false;
    setScanning(t("正在扫描筛选结果"));
    scanDialog.current?.showModal();
    try {
      const { revision } = await loadRequest.current;
      const { id } = await request<{ id: number }>("scan", { revision });
      while (current === serial.current) {
        const result = await request<{ status: string; page: number; count: number; done?: number; total?: number;
          videos: Video[]; marks: Record<string, Mark>; reason: string }>("scan-status", { id, cancel: stopScan.current });
        if (current !== serial.current || result.status === "stale") return;
        if (result.status === "ready") {
          const next = new Map(picks.current);
          let limited = false;
          for (const video of result.videos) {
            const mark = result.marks[video.key];
            if ((options?.skipDownloaded && (past.current.has(video.key) || mark?.local))
              || (options?.skipBlacklist && (mark?.membership === "black" || (mark && !mark.checked)))) continue;
            if (next.size >= 4000 && !next.has(video.key)) { limited = true; break; }
            next.set(video.key, video);
          }
          const added = next.size - picks.current.size;
          select(next);
          const reason = limited ? "已达 4000 项选择上限" : result.reason === "repeat" ? "遇到重复页"
            : result.reason === "limit" ? "已扫描 50 页" : result.reason === "cancel" ? "已停止扫描"
            : result.reason ? diagnostics[result.reason] || "部分页面加载失败" : "";
          setMessage([t("扫描 {n} 项，新增选择 {added} 项", { n: result.videos.length, added }), t(reason)].filter(Boolean).join(" · "));
          return;
        }
        setScanning(stopScan.current ? t("正在取消…") : result.total ? t("识别创作者") + " " + result.done + "/" + result.total
          : t("正在扫描筛选结果") + " · " + result.page + "/50 · " + result.count);
        await delay();
      }
    } catch (problem) { setMessage(String(problem)); }
    finally { setScanning(""); scanDialog.current?.close(); }
  }

  function select(next: Map<string, Video>, undo?: Map<string, Video>) {
    if (next.size > 4000) { setMessage(t("已达 4000 项选择上限")); return; }
    setCleared(undo);
    setReceipts(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => next.has(key))));
    setMessage("");
    setAllowUnknown(false);
    setSubmittedKeys([]);
    picks.current = next;
    setSelected(next);
    const operation = write.current.catch(() => {}).then(async () => {
      await request("select", { keys: [...next.keys()] });
    });
    write.current = operation;
    void operation.catch(async error => {
      if (write.current === operation) {
        try {
          const synced = await request<Options>("options");
          if (write.current === operation) {
            write.current = Promise.resolve();
            setOptions(synced);
            picks.current = new Map((synced.current ?? []).map(video => [video.key, video]));
            setSelected(picks.current);
            if (undo === undefined) setCleared(undefined);
          }
        } catch { /* keep error feedback from original failure */ }
      }
      setMessage(String(error));
    });
  }

  function toggle(video: Video) {
    const next = new Map(picks.current);
    if (next.has(video.key)) next.delete(video.key);
    else next.set(video.key, video);
    select(next);
  }

  function skipBulk(video: Video) {
    const mark = marks[video.key];
    return (options?.skipDownloaded && (history.get(video.key) === "past" || mark?.local))
      || (options?.skipBlacklist && (mark?.membership === "black" || (creditsIncomplete && !mark?.checked)));
  }

  function selectPage(items: Video[] = videos) {
    const next = new Map(picks.current);
    let skipped = 0;
    for (const video of items) {
      if (skipBulk(video)) {
        skipped++;
      } else {
        next.set(video.key, video);
      }
    }
    if (next.size > 4000) { setMessage(t("已达 4000 项选择上限")); return; }
    if (next.size !== picks.current.size) select(next);
    setMessage(skipped ? t("本页跳过 {n} 项，已保留之前的选择。", { n: skipped }) : "");
  }

  async function submit(start: boolean) {
    setCleared(undefined);
    setSubmitting(true);
    setSubmittedKeys([]);
    setMessage("");
    try {
      await write.current;
      const result = await request<Receipt[]>("submit", {
        keys: single ? [single.key] : [...picks.current.keys()], single: !!single, start, allowUnknown,
        options: batchPayload(single ? singleOptions : batchOptions),
        destination: (single ? singleFolder : batchDestination)?.trim() || undefined,
      });
      setAllowUnknown(false);
      setSubmittedKeys(result.filter(row => ["accepted", "duplicate"].includes(row.status)).map(row => row.key));
      setReceipts(Object.fromEntries(result.map(row => [row.key, row.status])));
      const next = new Map(picks.current);
      for (const receipt of result) if (receipt.status === "accepted") next.delete(receipt.key);
      picks.current = next;
      setSelected(next);
      const accepted = result.filter(row => row.status === "accepted").length;
      const left = single ? 1 - accepted : next.size;
      setMessage(left ? t("已提交 {n} 项，保留 {left} 项待处理。", { n: accepted, left })
        : t("已提交 {n} 项。", { n: accepted }));
      await downloadChanged();
      if (!left) {
        if (!single) {
          setBatchOptions({});
          setBatchDestination(undefined);
        }
        dialog.current?.close();
      }
    } catch (error) {
      setMessage(String(error));
    } finally { setSubmitting(false); }
  }

  async function open(video: Video) {
    try { await request("open", { key: video.key }); } catch (error) { setMessage(String(error)); }
  }

  async function openSite(site: string) {
    try { await request("open-site", { site }); } catch (error) { setMessage(String(error)); }
  }

  async function editCreator(video: Video, target: CreatorAction) {
    const artist = marks[video.key]?.artist;
    if (!artist && !target.startsWith("remove")) return;
    try {
      const result = await request<{ mark: Mark; refresh: boolean }>("creator", { key: video.key, artist, target });
      setMarks(previous => ({ ...previous, [video.key]: result.mark }));
      decision.current?.close();
      if (scope && result.refresh) await load(scope);
      setMessage(t(target.startsWith("remove") ? "已核对并移出名单" : target === "white" ? "{artist}已加入白名单。" : target === "black" ? "{artist}已加入黑名单。" : "{artist}已设为已忽略（不追踪）。", { artist: artist ?? "" }));
    } catch (error) { decision.current?.close(); setMessage(String(error)); }
  }

  const videos = loading || failure || listingCancelled ? [] : listing?.videos ?? [];
  const pageKeys = new Set(videos.map(video => video.key));
  const here = [...pageKeys].filter(key => selected.has(key)).length;
  const selectionSummary = t("本页 {here} 项 · 其他页面 {other} 项", { here, other: selected.size - here });
  const duplicates = [...selected.keys()].filter(key => receipts[key] === "duplicate");
  const blacklisted = [...selected.keys()].filter(key => receipts[key] === "blacklist");
  const choiceReady = connected && !loading && !listingCancelled && !failure && (!checking || !options?.skipBlacklist);
  const marquee = useMarquee(active && choiceReady && !!videos.length && !review,
    indices => selectPage(indices.map(index => videos[index])));
  const reason = String(failure?.diagnostic?.reason ?? "");
  const targetHost = String(failure?.diagnostic?.host ?? (scope?.site ? SITE_HOSTS[scope.site] ?? "" : ""));
  const hasCfOverride = failure?.diagnostic?.has_cf_override === true;
  const steps = recoverySteps[reason];
  return <main className="main discovery" hidden={!active}>
    <header className="page-header">
      <div><h1>{t("发现")}</h1><p>{scope?.site ? `${scope.site} · ${t("第 {page} 页", { page: scope.page })}` : t("选择站点查看作品")}</p></div>
    </header>
    <form className="discover-tools" onSubmit={event => {
      event.preventDefault();
      if (scope && connected) void load({ ...scope, page: 1, category: "", query: text,
        filters: scope.site === "JableTV" ? {} : scope.filters });
    }}>
      <select className="v-select" aria-label={t("站点")} value={scope?.site ?? ""} disabled={!options || !connected} onChange={event => {
        setText(""); setListing(undefined); setFilterOpen(false); setCardStudioOpen(false);
        void load({ site: event.target.value, page: 1, category: "", query: "", filters: {} });
      }}>
        {!options && <option value="">{t("站点")}</option>}
        {options?.sites.map(site => <option key={site}>{site}</option>)}
      </select>
      <SearchInput aria-keyshortcuts="Control+F" aria-label={t("搜索作品")} placeholder={t("搜索作品")} value={text} onChange={event => setText(event.target.value)} />
      <Button type="submit" disabled={!scope || !connected}>{t("搜索")}</Button>
      {!!listing?.categories.length && <select className="v-select" aria-label={t("作品分类")} value={scope?.category ?? ""} disabled={!connected || loading} onChange={event => {
        if (!scope) return;
        setText(""); setFilterOpen(false); setCardStudioOpen(false);
        void load({ ...scope, page: 1, category: event.target.value, query: "",
          filters: scope.site === "Pornhub" ? scope.filters : {} });
      }}>
        <option value="">{t("默认分类")}</option>
        {listing.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>}
      {(scope?.site === "Hanime1" || scope?.site === "Pornhub") && <Button type="button" aria-expanded={filterOpen} aria-pressed={filterOpen || filtersActive} onClick={() => {
        const next = !filterOpen;
        if (next && scope.site === "Hanime1") void refreshFilters();
        if (next) setCardStudioOpen(false);
        setTagSearch(""); setDraftFilters(scope.filters); setFilterOpen(next);
      }}><SlidersHorizontal size={15} aria-hidden="true" /> {t(filtersActive ? "筛选已启用" : "筛选")}</Button>}
      {scope?.site === "JableTV" && tags.length > 0 && <Button type="button" aria-label={t("按标签浏览")} disabled={!connected}
        aria-haspopup="dialog" onClick={() => { setTagQuery(""); tagDialog.current?.showModal(); }}>
        <Tags size={15} aria-hidden="true" /> {currentTag?.name || t("按标签浏览")}
      </Button>}
      {scope && <Button type="button" aria-label={t("刷新当前页")} title={t("刷新当前页")}
        disabled={!connected || loading} onClick={() => void load(scope)}><RefreshCw size={15} aria-hidden="true" /></Button>}
      <Button type="button" aria-expanded={cardStudioOpen} aria-pressed={cardStudioOpen}
        onClick={() => {
          const next = !cardStudioOpen;
          if (next) setFilterOpen(false);
          setCardStudioOpen(next);
        }}><LayoutGrid size={15} aria-hidden="true" /> {t("卡片样式")}</Button>
    </form>
    <div className="discover-subbar">
      {!!(options?.draft.length || options?.unavailable?.length) &&
        <Button onClick={() => previousDialog.current?.showModal()}>{t("上次选择")} ({(options?.draft.length ?? 0) + (options?.unavailable?.length ?? 0)})</Button>}
      <Button disabled={!choiceReady || !videos.length} onClick={() => void selectResults()}>{t("全选筛选结果")}</Button>
      <Button disabled={!choiceReady || !videos.length} onClick={() => selectPage()}>{t("全选本页")}</Button>
      {loading && <Button onClick={() => cancelLoad(false)}>{t("停止加载")}</Button>}
      {checking && <>
        <span role="status" className="discover-credit-status">
          {creditProgress ? t("正在补全创作者 {done}/{total}…", creditProgress) : t("正在识别本页创作者…")}
        </span>
        <Button onClick={() => cancelLoad(true)}>{t("停止识别")}</Button>
      </>}
    </div>
    {connectionError && <div className="notice danger" role="alert">{connectionError}
      <Button onClick={() => void reconnect()}>{t("重新连接")}</Button>
    </div>}
    {options?.draftError && <div className="notice" role="status">{t("上次选择无法读取。草稿文件已保留。")}</div>}
    {message && !review && <div className="downloads-notice-float" role="status">
      <span className="v-toast-dot" aria-hidden="true" />
      <span className="downloads-notice-text">{message}</span>
      {!!batchIds.length && <Button onClick={() => onTasks(batchIds)}>{t("查看本批任务")}</Button>}
      <Button aria-label={t("关闭提示")} onClick={() => setMessage("")}><X size={14} aria-hidden="true" /></Button>
    </div>}
    <div className="discover-stage" data-has-selection={(selected.size > 0 || !!cleared) ? "true" : undefined}>
    {cardStudioOpen && <section className="card-studio v-popover-panel" aria-label={t("作品卡片设置")}>
      <div className="v-popover-head">
        <strong>{t("作品卡片设置")}</strong>
        <Button type="button" aria-label={t("关闭")} onClick={() => setCardStudioOpen(false)}><X size={14} aria-hidden="true" /></Button>
      </div>
      <div className="card-studio-grid">
      <div className="card-studio-controls">
        <div className="card-studio-row">
          <span className="card-studio-label">{t("预设方案")}</span>
          <div className="card-studio-chips">
            {CARD_PRESETS.map(preset => {
              const activePreset = cardStyle.titlePosition === preset.style.titlePosition
                && cardStyle.actionsPosition === preset.style.actionsPosition
                && Math.abs(cardStyle.size - preset.style.size) <= 6
                && cardStyle.showCreatorButton === preset.style.showCreatorButton;
              return <Button key={preset.id} type="button" aria-pressed={activePreset}
                onClick={() => updateCardStyle(preset.style)}>{t(preset.label)}</Button>;
            })}
          </div>
        </div>
        <div className="card-studio-row">
          <label className="card-studio-label" htmlFor="card-size-slider">
            {t("卡片大小")} <strong className="card-size-value">{cardStyle.size} px</strong>
          </label>
          <div className="card-slider-wrap">
            <input id="card-size-slider" className="card-size-slider" type="range" min={160} max={380} step={4}
              value={cardStyle.size} onChange={event => updateCardStyle({ size: Number(event.target.value) })} />
            <div className="card-slider-ticks"><span>{t("紧凑")}</span><span>{t("标准")}</span><span>{t("宽大")}</span></div>
          </div>
        </div>
        <div className="card-studio-row">
          <span className="card-studio-label">{t("作品名称位置")}</span>
          <div className="card-studio-chips">
            <Button type="button" aria-pressed={cardStyle.titlePosition === "below"}
              onClick={() => updateCardStyle({ titlePosition: "below" })}>{t("图片下方")}</Button>
            <Button type="button" aria-pressed={cardStyle.titlePosition === "overlay"}
              onClick={() => updateCardStyle({ titlePosition: "overlay" })}>{t("悬浮在图片上")}</Button>
          </div>
        </div>
        <div className="card-studio-row">
          <span className="card-studio-label">{t("操作按钮位置")}</span>
          <div className="card-studio-chips">
            <Button type="button" aria-pressed={cardStyle.actionsPosition === "below"}
              onClick={() => updateCardStyle({ actionsPosition: "below" })}>{t("图片下方")}</Button>
            <Button type="button" aria-pressed={cardStyle.actionsPosition === "overlay"}
              onClick={() => updateCardStyle({ actionsPosition: "overlay" })}>{t("悬浮在图片上")}</Button>
          </div>
        </div>
        <div className="card-studio-toggle">
          <ToggleSwitch
            label={t("显示底部创作者按钮")}
            checked={cardStyle.showCreatorButton}
            onChange={checked => updateCardStyle({ showCreatorButton: checked })}
          />
          <span>{t("显示底部创作者按钮")}</span>
          <small>{t("默认隐藏，右键作品卡或点击作者角标即可管理名单")}</small>
        </div>
      </div>
      <div className="card-studio-preview">
        <span className="card-studio-preview-label">{t("实时预览")} · {cardStyle.size} px</span>
        <div className="card-studio-stage">
          <article className="video-card" data-status="queued" data-membership="white"
            data-title-pos={cardStyle.titlePosition} data-actions-pos={cardStyle.actionsPosition}
            style={{ width: `${Math.min(cardStyle.size, 320)}px` }}>
            <div className="video-media-wrap">
              <div className="video-pick">
                <div className="video-cover card-preview-art">
                  <div className="video-marks">
                    <span className="mark-download">{t("下载中")}</span>
                    <span>{t("中文字幕")}</span>
                    <span className="mark-white">{t("白名单作者")}</span>
                  </div>
                  {cardStyle.titlePosition === "overlay" ? (
                    <div className="video-cover-overlay">
                      <span className="video-title">{t("示例作品 · 1080p 完整收藏版")}</span>
                      <span className="mark-duration">24:18</span>
                    </div>
                  ) : (
                    <span className="mark-duration">24:18</span>
                  )}
                </div>
              </div>
              <span className="mark-artist">Studio Polaris</span>
              {cardStyle.actionsPosition === "overlay" && (
                <div className="video-actions is-overlay">
                  <Button type="button" tabIndex={-1} aria-label={t("单独下载")}><Download size={14} /></Button>
                  <Button type="button" tabIndex={-1} aria-label={t("在浏览器中打开")}><ExternalLink size={14} /></Button>
                  {cardStyle.showCreatorButton && <Button type="button" tabIndex={-1}>{t("创作者")}</Button>}
                </div>
              )}
            </div>
            {cardStyle.titlePosition === "below" && (
              <span className="video-title">{t("示例作品 · 1080p 完整收藏版")}</span>
            )}
            {cardStyle.actionsPosition === "below" && (
              <div className="video-actions">
                <Button type="button" tabIndex={-1} aria-label={t("单独下载")}><Download size={14} /></Button>
                <Button type="button" tabIndex={-1} aria-label={t("在浏览器中打开")}><ExternalLink size={14} /></Button>
                {cardStyle.showCreatorButton && <Button type="button" tabIndex={-1}>{t("创作者")}</Button>}
              </div>
            )}
          </article>
        </div>
      </div>
      </div>
    </section>}
    {filterOpen && scope && <section className="discover-filters v-popover-panel"
      aria-label={scope.site === "Hanime1" ? t("Hanime1 筛选") : `${scope.site} · ${t("筛选")}`}>
      <div className="v-popover-head">
        <strong>{scope.site === "Hanime1" ? t("Hanime1 筛选") : `${scope.site} · ${t("筛选")}`}</strong>
        <Button type="button" aria-label={t("关闭")} onClick={() => setFilterOpen(false)}><X size={14} aria-hidden="true" /></Button>
      </div>
      <div className="discover-filters-grid">
      {scope.site === "Hanime1" ? <>
        {filters.map(([key, catalog, name]) => <label key={key}>{t(name)}<select className="v-select"
          value={String(draftFilters[key] ?? "")} onChange={event => setDraftFilters({ ...draftFilters, [key]: event.target.value })}>
          <option value="">{t("不限")}</option>
          {options?.filters[catalog].filter(Boolean).map(value => <option key={value}>{value}</option>)}
        </select></label>)}
        <label>{t("搜索标签")}<input className="v-input" type="search" value={tagSearch} onChange={event => setTagSearch(event.target.value)} /></label>
        <label>{t("标签")}<select className="v-select" multiple value={(draftFilters.tags as string[] | undefined) ?? []}
          onChange={event => setDraftFilters({ ...draftFilters, tags: Array.from(event.target.selectedOptions, item => item.value) })}>
          {options?.filters.tags.map(value => <option key={value}
            hidden={!value.toLocaleLowerCase().includes(tagSearch.trim().toLocaleLowerCase()) && !draftFilters.tags?.includes(value)}>{value}</option>)}
        </select></label>
      </> : pornhubFields.map(([key, name]) => <label key={key}>{t(name)}<select className="v-select"
        value={String(draftFilters[key] ?? "")} onChange={event => setDraftFilters({ ...draftFilters, [key]: event.target.value })}>
        {options?.pornhubFilters?.[key]?.map(choice =>
          <option key={choice.value} value={choice.value}>{t(choice.label)}</option>)}
      </select></label>)}
      </div>
      <div className="v-popover-foot">
        <Button onClick={() => setDraftFilters({})}>{t("重置筛选")}</Button>
        <Button className="primary" onClick={() => {
          setFilterOpen(false);
          const query = text.trim();
          void load({ ...scope, page: 1, category: scope.site === "Pornhub" && !query ? scope.category : "",
            query, filters: draftFilters });
        }}>{t("应用筛选")}</Button>
      </div>
    </section>}
    <div className="discover-body" ref={grid} {...marquee.handlers} data-marquee={marquee.shift} aria-busy={loading}>
      {marquee.shift && <span role="status" className="marquee-mode"><SquareDashedMousePointer size={16}/>Shift · {t("拖动框选")}</span>}
      {marquee.box && <div className="marquee-box" style={marquee.box} />}

      {listingCancelled ? <section className="discover-state" role="status">
        <h2>{t("已停止加载作品")}</h2>
        {scope && <Button onClick={() => void load(scope)} disabled={!connected}>{t("重试")}</Button>}
      </section> : failure ? <section className="discover-state discover-error-card" role="alert">
        <h2>{t("无法加载作品")}{scope && ` · ${scope.site} · ${t("第 {page} 页", { page: scope.page })}`}</h2>
        <p>{t(diagnostics[reason] || (reason === "unknown" ? "未能确定故障原因" : failure.message))}</p>
        {diagnostics[reason] && failure.message
          && !["请求失败。请查看连接诊断或稍后重试。", "站点列表请求超时。"].includes(failure.message)
          && failure.message !== t(diagnostics[reason]) &&
          <p className="failure-detail">{t(failure.message)}</p>}
        {failure.diagnostic && <dl className="discover-diagnostic">
          {failure.diagnostic.type && <div><dt>{t("错误类型")}</dt><dd>{failure.diagnostic.type}</dd></div>}
          {failure.diagnostic.site && <div><dt>{t("站点")}</dt><dd>{failure.diagnostic.site}</dd></div>}
          {failure.diagnostic.stage && <div><dt>{t("阶段")}</dt><dd>{t(connectionStages[String(failure.diagnostic.stage)] || String(failure.diagnostic.stage))}</dd></div>}
          {failure.diagnostic.proxy && <div><dt>{t("连接方式")}</dt><dd>{t(connectionModes[String(failure.diagnostic.proxy)] || String(failure.diagnostic.proxy))}</dd></div>}
          {!!failure.diagnostic.status && <div><dt>{t("HTTP 状态")}</dt><dd>{failure.diagnostic.status}</dd></div>}
          {typeof failure.diagnostic.elapsed_ms === "number" &&
            <div><dt>{t("耗时")}</dt><dd>{t("{n} 秒", { n: (failure.diagnostic.elapsed_ms / 1000).toFixed(1) })}</dd></div>}
        </dl>}
        {reason === "challenge" && hasCfOverride && <p className="discover-error-alert" role="alert">
          {t("已保存的 cf_clearance 可能已过期，或与当前代理出口 IP / 浏览器 User-Agent 不一致，请重新获取或清除后再试。")}
        </p>}
        {!!failure.diagnostic?.retry_after ? <p>{t("建议等待 {n} 秒后重试。", { n: String(failure.diagnostic.retry_after) })}</p>
          : steps?.length ? <ol className="discover-error-steps">{steps.map(step => <li key={step}>{t(step)}</li>)}</ol>
          : <p>{t(recovery[reason] || "请检查网络与代理设置，或在浏览器中确认站点可用。")}</p>}
        <div className="actions">
          {scope && <Button className="primary" onClick={() => void load(scope)} disabled={!connected}>{t("重试")}</Button>}
          {(reason === "challenge" || reason === "forbidden") && onSiteAccess && CF_OVERRIDE_HOSTS.has(targetHost) &&
            <Button onClick={() => onSiteAccess(targetHost)}>{t("配置站点凭据")}</Button>}
          {reason === "page" && onCheckUpdate && <Button onClick={onCheckUpdate}>{t("检查更新")}</Button>}
          <Button onClick={onProxy}>{t("打开代理设置")}</Button>
          {scope?.site && <Button onClick={() => void openSite(scope.site)} disabled={!connected}>{t("在浏览器中打开站点")}</Button>}
          {failure.diagnostic && <Button onClick={() => {
            void navigator.clipboard.writeText(JSON.stringify(failure.diagnostic, null, 2))
              .then(() => setMessage(t("已复制连接诊断。"))).catch(error => setMessage(String(error)));
          }}>{t("复制连接诊断")}</Button>}
        </div>
      </section> : loading ? <div className="discover-grid" style={{ "--card-min": `${cardStyle.size}px` } as CSSProperties} role="status" aria-label={t("正在加载作品")}>
        {Array.from({ length: 8 }, (_, index) => <div className="discover-placeholder" key={index} />)}
      </div> : videos.length ? <div className="discover-grid" style={{ "--card-min": `${cardStyle.size}px` } as CSSProperties}>{videos.map((video, index) => {
        const mark = marks[video.key];
        const status = mark?.local ? "past" : history.get(video.key) ?? "";
        const actionButtons = <>
          <Button title={t("单独下载")} aria-label={t("单独下载") + " · " + video.title} disabled={!connected}
            onClick={() => {
              setSingle(video); setSingleOptions({}); setSingleFolder(undefined);
              setReceipts({}); setSubmittedKeys([]); setMessage(""); setReview(true);
            }}><Download size={15} /></Button>
          {taskIds.has(video.key) && <Button onClick={() => onTasks([taskIds.get(video.key)!])}>{t("查看任务")}</Button>}
          <Button title={t("在浏览器中打开")} aria-label={t("打开 {title}", { title: video.title })} disabled={!connected}
            onClick={() => void open(video)}><ExternalLink size={15} /></Button>
          {cardStyle.showCreatorButton && scope?.site === "Hanime1" && (
            <Button disabled={!connected} onClick={() => { setConfirmed(undefined); setMenu(video); }}>{t("创作者")}</Button>
          )}
        </>;
        return <article key={video.key} className="video-card" data-status={status} data-membership={mark?.membership}
          data-selected={selected.has(video.key)} data-preview={marquee.hits.has(index) && !skipBulk(video)} data-title-pos={cardStyle.titlePosition}
          data-actions-pos={cardStyle.actionsPosition}
          onContextMenu={event => {
            if (scope?.site !== "Hanime1") return;
            event.preventDefault(); setConfirmed(undefined); setMenu(video);
          }}>
          <div className="video-media-wrap">
            <button type="button" className="video-pick" aria-pressed={selected.has(video.key)}
              aria-label={t("选择 {title}", { title: video.title })} title={t("单击切换选择，按住 Shift 拖动框选")} onClick={event => { if (!event.shiftKey) toggle(video); }} disabled={!connected}>
              <div className="video-cover"><Cover key={video.thumbnail} video={video} eager={index < 12} />
                <div className="video-marks">
                  {status && <span className={status === "incomplete" ? "mark-incomplete" : "mark-download"}>{t(status === "incomplete" ? "未完成" : status === "past" ? "下载过" : "下载中")}</span>}
                  {video.version && <span>{t(video.version === "uncensored" ? "无码" : "中文字幕")}</span>}
                  {mark?.membership && <span className={`mark-${mark.membership}`}>
                    {t(mark.membership === "white" ? "白名单作者" : mark.membership === "black" ? "黑名单作者" : "已忽略作者")}</span>}
                </div>
                {cardStyle.titlePosition === "overlay" ? (
                  <div className="video-cover-overlay">
                    <span className="video-title" title={video.title}>{video.title}</span>
                    {video.duration && <span className="mark-duration">{video.duration}</span>}
                  </div>
                ) : (
                  video.duration && <span className="mark-duration">{video.duration}</span>
                )}
              </div>
            </button>
            {selected.has(video.key) && <span className="video-check-badge" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
            {mark?.artist && (scope?.site === "Hanime1" ? (
              <button type="button" className="mark-artist"
                title={`${mark.artist} · ${t("右键或点击管理名单")}`}
                onClick={event => { event.stopPropagation(); setConfirmed(undefined); setMenu(video); }}>{mark.artist}</button>
            ) : (
              <span className="mark-artist" title={mark.artist}>{mark.artist}</span>
            ))}
            {cardStyle.actionsPosition === "overlay" && <div className="video-actions is-overlay">{actionButtons}</div>}
          </div>
          {cardStyle.titlePosition === "below" && (
            <button type="button" className="video-title-pick" title={t("单击切换选择，按住 Shift 拖动框选")} onClick={event => { if (!event.shiftKey) toggle(video); }} disabled={!connected}>
              <span className="video-title" title={video.title}>{video.title}</span>
            </button>
          )}
          {cardStyle.actionsPosition === "below" && <div className="video-actions">{actionButtons}</div>}
        </article>;
      })}</div> : <section className="discover-state"><Film size={26} /><h2>{t(scope ? "这一页没有作品" : connected ? "正在加载站点" : "正在等待下载服务")}</h2>
        {scope && <p>{t(scope.page > 1 ? "可返回上一页继续查看。" : "换一个搜索词或分类试试。")}</p>}
      </section>}
    </div>
    {(selected.size > 0 || !!cleared) && <div className="discover-actions v-floating-dock" role="region" aria-label={t("批量操作")}>
      {selected.size > 0 ? <>
        <span className="selection-count v-dock-count" role="status">{selectionSummary}</span>
        <span className="v-dock-sep" aria-hidden="true" />
        <Button disabled={loading || !!failure || listingCancelled || !videos.some(video => selected.has(video.key))} onClick={() => {
          const next = new Map(picks.current);
          videos.forEach(video => next.delete(video.key));
          select(next);
        }}>{t("取消本页选择")}</Button>
        <Button disabled={!connected} onClick={() => select(new Map(), picks.current)}>{t("清除全部选择")}</Button>
        <Button className="primary" disabled={!connected} onClick={() => { setMessage(""); setSubmittedKeys([]); setReview(true); }}>
          {t("审核选择")} · {selected.size}
        </Button>
      </> : cleared && <Button disabled={!connected} onClick={() => select(cleared)}>{t("撤销清空（{n}）", { n: cleared.size })}</Button>}
    </div>}
    </div>
    {scope && <footer className="discover-pagination">
      <Button disabled={!connected || loading || scope.page <= 1} onClick={() => void load({ ...scope, page: scope.page - 1 })}><ChevronLeft size={16} /> {t("上一页")}</Button>
      <span>{t("第 {page} 页", { page: scope.page })}</span>
      <Button disabled={!connected || loading || listingCancelled || !!failure || !listing?.hasNext || scope.page >= 10000} onClick={() => void load({ ...scope, page: scope.page + 1 })}>{t("下一页")} <ChevronRight size={16} /></Button>
      <form className="page-jump" onSubmit={event => {
        event.preventDefault();
        if (connected && !loading && validPage) void load({ ...scope, page: pageTarget });
      }}>
        <input aria-label={t("目标页码")} placeholder={t("页码")} inputMode="numeric" value={jumpPage}
          maxLength={5} onChange={event => setJumpPage(event.target.value)} />
        <Button type="submit" disabled={!connected || loading || !validPage}>{t("跳转")}</Button>
      </form>
    </footer>}
    <dialog className="discover-dialog" ref={tagDialog} aria-labelledby="browse-tags-title">
      <header><h2 id="browse-tags-title">{t("按标签浏览")}</h2>
        <Button aria-label={t("关闭")} onClick={() => tagDialog.current?.close()}><X size={17} /></Button></header>
      <SearchInput autoFocus aria-label={t("搜索标签")} placeholder={t("搜索标签")} value={tagQuery}
        onChange={event => setTagQuery(event.target.value)} />
      {currentTag && <Button disabled={!connected} onClick={() => {
        tagDialog.current?.close();
        setText("");
        if (scope) void load({ ...scope, page: 1, query: "", category: "", filters: {} });
      }}>{t("清除标签筛选")}</Button>}
      {matchingTags.length ? <ul>{matchingTags.map(tag => <li key={tag.slug}>
        <Button className="browse-tag-option" disabled={!connected} onClick={() => {
          tagDialog.current?.close();
          setText("");
          if (scope) void load({ ...scope, page: 1, query: "", category: "", filters: { tag: tag.slug } });
        }}>{tag.name} <small>{tag.group}</small></Button>
      </li>)}</ul> : <p>{t("没有匹配的标签。")}</p>}
    </dialog>
    <dialog className="discover-dialog" ref={previousDialog} aria-label={t("上次选择")}>
      <h2>{t("上次选择")}</h2>
      <ul>{options?.draft.map(video => <li key={video.key}>{video.title}</li>)}
        {options?.unavailable?.map((title, i) => <li key={i}>{title} · {t("暂不可用")}</li>)}</ul>
      <footer className="actions">
        <Button onClick={() => previousDialog.current?.close()}>{t("返回")}</Button>
        <Button onClick={() => void restore("discard")}>{t("丢弃上次选择")}</Button>
        <Button disabled={!options?.draft.length} onClick={() => void restore("restore")}>{t("恢复可用作品")}</Button>
      </footer>
    </dialog>
    <dialog className="discover-dialog" ref={scanDialog} aria-label={t("全选筛选结果")}
      onCancel={event => { event.preventDefault(); stopScan.current = true; }}>
      <p role="status">{scanning}</p><progress />
      <footer className="actions"><Button onClick={() => { stopScan.current = true; }}>{t("停止扫描")}</Button></footer>
    </dialog>
    <dialog className="discover-dialog" ref={dialog} aria-labelledby="review-title" onCancel={event => {
      if (submitting) event.preventDefault();
    }} onClose={() => { setReview(false); setSingle(undefined); setAllowUnknown(false); }}>
      <header><h2 id="review-title">{t("审核下载 · {n} 项", { n: single ? 1 : selected.size })}</h2>
        <Button aria-label={t("关闭审核")} disabled={submitting} onClick={() => dialog.current?.close()}><X size={17} /></Button></header>
      {review && !single && <div className="actions">
        <span className="selection-count">{selectionSummary}</span>
        {!!duplicates.length && <Button disabled={submitting} onClick={() => {
          const next = new Map(picks.current);
          duplicates.forEach(key => next.delete(key));
          select(next);
          setMessage("");
          if (!next.size) dialog.current?.close();
        }}>{t("取消选择已有任务（{n}）", { n: duplicates.length })}</Button>}
        {!!blacklisted.length && <Button disabled={submitting} onClick={() => {
          const next = new Map(picks.current);
          blacklisted.forEach(key => next.delete(key));
          select(next);
          setMessage("");
          if (!next.size) dialog.current?.close();
        }}>{t("取消选择黑名单项（{n}）", { n: blacklisted.length })}</Button>}
      </div>}
      <BatchOptionsPanel language={language} value={single ? singleOptions : batchOptions} onChange={single ? setSingleOptions : setBatchOptions}
        disabled={submitting} folder={single ? { value: singleFolder, onChange: setSingleFolder } : { value: batchDestination, onChange: setBatchDestination }} />
      <ul>{review && (single ? [single] : [...selected.values()]).map(video => <li key={video.key}><div>{video.title}
        {!single && !pageKeys.has(video.key) && <small>{t("不在当前页")}</small>}
        {receipts[video.key] && <small>{t(labels[receipts[video.key]] || "暂未提交")}</small>}</div>
        {!single && <Button disabled={submitting} aria-label={t("移除 {title}", { title: video.title })} onClick={() => toggle(video)}><X size={15} /></Button>}
      </li>)}</ul>
      {(single ? [single] : [...selected.values()]).some(video => receipts[video.key] === "confirm_creator") && <label>
        <input type="checkbox" checked={allowUnknown} onChange={event => setAllowUnknown(event.target.checked)} /> {t("确认继续下载创作者待确认的作品")}
      </label>}
      {(single ? [single] : [...selected.values()]).some(video => receipts[video.key] === "unknown_creator") && <p role="note">
        {t("部分作品暂无法识别创作者，已按「设置 → 追踪 → 无法识别创作者时：暂不提交」拦下；无需关闭黑名单拦截，可改为「询问后提交」以按次放行。")}
      </p>}
      {review && message && <p role="status">{message}
        {!!batchIds.length && <Button disabled={submitting} onClick={() => {
          dialog.current?.close(); onTasks(batchIds);
        }}>{t("查看本批任务")}</Button>}
      </p>}
      <footer className="actions">
        <Button disabled={!connected || submitting || (!single && !selected.size)} onClick={() => void submit(false)}>{t("存入待下载")}</Button>
        <Button className="primary" disabled={!connected || submitting || (!single && !selected.size)} onClick={() => void submit(true)}>
          {t(submitting ? "提交中…" : paused ? "加入队列等待恢复" : "开始下载")}</Button>
      </footer>
    </dialog>
    <dialog className="discover-dialog creator-dialog" ref={decision} aria-labelledby="creator-title" onClose={() => setMenu(undefined)}>
      {menu && <><header><h2 id="creator-title">{t("创作者名单")}</h2>
        <Button aria-label={t("关闭创作者名单")} onClick={() => decision.current?.close()}><X size={17} /></Button></header>
        <p>{marks[menu.key]?.artist || t("创作者待确认")}</p>
        <footer className="actions">
          {confirmed ? <Button onClick={() => void editCreator(menu, confirmed)}>
            {t(confirmed.startsWith("remove") ? "确认移出名单" : confirmed === "white" ? "确认加入白名单" : confirmed === "black" ? "确认加入黑名单" : "确认设为已忽略")}</Button> : <>
            {(["white", "black", "ignore"] as const).map(list => {
              const remove = marks[menu.key]?.membership === list;
              const removeAction: CreatorAction = list === "white" ? "remove_white" : list === "black" ? "remove_black" : "remove_ignore";
              const label = remove
                ? (list === "white" ? "移出白名单" : list === "black" ? "移出黑名单" : "移出已忽略")
                : (list === "white" ? "加入白名单" : list === "black" ? "加入黑名单" : "设为已忽略");
              return <Button key={list} disabled={!marks[menu.key]?.artist && !remove}
                onClick={() => setConfirmed(remove ? removeAction : list)}>
                {t(label)}</Button>;
            })}
            {!marks[menu.key]?.artist && !marks[menu.key]?.membership &&
              <Button onClick={() => setConfirmed("remove")}>{t("核对并移出名单")}</Button>}
          </>}
        </footer></>}
    </dialog>
  </main>;
}
