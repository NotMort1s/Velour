import { Button, SearchInput } from "@spacedrive/primitives";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight, ExternalLink, Film, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

type Video = { key: string; url: string; title: string; thumbnail: string; duration: string; version: string };
type Mark = { artist?: string; membership?: string; checked?: boolean; local?: boolean };
type Category = { id: string; name: string };
type Options = {
  sites: string[]; site: string; filters: Record<string, string[]>; draft: Video[];
  skipDownloaded: boolean; skipBlacklist: boolean; draftError: boolean;
};
type Listing = { status: "ready"; page: number; hasNext: boolean; categories: Category[]; videos: Video[]; marks?: Record<string, Mark> };
type Failure = { status: "error"; message: string; diagnostic?: Record<string, string | number> };
type Scope = { site: string; query: string; page: number; category: string; filters: Record<string, string | string[]> };
type QueueRow = { workKey: string; local: boolean; video: string; queued: boolean };
type Receipt = { key: string; status: string };
type Pending = { status: "loading" | "stale" };

const request = <T,>(method: string, params = {}) => invoke<T>("core_request", { method: `browse.${method}`, params });
const delay = () => new Promise<void>(resolve => setTimeout(resolve, 220));
const filters = [["genre", "genres", "类型"], ["sort", "sorts", "排序"], ["date", "dates", "日期"], ["duration", "durations", "时长"]];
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
const recovery: Record<string, string> = {
  timeout: "可在「设置 → 连接」核对代理方式，再重试。",
  network: "可先用浏览器确认站点是否可访问，再核对应用的连接设置。",
  proxy: "请在「设置 → 连接」核对代理状态与地址。",
  page: "可打开站点核对页面是否正常，再重试当前筛选。",
  challenge: "请先在系统浏览器中检查该站点的访问状态。",
  rate: "请稍后重试，避免连续刷新。",
};

function Cover({ video }: { video: Video }) {
  const [broken, setBroken] = useState(false);
  return video.thumbnail && !broken
    ? <img src={video.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <Film size={27} aria-hidden="true" />;
}

export function Discovery({ active, connected, connectionError, reconnect, rows, downloadChanged }:
  { active: boolean; connected: boolean; connectionError: string; reconnect: () => Promise<void>;
    rows: QueueRow[]; downloadChanged: () => Promise<void> }) {
  const [options, setOptions] = useState<Options>();
  const [scope, setScope] = useState<Scope>();
  const [text, setText] = useState("");
  const [listing, setListing] = useState<Listing>();
  const [failure, setFailure] = useState<Failure>();
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [checking, setChecking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [draftFilters, setDraftFilters] = useState<Scope["filters"]>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState(new Map<string, Video>());
  const picks = useRef(selected);
  const write = useRef(Promise.resolve());
  const [review, setReview] = useState(false);
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [allowUnknown, setAllowUnknown] = useState(false);
  const [menu, setMenu] = useState<Video>();
  const [confirmed, setConfirmed] = useState<"white" | "black">();
  const dialog = useRef<HTMLDialogElement>(null);
  const decision = useRef<HTMLDialogElement>(null);
  const serial = useRef(0);
  const grid = useRef<HTMLDivElement>(null);
  const ready = useRef(false);

  const history = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.local) continue;
      if (row.video === "succeeded") map.set(row.workKey, "past");
      else if (row.queued && !map.has(row.workKey)) map.set(row.workKey, "queued");
    }
    return map;
  }, [rows]);

  async function load(next: Scope) {
    const current = ++serial.current;
    let listingReady = false;
    setScope(next);
    setLoading(true);
    setFailure(undefined);
    setMarks({});
    setChecking(false);
    setMessage("");
    try {
      const { revision } = await request<{ revision: number }>("load", next);
      while (current === serial.current) {
        const reply = await request<Listing | Failure | Pending>("status", { revision });
        if (current !== serial.current) return;
        if (reply.status === "error") { setFailure(reply); return; }
        if (reply.status === "stale") return;
        if (reply.status === "ready") {
          listingReady = true;
          setListing(reply);
          setMarks(reply.marks ?? {});
          grid.current?.scrollTo(0, 0);
          setLoading(false);
          if (next.site !== "Hanime1" || !reply.videos.length) return;
          setChecking(true);
          while (current === serial.current) {
            const credit = await request<Pending | { status: "ready"; marks: Record<string, Mark> }>("credits", { revision });
            if (current !== serial.current) return;
            if (credit.status === "ready") { setMarks(credit.marks); return; }
            if (credit.status === "stale") return;
            await delay();
          }
          return;
        }
        await delay();
      }
    } catch (error) {
      if (current === serial.current) {
        if (listingReady) setMessage("部分创作者暂时无法识别。");
        else setFailure({ status: "error", message: String(error) });
      }
    } finally {
      if (current === serial.current) {
        setLoading(false);
        setChecking(false);
      }
    }
  }

  useEffect(() => {
    if (!connected) {
      if (ready.current) serial.current++;
      ready.current = false;
      setLoading(false);
      setChecking(false);
      return;
    }
    if (!active || ready.current) return;
    ready.current = true;
    const startup = ++serial.current;
    void request<Options>("options").then(value => {
      if (serial.current !== startup) return;
      setOptions(value);
      picks.current = new Map(value.draft.map(video => [video.key, video]));
      setSelected(picks.current);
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

  function select(next: Map<string, Video>) {
    picks.current = next;
    setSelected(next);
    const operation = write.current.catch(() => {}).then(async () => {
      await request("select", { keys: [...next.keys()] });
    });
    write.current = operation;
    void operation.catch(error => setMessage(String(error)));
  }

  function toggle(video: Video) {
    const next = new Map(picks.current);
    if (next.has(video.key)) next.delete(video.key); else next.set(video.key, video);
    select(next);
  }

  function selectPage() {
    const next = new Map(picks.current);
    let skipped = 0;
    for (const video of listing?.videos ?? []) {
      if ((options?.skipDownloaded && (history.get(video.key) === "past" || marks[video.key]?.local))
          || (options?.skipBlacklist && marks[video.key]?.membership === "black")) {
        skipped++;
      } else {
        next.set(video.key, video);
      }
    }
    select(next);
    setMessage(skipped ? `本页跳过 ${skipped} 项，已保留之前的选择。` : "");
  }

  async function submit(start: boolean) {
    setSubmitting(true);
    setMessage("");
    try {
      await write.current;
      const result = await request<Receipt[]>("submit", { keys: [...picks.current.keys()], start, allowUnknown });
      setReceipts(Object.fromEntries(result.map(row => [row.key, row.status])));
      const next = new Map(picks.current);
      for (const receipt of result) if (receipt.status === "accepted") next.delete(receipt.key);
      picks.current = next;
      setSelected(next);
      const accepted = result.length - next.size;
      setMessage(`已提交 ${accepted} 项${next.size ? `，保留 ${next.size} 项待处理` : ""}。`);
      await downloadChanged();
      if (!next.size) dialog.current?.close();
    } catch (error) {
      setMessage(String(error));
    } finally { setSubmitting(false); }
  }

  async function open(video: Video) {
    try { await request("open", { key: video.key }); } catch (error) { setMessage(String(error)); }
  }

  async function editCreator(video: Video, target: "white" | "black") {
    const artist = marks[video.key]?.artist;
    if (!artist) return;
    try {
      const result = await request<{ mark: Mark; refresh: boolean }>("creator", { key: video.key, artist, target });
      setMarks(previous => ({ ...previous, [video.key]: result.mark }));
      decision.current?.close();
      if (scope && result.refresh) await load(scope);
      setMessage(`${artist}已加入${target === "white" ? "白名单" : "黑名单"}。`);
    } catch (error) { decision.current?.close(); setMessage(String(error)); }
  }

  const videos = listing?.videos ?? [];
  const choiceReady = connected && !loading && !failure && (!checking || !options?.skipBlacklist);
  return <main className="main discovery" hidden={!active}>
    <header className="page-header">
      <div><h1>发现</h1><p>{scope?.site ? `${scope.site} · 第 ${scope.page} 页` : "选择站点查看作品"}</p></div>
      <Button className="primary" disabled={!selected.size || !connected} onClick={() => { setReceipts({}); setReview(true); }}>
        审核选择{selected.size ? ` · ${selected.size}` : ""}
      </Button>
    </header>
    <form className="discover-tools" onSubmit={event => {
      event.preventDefault();
      if (scope && connected) void load({ ...scope, page: 1, category: "", query: text });
    }}>
      <select aria-label="站点" value={scope?.site ?? ""} disabled={!options || !connected} onChange={event => {
        setText(""); setListing(undefined); setFilterOpen(false);
        void load({ site: event.target.value, page: 1, category: "", query: "", filters: {} });
      }}>
        {!options && <option value="">站点</option>}
        {options?.sites.map(site => <option key={site}>{site}</option>)}
      </select>
      <SearchInput aria-label="搜索作品" placeholder="搜索作品" value={text} onChange={event => setText(event.target.value)} />
      <Button type="submit" disabled={!scope || !connected}>搜索</Button>
      {!!listing?.categories.length && <select aria-label="作品分类" value={scope?.category ?? ""} disabled={!connected} onChange={event => {
        if (!scope) return;
        setText(""); setFilterOpen(false);
        void load({ ...scope, page: 1, category: event.target.value, query: "", filters: {} });
      }}>
        <option value="">默认分类</option>
        {listing.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>}
      {scope?.site === "Hanime1" && <Button aria-expanded={filterOpen} onClick={() => {
        setDraftFilters(scope.filters); setFilterOpen(!filterOpen);
      }}><SlidersHorizontal size={16} /> 筛选</Button>}
    </form>
    {filterOpen && scope && <section className="discover-filters" aria-label="Hanime1 筛选">
      {filters.map(([key, catalog, name]) => <label key={key}>{name}<select
        value={String(draftFilters[key] ?? "")} onChange={event => setDraftFilters({ ...draftFilters, [key]: event.target.value })}>
        <option value="">不限</option>
        {options?.filters[catalog].filter(Boolean).map(value => <option key={value}>{value}</option>)}
      </select></label>)}
      <label>标签<select multiple value={(draftFilters.tags as string[] | undefined) ?? []}
        onChange={event => setDraftFilters({ ...draftFilters, tags: Array.from(event.target.selectedOptions, item => item.value) })}>
        {options?.filters.tags.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <Button onClick={() => {
        setFilterOpen(false);
        void load({ ...scope, page: 1, category: "", query: text, filters: draftFilters });
      }}>应用筛选</Button>
    </section>}
    <div className="discover-actions">
      <Button disabled={!choiceReady || !videos.length} onClick={selectPage}>全选本页</Button>
      <Button disabled={!videos.some(video => selected.has(video.key))} onClick={() => {
        const next = new Map(picks.current);
        videos.forEach(video => next.delete(video.key));
        select(next);
      }}>取消本页选择</Button>
      {checking && <span role="status">正在识别本页创作者…</span>}
    </div>
    {connectionError && <div className="notice danger" role="alert">{connectionError}
      <Button onClick={() => void reconnect()}>重新连接</Button>
    </div>}
    {message && !review && <div className="notice" role="status">{message}</div>}
    {options?.draftError && <div className="notice" role="status">上次选择无法读取。草稿文件已保留。</div>}
    <div className="discover-body" ref={grid} aria-busy={loading}>
      {failure ? <section className="discover-state" role="alert">
        <h2>无法加载作品</h2>
        <p>{diagnostics[String(failure.diagnostic?.reason)] || failure.message}</p>
        {failure.diagnostic && <dl className="discover-diagnostic">
          {failure.diagnostic.site && <div><dt>站点</dt><dd>{failure.diagnostic.site}</dd></div>}
          {failure.diagnostic.stage && <div><dt>阶段</dt><dd>{connectionStages[String(failure.diagnostic.stage)] || failure.diagnostic.stage}</dd></div>}
          {failure.diagnostic.proxy && <div><dt>连接方式</dt><dd>{connectionModes[String(failure.diagnostic.proxy)] || failure.diagnostic.proxy}</dd></div>}
          {!!failure.diagnostic.status && <div><dt>HTTP 状态</dt><dd>{failure.diagnostic.status}</dd></div>}
          {typeof failure.diagnostic.elapsed_ms === "number" &&
            <div><dt>耗时</dt><dd>{(failure.diagnostic.elapsed_ms / 1000).toFixed(1)} 秒</dd></div>}
        </dl>}
        {!!failure.diagnostic?.retry_after ? <p>建议等待 {failure.diagnostic.retry_after} 秒后重试。</p>
          : recovery[String(failure.diagnostic?.reason)] && <p>{recovery[String(failure.diagnostic?.reason)]}</p>}
        <div className="actions">
          {scope && <Button onClick={() => void load(scope)} disabled={!connected}>重试</Button>}
          {failure.diagnostic && <Button onClick={() => {
            void navigator.clipboard.writeText(JSON.stringify(failure.diagnostic, null, 2))
              .then(() => setMessage("已复制连接诊断。")).catch(error => setMessage(String(error)));
          }}>复制连接诊断</Button>}
        </div>
      </section> : loading ? <div className="discover-grid" role="status" aria-label="正在加载作品">
        {Array.from({ length: 8 }, (_, index) => <div className="discover-placeholder" key={index} />)}
      </div> : videos.length ? <div className="discover-grid">{videos.map(video => {
        const mark = marks[video.key];
        const status = history.get(video.key) || (mark?.local ? "past" : "");
        return <article key={video.key} className="video-card" data-status={status} data-membership={mark?.membership}
          data-selected={selected.has(video.key)} onContextMenu={event => {
            if (scope?.site !== "Hanime1") return;
            event.preventDefault(); setConfirmed(undefined); setMenu(video);
          }}>
          <button type="button" className="video-pick" aria-pressed={selected.has(video.key)}
            aria-label={`选择 ${video.title}`} onClick={() => toggle(video)} disabled={!connected}>
            <div className="video-cover"><Cover video={video} />
              <div className="video-marks">
                {status && <span className="mark-download">{status === "past" ? "下载过" : "下载中"}</span>}
                {video.version && <span>{video.version === "uncensored" ? "无码" : "中文字幕"}</span>}
                {mark?.membership && <span className={`mark-${mark.membership}`}>
                  {mark.membership === "white" ? "白名单作者" : "黑名单作者"}</span>}
              </div>
              {mark?.artist && <span className="mark-artist" title={mark.artist}>{mark.artist}</span>}
              {video.duration && <span className="mark-duration">{video.duration}</span>}
            </div>
            <span className="video-title" title={video.title}>{video.title}</span>
          </button>
          <div className="video-actions">
            <Button title="在浏览器中打开" aria-label={`打开 ${video.title}`} disabled={!connected} onClick={() => void open(video)}><ExternalLink size={15} /></Button>
            {scope?.site === "Hanime1" && <Button disabled={!connected} onClick={() => { setConfirmed(undefined); setMenu(video); }}>创作者</Button>}
          </div>
        </article>;
      })}</div> : <section className="discover-state"><Film size={26} /><h2>{scope ? "这一页没有作品" : connected ? "正在加载站点" : "正在等待下载服务"}</h2>
        {scope && <p>{scope.page > 1 ? "可返回上一页继续查看。" : "换一个搜索词或分类试试。"}</p>}
      </section>}
    </div>
    {scope && <footer className="discover-pagination">
      <Button disabled={!connected || loading || scope.page <= 1} onClick={() => void load({ ...scope, page: scope.page - 1 })}><ChevronLeft size={16} /> 上一页</Button>
      <span>第 {scope.page} 页</span>
      <Button disabled={!connected || loading || !!failure || !listing?.hasNext} onClick={() => void load({ ...scope, page: scope.page + 1 })}>下一页 <ChevronRight size={16} /></Button>
    </footer>}
    <dialog className="discover-dialog" ref={dialog} aria-labelledby="review-title" onCancel={event => {
      if (submitting) event.preventDefault();
    }} onClose={() => { setReview(false); setAllowUnknown(false); }}>
      <header><h2 id="review-title">审核下载 · {selected.size} 项</h2>
        <Button aria-label="关闭审核" disabled={submitting} onClick={() => dialog.current?.close()}><X size={17} /></Button></header>
      <ul>{[...selected.values()].map(video => <li key={video.key}><div>{video.title}
        {receipts[video.key] && <small>{labels[receipts[video.key]] || "暂未提交"}</small>}</div>
        <Button disabled={submitting} aria-label={`移除 ${video.title}`} onClick={() => toggle(video)}><X size={15} /></Button>
      </li>)}</ul>
      {Object.values(receipts).includes("confirm_creator") && <label>
        <input type="checkbox" checked={allowUnknown} onChange={event => setAllowUnknown(event.target.checked)} /> 确认继续下载创作者待确认的作品
      </label>}
      {review && message && <p role="status">{message}</p>}
      <footer className="actions">
        <Button disabled={!connected || submitting || !selected.size} onClick={() => void submit(false)}>存入待下载</Button>
        <Button className="primary" disabled={!connected || submitting || !selected.size} onClick={() => void submit(true)}>{submitting ? "提交中…" : "开始下载"}</Button>
      </footer>
    </dialog>
    <dialog className="discover-dialog creator-dialog" ref={decision} aria-labelledby="creator-title" onClose={() => setMenu(undefined)}>
      {menu && <><header><h2 id="creator-title">创作者名单</h2>
        <Button aria-label="关闭创作者名单" onClick={() => decision.current?.close()}><X size={17} /></Button></header>
        <p>{marks[menu.key]?.artist || "创作者待确认"}</p>
        <footer className="actions">
          {confirmed ? <Button onClick={() => void editCreator(menu, confirmed)}>
            确认加入{confirmed === "white" ? "白名单" : "黑名单"}</Button> : <>
            <Button disabled={!marks[menu.key]?.artist} onClick={() => setConfirmed("white")}>加入白名单</Button>
            <Button disabled={!marks[menu.key]?.artist} onClick={() => setConfirmed("black")}>加入黑名单</Button>
          </>}
        </footer></>}
    </dialog>
  </main>;
}
