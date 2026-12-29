import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";

// Run after npm run build. All requests stay in the browser fixture.
async function openDownloads(t) {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1240, height: 780 } });
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ path: "dist/index.html" });
    if (/^\/assets\/[\w.-]+$/.test(pathname)) return route.fulfill({ path: "dist" + pathname });
    return route.abort();
  });
  await page.addInitScript(() => {
    window.submissions = [];
    window.batches = [];
    window.settingsSaves = [];
    window.siteSaves = [];
    window.windowCalls = [];
    let pageNumber = 1;
    let query = "";
    let selectedKeys = [];
    const tasks = new Set();
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command === "app_version") return "1.1.4";
        if (command === "window_is_maximized") return false;
        if (["window_minimize", "window_close", "window_start_drag", "set_window_theme"].includes(command)) {
          window.windowCalls.push({ command, args });
          return null;
        }
        if (command === "window_toggle_maximize") {
          window.windowCalls.push({ command, args });
          return true;
        }
        if (command === "active_tun") return true;
        if (command !== "core_request") return null;
        if (args.method === "hello") return { lang: window.fixtureLang || "zh-Hans", destination: "D:/Downloads" };
        if (args.method === "settings.get") return window.fixturePrefs || { browse_site_order: ["JableTV"], proxy_mode: "direct", minimum_free_gb: 10, download_directory: "D:/Downloads" };
        if (args.method === "settings.save") {
          window.settingsSaves.push(args.params);
          window.fixturePrefs = { ...(window.fixturePrefs || { browse_site_order: ["JableTV", "Hanime1"], browse_default_site: "JableTV", select_skip_downloaded: true, proxy_mode: "direct", minimum_free_gb: 10, download_directory: "D:/Downloads" }), ...args.params.values };
          return window.fixturePrefs;
        }
        if (args.method === "settings.system-proxy") return { status: "disabled", endpoint: "" };
        if (args.method === "settings.site") return { host: args.params?.host || "example.com", available: ["example.com", "supjav.com"], ua: "", has_cookie: false, cookie_preview: "", cookie_length: 0 };
        if (args.method === "settings.save-site") {
          window.siteSaves.push(args.params.values);
          const ck = String(args.params.values.cookie || "");
          return {
            host: args.params.values.host, available: ["example.com", "supjav.com"],
            ua: args.params.values.ua || "", has_cookie: Boolean(ck),
            cookie_preview: ck ? (ck.length >= 12 ? ck.slice(0, 4) + "…" + ck.slice(-4) : "••••") : "",
            cookie_length: ck.length,
          };
        }
        if (args.method === "settings.test-site") {
          window.siteTests = window.siteTests || [];
          window.siteTests.push(args.params?.host || "");
          return window.fixtureSiteTest || { ok: true, host: args.params?.host || "supjav.com", status: 200, reason: "ok", elapsed_ms: 210, proxy: "manual", has_cookie: true, has_ua: true };
        }
        if (args.method === "browse.status" && window.failDiscovery) return {
          status: "error", message: window.failDiscoveryMessage || "DNS lookup failed",
          diagnostic: { reason: window.failDiscoveryReason || "dns", site: "JableTV", proxy: "direct" },
        };
        if (args.method === "browse.options") return {
          sites: ["JableTV"], site: "JableTV", filters: {}, draft: [],
          current: selectedKeys.map(key => ({ key, title: key, url: "https://example.com/" + key, thumbnail: "", duration: "", version: "" })),
          skipDownloaded: true, skipBlacklist: true,
        };
        if (args.method === "browse.select") {
          if (window.failBrowseSelect) throw new Error("Selection stale");
          selectedKeys = [...args.params.keys];
          return { count: selectedKeys.length };
        }
        if (args.method === "browse.load") {
          pageNumber = args.params.page;
          query = args.params.query;
          return { revision: pageNumber };
        }
        if (args.method === "browse.status") return {
          status: "ready", page: pageNumber, hasNext: pageNumber < 3, categories: [],
          videos: Array.from({ length: 4 }, (_, i) => {
            const key = (query || "item") + "-" + pageNumber + "-" + i;
            return { key, title: key, url: "https://example.com/" + key, thumbnail: "", duration: "", version: "" };
          }),
        };
        if (args.method === "browse.submit") {
          window.batches.push(args.params);
          return args.params.keys.map(key => {
            const status = key === "item-1-0" ? "duplicate" : key === "item-1-1" ? "queue_capacity" : "accepted";
            if (status !== "queue_capacity") tasks.add(key);
            return { key, status };
          });
        }
        if (args.method === "tasks.submit-draft") {
          const { urls, allowUnknown } = args.params;
          window.submissions.push({ urls, allowUnknown });
          if (window.failBatch === window.submissions.length) throw new Error("Batch interrupted");
          return urls.map(input => {
            if (window.customDraftHandler) {
              if (input.endsWith("/existing")) return { input, status: "existing", consumed: true, jobId: "0" };
              if (input.endsWith("/confirm") && !allowUnknown) return { input, status: "confirm_creator", consumed: false, jobId: "" };
              return { input, status: "saved_new", consumed: true, jobId: "0" };
            }
            const status = input.startsWith("invalid") ? "unsupported"
              : input.endsWith("/existing") ? "existing"
              : input.endsWith("/alias") ? "duplicate_input" : "saved_new";
            return { input, status, consumed: status !== "unsupported", jobId: status === "unsupported" ? "" : "0" };
          });
        }
        if (args.method !== "tasks.snapshot") return {};
        return {
          cursor: "1", notices: [], paused: false,
          rows: [...Array.from(tasks, key => ({
            id: key, title: key, workKey: key, state: "等待中", category: "queued",
            source: "manual", url: "https://example.com/" + key, action: "start",
            destination: "D:/Downloads", progress: 0,
          })), ...Array.from({ length: 80 }, (_, i) => ({
            id: String(i), title: "Sample " + i, state: "等待中", category: "queued",
            source: "manual", url: "https://example.com/" + i, action: "start",
            destination: "D:/Downloads", progress: 0,
          }))],
        };
      },
    };
  });
  await page.goto("http://localhost/");
  return page;
}

test("download selection, search and recovery at minimum window size", async t => {
  const page = await openDownloads(t);
  const boxes = page.locator(".task-row input");
  const search = page.locator(".downloads-main .toolbar input");
  await boxes.first().click();
  assert(await page.locator(".list-header input").evaluate(input => input.indeterminate));
  await boxes.nth(3).click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".task-row input:checked").count(), 4);
  await page.keyboard.press("Control+f");
  assert(await search.evaluate(input => document.activeElement === input));
  await search.fill("Sample 79");
  await page.getByText("显示 1 项，共 80 项").waitFor();
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.equal(await page.locator(".task-row input:checked").count(), 0);

  await page.setViewportSize({ width: 640, height: 460 });
  await page.locator(".task-source-filter").click();
  await search.fill("missing");
  await page.locator(".empty button").click();
  assert.equal(await search.inputValue(), "");
  await boxes.first().click();
  assert((await page.locator(".table-scroll").boundingBox()).height >= 152);
  await page.keyboard.press("Control+l");
  await page.locator(".composer textarea").fill("https://example.com/");
  await page.locator(".composer .primary").scrollIntoViewIfNeeded();
  assert(await page.locator(".composer .primary").evaluate(button =>
    button.getBoundingClientRect().bottom <= innerHeight));
});

test("mixed submissions keep only unresolved links for editing and retry", async t => {
  const page = await openDownloads(t);
  await page.setViewportSize({ width: 640, height: 460 });
  await page.locator(".downloads-main .page-header .primary").click();
  const input = page.locator("#links");
  const save = page.getByRole("button", { name: "存入待下载" });
  const urls = ["https://example.com/new", "https://example.com/existing", "https://example.com/alias", "invalid"];
  await input.fill([...urls, urls[0]].join("\n"));
  await page.getByText("已合并 1 条重复链接").waitFor();
  await save.click();
  await page.getByText("已处理 3 条，待处理 1 条").waitFor();
  assert.equal(await input.inputValue(), "invalid");
  const edit = page.getByRole("button", { name: "修改链接" });
  const panel = await page.locator(".composer").boundingBox();
  const button = await edit.boundingBox();
  assert(button.y + button.height <= panel.y + panel.height);
  await page.locator(".processed-links summary").click();
  assert.equal(await page.locator(".processed-links li").count(), 3);
  await page.getByRole("button", { name: "修改链接" }).click();
  assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), "invalid");
  await page.keyboard.insertText("https://example.com/fixed");
  await save.click();
  await input.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.submissions.map(item => item.urls)), [urls, ["https://example.com/fixed"]]);
});

test("interrupted batches do not resubmit the first 100 links", async t => {
  const page = await openDownloads(t);
  await page.locator(".downloads-main .page-header .primary").click();
  const urls = Array.from({ length: 101 }, (_, i) => "https://example.com/item/" + i);
  await page.evaluate(() => { window.failBatch = 2; });
  await page.locator("#links").fill(urls.join("\n"));
  const save = page.getByRole("button", { name: "存入待下载" });
  await save.click();
  await page.getByText("已处理 100 条，待处理 1 条").waitFor();
  assert.equal(await page.locator("#links").inputValue(), urls[100]);
  await save.click();
  await page.locator("#links").waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.submissions.map(item => item.urls)), [urls.slice(0, 100), urls.slice(100), urls.slice(100)]);
});

test("editing one failed link preserves the other error and its selection", async t => {
  const page = await openDownloads(t);
  await page.locator(".downloads-main .page-header .primary").click();
  const input = page.locator("#links");
  await input.fill("invalid1 invalid2");
  await page.getByRole("button", { name: "存入待下载" }).click();
  const edits = page.getByRole("button", { name: "修改链接" });
  await edits.first().click();
  await page.keyboard.insertText("https://example.com/new");
  await edits.click();
  assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), "invalid2");
});

test("discovery retains cross-page picks through search, undo, submission and task navigation", async t => {
  const page = await openDownloads(t);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("发现");
  const cards = page.locator(".video-pick");
  await cards.first().click();
  await cards.nth(1).click();
  await cards.nth(2).click();
  await click("下一页");
  await page.getByText("item-2-0", { exact: true }).first().waitFor();
  await click("全选本页");
  await page.locator(".discover-actions").getByText("本页 4 项 · 其他页面 3 项").waitFor();
  await click("取消本页选择");
  await cards.first().click();
  await click("清除全部选择");
  await click("撤销清空（4）");
  await page.getByLabel("搜索作品", { exact: true }).fill("other");
  await click("搜索");
  await page.getByText("other-1-0", { exact: true }).first().waitFor();
  await page.setViewportSize({ width: 640, height: 460 });
  await click("审核选择 · 4");
  const dialog = page.locator("dialog[open]");
  assert.equal(await dialog.getByText("不在当前页").count(), 4);
  await dialog.locator("footer .primary").click();
  await dialog.getByText("下载队列已满").waitFor();
  assert.equal(await dialog.locator("li").count(), 2);
  await click("查看本批任务");
  await page.locator(".downloads-main .task-row").first().waitFor();
  assert.equal(await page.locator(".downloads-main .task-row").count(), 3);
  await click("返回发现");
  await click("审核选择 · 2");
  await click("取消选择已有任务（1）");
  assert.equal(await dialog.locator("li").count(), 1);
  const batches = await page.evaluate(() => window.batches);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].start, true);
  assert.deepEqual(batches[0].keys, ["item-1-0", "item-1-1", "item-1-2", "item-2-0"]);
});

test("tracking keeps search context and settings protect unsaved changes", async t => {
  const page = await openDownloads(t);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("追踪");
  const search = page.getByLabel("搜索订阅作品");
  await search.fill("sample");
  await click("查看订阅任务");
  await click("返回追踪");
  assert.equal(await search.inputValue(), "sample");
  await click("设置");
  const input = page.getByLabel("最低剩余空间（GiB）");
  await input.fill("12");
  await page.locator(".preferences .page-header").getByText("设置有未保存的修改").waitFor();
  await page.locator(".rail").getByRole("button", { name: "下载", exact: true }).click();
  await click("继续编辑");
  assert.equal(await input.inputValue(), "12");
  await input.fill("10");
  await page.locator(".preferences .page-header").getByText("Velour").waitFor();
  await input.fill("14");
  await page.locator(".rail").getByRole("button", { name: "下载", exact: true }).click();
  await click("放弃修改并离开");
  await click("设置");
  assert.equal(await input.inputValue(), "10");
});

test("Shift drag selects intersecting cards once, while Escape cancels the gesture", async t => {
  const page = await openDownloads(t);
  await page.locator('.rail [aria-label="发现"]').click();
  const cards = page.locator(".video-pick");
  await cards.first().waitFor();
  assert.equal(await page.locator(".discover-grid").evaluate(el => el.style.getPropertyValue("--card-min")), "328px");
  assert.equal(await page.locator(".video-card").first().getAttribute("data-title-pos"), "overlay");
  const a = await cards.first().boundingBox();
  const b = await cards.nth(1).boundingBox();
  assert.equal(Math.round((await cards.nth(2).boundingBox()).y), Math.round(a.y));
  const selected = page.locator('.video-pick[aria-pressed="true"]');
  await page.keyboard.down("Shift");
  await page.locator(".marquee-mode").waitFor();
  await page.mouse.move(a.x + 8, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 10, b.y + 50);
  await page.locator(".marquee-box").waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  assert.equal(await selected.count(), 0);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(a.x + 8, a.y + 8, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.locator(".marquee-mode").waitFor({ state: "hidden" });
  assert.equal(await selected.count(), 2);
  await cards.first().click();
  assert.equal(await selected.count(), 1);
});

test("discovery errors open global proxy controls and separate domain credentials", async t => {
  const page = await openDownloads(t);
  await page.setViewportSize({ width: 640, height: 460 });
  await page.evaluate(() => { window.failDiscovery = true; });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("发现");
  await page.getByText("DNS lookup failed").waitFor();
  await click("打开代理设置");
  const headBefore = await page.locator(".settings-group-head").boundingBox();
  await click("检测系统代理");
  await page.locator(".v-toast-viewport").getByText(/TUN 不提供代理地址/).first().waitFor();
  const headAfter = await page.locator(".settings-group-head").boundingBox();
  assert(Math.abs(headAfter.y - headBefore.y) < 1, `Settings heading shifted after notice: ${headBefore.y} -> ${headAfter.y}`);
  await page.getByRole("group", { name: "代理模式" }).getByRole("button", { name: "手动代理" }).click();
  const address = page.getByLabel("手动代理地址");
  await address.fill("127.0.0.1:7890");
  assert.equal(await address.getAttribute("type"), "text");
  await address.fill("http://sample@example.com:7890");
  assert.equal(await address.getAttribute("type"), "password");
  await click("还原本组修改");
  await page.locator(".tracking-tabs").getByText("站点访问").click();
  const cookie = page.getByLabel("站点凭据");
  await cookie.fill("test=1; unrelated=2");
  assert(await page.getByText("保存站点设置").isDisabled());
  await cookie.fill("cf_clearance=example");
  assert(await page.getByText("保存站点设置").isEnabled());
});

test("card defaults apply only without saved preferences", async t => {
  const page = await openDownloads(t);
  const key = "uav-discovery-card-style-v1";
  async function check(size, title, actions) {
    await page.locator('.rail [aria-label="发现"]').click();
    const card = page.locator(".video-card").first();
    await card.waitFor();
    assert.equal(await card.getAttribute("data-title-pos"), title);
    assert.equal(await card.getAttribute("data-actions-pos"), actions);
    assert.equal(await page.locator(".discover-grid").evaluate(el => el.style.getPropertyValue("--card-min")), size + "px");
  }

  await check(328, "overlay", "overlay");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
  await page.getByRole("button", { name: "卡片样式" }).click();
  await page.getByRole("button", { name: "经典工作台" }).click();
  await page.locator("#card-size-slider").press("ArrowRight");
  await page.reload();
  await check(228, "below", "below");

  const previous = { size: 224, titlePosition: "below", actionsPosition: "overlay", showCreatorButton: true };
  await page.evaluate(({ key, previous }) => localStorage.setItem(key, JSON.stringify(previous)), { key, previous });
  await page.reload();
  await check(224, "below", "overlay");
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key), previous);
});

test("Shift inside Discovery search does not trigger marquee, and badge centers outside inputs", async t => {
  const page = await openDownloads(t);
  await page.locator('.rail [aria-label="发现"]').click();
  await page.locator(".video-pick").first().waitFor();
  const search = page.getByLabel("搜索作品", { exact: true });
  await search.focus();
  await page.keyboard.down("Shift");
  await page.waitForTimeout(80);
  assert.equal(await page.locator(".marquee-mode").count(), 0);
  await page.keyboard.up("Shift");
  await search.blur();
  await page.keyboard.down("Shift");
  const badge = page.locator(".marquee-mode");
  await badge.waitFor();
  const box = await badge.boundingBox();
  const viewport = page.viewportSize();
  assert(Math.abs((box.x + box.width / 2) - viewport.width / 2) < 4);
  await page.keyboard.up("Shift");
  await badge.waitFor({ state: "hidden" });
});

test("Discovery undo-clear resyncs selection when backend rejects browse.select", async t => {
  const page = await openDownloads(t);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("发现");
  const cards = page.locator(".video-pick");
  await cards.first().waitFor();
  await cards.first().click();
  await click("清除全部选择");
  await page.getByRole("button", { name: "撤销清空（1）" }).waitFor();
  await page.evaluate(() => { window.failBrowseSelect = true; });
  await click("撤销清空（1）");
  await page.getByText(/Selection stale/).waitFor();
  assert.equal(await page.locator('.video-pick[aria-pressed="true"]').count(), 0);
  await page.evaluate(() => { window.failBrowseSelect = false; });
  await page.locator(".video-card").first().getByRole("button", { name: /单独下载/ }).click();
  await page.locator("dialog[open] footer .primary").click();
  await page.waitForFunction(() => window.batches.length === 1);
});

test("retrying link draft without editing textarea closes composer after stale consumed receipt", async t => {
  const page = await openDownloads(t);
  await page.evaluate(() => { window.customDraftHandler = true; });
  await page.locator(".downloads-main .page-header .primary").click();
  const input = page.locator("#links");
  const save = page.getByRole("button", { name: "存入待下载" });
  await input.fill("https://example.com/existing\nhttps://example.com/confirm");
  await save.click();
  await page.getByText("已处理 1 条，待处理 1 条").waitFor();
  await page.getByLabel("确认本批中创作者待确认的作品").check();
  await save.click();
  await input.waitFor({ state: "hidden" });
  await page.locator(".downloads-main").getByText("已添加 1 条任务。").waitFor();
});

test("return button clears after returning and downloads header wraps at 640x460", async t => {
  const page = await openDownloads(t);
  await page.setViewportSize({ width: 640, height: 460 });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("追踪");
  await click("查看订阅任务");
  const header = page.locator(".downloads-main .page-header");
  await header.getByRole("button", { name: "返回追踪" }).waitFor();
  assert(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
  await click("返回追踪");
  await page.locator(".rail").getByRole("button", { name: "下载", exact: true }).click();
  assert.equal(await header.getByRole("button", { name: "返回追踪" }).count(), 0);
});

test("discovery settings save across groups, site cookies normalize whitespace and case", async t => {
  const page = await openDownloads(t);
  await page.evaluate(() => {
    window.fixturePrefs = {
      browse_site_order: ["JableTV", "Hanime1"], browse_default_site: "JableTV",
      select_skip_downloaded: true, proxy_mode: "direct", minimum_free_gb: 10, download_directory: "D:/Downloads",
    };
  });
  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();
  await page.locator(".tracking-tabs").getByText("发现", { exact: true }).click();
  await page.getByLabel("发现页默认站点").selectOption("Hanime1");
  await page.getByRole("switch", { name: "发现页全选时跳过下载过的作品" }).click();
  await page.locator(".v-toast-viewport").getByText("设置已保存。").first().waitFor();
  await page.waitForFunction(() => window.settingsSaves.length === 2);
  const saves = await page.evaluate(() => window.settingsSaves);
  assert.equal(saves.length, 2);
  assert.deepEqual(saves.map(item => item.group).sort(), ["connection", "tracking"]);

  await page.locator(".tracking-tabs").getByText("站点访问", { exact: true }).click();
  const cookie = page.getByLabel("站点凭据");
  const saveSite = page.getByRole("button", { name: "保存站点设置" });
  await cookie.fill("   ");
  assert(await saveSite.isDisabled());
  await page.locator(".preferences .page-header").getByText("Velour").waitFor();
  await cookie.fill("  CF_CLEARANCE=example  ");
  assert(await saveSite.isEnabled());
  await saveSite.click();
  await page.locator(".v-toast-viewport").getByText(/站点访问设置已保存/).first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.siteSaves), [{ host: "hanime1.me", ua: "", cookie: "example" }]);
});

test("discovery timeout in English hides untranslated Chinese fallback message", async t => {
  const page = await openDownloads(t);
  await page.addInitScript(() => {
    window.fixtureLang = "en";
    window.failDiscovery = true;
    window.failDiscoveryReason = "timeout";
    window.failDiscoveryMessage = "站点列表请求超时。";
  });
  await page.goto("http://localhost/");
  await page.locator('.rail [aria-label="Discover"]').click();
  await page.getByText("Request timed out", { exact: true }).waitFor();
  assert.equal(await page.getByText("站点列表请求超时。").count(), 0);
});

test("custom titlebar toggles collapsible rail with persistence and invokes native window actions", async t => {
  const page = await openDownloads(t);
  const titlebar = page.locator(".titlebar");
  await titlebar.waitFor();
  const rail = page.locator(".rail");
  assert.equal(await rail.getAttribute("data-collapsed"), "false");
  await titlebar.getByRole("button", { name: "折叠侧边栏" }).click();
  assert.equal(await rail.getAttribute("data-collapsed"), "true");
  await page.reload();
  await page.locator(".titlebar").waitFor();
  assert.equal(await page.locator(".rail").getAttribute("data-collapsed"), "true");
  await page.locator(".rail").getByText("Velour v1.1.4").count();
  const themeBtn = titlebar.getByRole("button", { name: "切换到浅色主题" });
  const dragBox = await titlebar.locator(".titlebar-drag").boundingBox();
  const themeBtnBox = await themeBtn.boundingBox();
  const controlsBox = await titlebar.locator(".titlebar-controls").boundingBox();
  assert(themeBtnBox.x >= dragBox.x + dragBox.width - 1 && themeBtnBox.x + themeBtnBox.width <= controlsBox.x + 1,
    `Theme button not placed between drag area and window controls: ${JSON.stringify({ dragBox, themeBtnBox, controlsBox })}`);
  await themeBtn.click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  await page.waitForFunction(() => window.settingsSaves.some(item => item.group === "appearance" && item.values.theme === "light"));
  await titlebar.getByRole("button", { name: "切换到深色主题" }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  await page.locator(".titlebar").getByRole("button", { name: "关闭窗口" }).click();
  const calls = await page.evaluate(() => window.windowCalls.map(item => item.command));
  assert(calls.includes("window_close"));
  assert(calls.includes("set_window_theme"));
});

test("dirty settings group switch uses in-app ConfirmDialog instead of browser window.confirm", async t => {
  const page = await openDownloads(t);
  let browserDialogFired = false;
  page.on("dialog", async dialog => {
    browserDialogFired = true;
    await dialog.dismiss();
  });
  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();
  const input = page.getByLabel("最低剩余空间（GiB）");
  await input.fill("15");
  await page.locator(".tracking-tabs").getByText("连接", { exact: true }).click();
  const modal = page.locator("dialog.velour-confirm-dialog[open]");
  await modal.waitFor();
  const modalBox = await modal.boundingBox();
  const viewport = page.viewportSize();
  assert(Math.abs((modalBox.x + modalBox.width / 2) - viewport.width / 2) < 24, `ConfirmDialog not horizontally centered: ${JSON.stringify(modalBox)} vs ${JSON.stringify(viewport)}`);
  assert(Math.abs((modalBox.y + modalBox.height / 2) - viewport.height / 2) < 24, `ConfirmDialog not vertically centered: ${JSON.stringify(modalBox)} vs ${JSON.stringify(viewport)}`);
  await modal.getByRole("button", { name: "取消" }).click();
  assert.equal(await input.inputValue(), "15");
  await page.locator(".tracking-tabs").getByText("连接", { exact: true }).click();
  await modal.waitFor();
  await modal.getByRole("button", { name: "放弃修改" }).click();
  await page.getByLabel("代理模式").waitFor();
  assert.equal(browserDialogFired, false);
});

test("settings uses grouped cards, instant-save switches/segmented controls with toast, and HelpTip popovers", async t => {
  const page = await openDownloads(t);
  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();
  const prefsPane = page.locator(".preferences");
  assert(await prefsPane.locator(".v-setting-card").count() >= 3);
  assert.equal(await prefsPane.locator('input[type="checkbox"]').count(), 0);
  const dirRowBox = await prefsPane.locator('.v-setting-row[data-stacked="true"]').first().boundingBox();
  assert(dirRowBox && dirRowBox.height < 120, `Stacked setting row unexpectedly tall: ${dirRowBox?.height}px`);

  const tipBtn = prefsPane.locator("button.v-helptip-btn").first();
  await tipBtn.click();
  await prefsPane.locator('[role="tooltip"].v-helptip-bubble').waitFor();

  await prefsPane.locator(".tracking-tabs").getByText("外观", { exact: true }).click();
  await prefsPane.getByRole("group", { name: "主题" }).getByRole("button", { name: "浅色" }).click();
  await page.locator(".v-toast-viewport").getByText("设置已保存。").first().waitFor();
  await page.waitForFunction(() => window.settingsSaves.some(item => item.group === "appearance" && item.values.theme === "light"));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("light")), true);

  for (const tabName of ["下载", "发现"]) {
    await page.locator(".rail").getByRole("button", { name: tabName, exact: true }).click();
    const colors = await page.locator("main:not([hidden]) .group:has(> div > input)").first().evaluate(wrapper => {
      const input = wrapper.querySelector("input");
      input.focus();
      return {
        wrapperBg: getComputedStyle(wrapper).backgroundColor,
        inputBg: getComputedStyle(input).backgroundColor,
        inputOutline: getComputedStyle(input).outlineStyle,
      };
    });
    const match = colors.wrapperBg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    assert(match && Number(match[1]) > 220 && Number(match[2]) > 220 && Number(match[3]) > 220,
      `SearchInput wrapper not light on ${tabName}: ${colors.wrapperBg}`);
    assert.equal(colors.inputBg, "rgba(0, 0, 0, 0)",
      `SearchInput inner input should be transparent on ${tabName}: ${colors.inputBg}`);
    assert.equal(colors.inputOutline, "none",
      `SearchInput inner input should not render a clipped outline on ${tabName}: ${colors.inputOutline}`);
  }
  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();

  await page.setViewportSize({ width: 640, height: 460 });
  const overflow = await prefsPane.locator(".settings-content").evaluate(el => el.scrollWidth - el.clientWidth);
  assert(overflow <= 1, `Unexpected horizontal overflow in settings-content: ${overflow}px`);
});

test("downloads uses Add Links modal, floating bulk dock without list shift, and card-styled inspector", async t => {
  const page = await openDownloads(t);
  const tableBefore = await page.locator(".table-scroll").boundingBox();
  await page.locator(".downloads-main .page-header .primary").click();
  const modal = page.locator("dialog.composer[open]");
  await modal.waitFor();
  const modalBox = await modal.boundingBox();
  const viewport = page.viewportSize();
  assert(Math.abs((modalBox.x + modalBox.width / 2) - viewport.width / 2) < 24, `Add Links modal not horizontally centered: ${JSON.stringify(modalBox)}`);
  assert(Math.abs((modalBox.y + modalBox.height / 2) - viewport.height / 2) < 24, `Add Links modal not vertically centered: ${JSON.stringify(modalBox)}`);
  const tableDuringModal = await page.locator(".table-scroll").boundingBox();
  assert(Math.abs(tableDuringModal.y - tableBefore.y) < 1, `Task list shifted when opening Add Links modal: ${tableBefore.y} -> ${tableDuringModal.y}`);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });

  await page.locator(".task-row input").first().click();
  const dock = page.locator(".batch.v-floating-dock");
  await dock.waitFor();
  const tableWithDock = await page.locator(".table-scroll").boundingBox();
  assert(Math.abs(tableWithDock.y - tableBefore.y) < 1, `Task list shifted when floating dock appeared: ${tableBefore.y} -> ${tableWithDock.y}`);

  await page.locator(".task-row .task-name").first().click();
  const inspector = page.locator("#task-inspector");
  await inspector.waitFor();
  assert(await inspector.locator(".inspector-card").count() >= 2);
  await page.keyboard.press("Escape");
  await inspector.waitFor({ state: "hidden" });

  await page.setViewportSize({ width: 640, height: 460 });
  const toolbarOverflow = await page.locator(".downloads-main .toolbar").evaluate(el => el.scrollWidth - el.clientWidth);
  assert(toolbarOverflow <= 1, `Unexpected toolbar horizontal overflow at 640x460: ${toolbarOverflow}px`);
  const dockBox = await dock.boundingBox();
  assert(dockBox && dockBox.x >= 0 && dockBox.x + dockBox.width <= 640, `Floating dock clipped at 640x460: ${JSON.stringify(dockBox)}`);
});

test("discovery uses floating popovers and bottom selection dock without shifting grid, tracking renders card lists", async t => {
  const page = await openDownloads(t);
  await page.locator('.rail [aria-label="发现"]').click();
  const grid = page.locator(".discover-grid");
  await grid.waitFor();
  const gridBefore = await grid.boundingBox();

  await page.getByRole("button", { name: "卡片样式" }).click();
  const studio = page.locator(".card-studio.v-popover-panel");
  await studio.waitFor();
  const gridWithStudio = await grid.boundingBox();
  assert(Math.abs(gridWithStudio.y - gridBefore.y) < 1, `Discovery grid shifted when card studio popover opened: ${gridBefore.y} -> ${gridWithStudio.y}`);
  await page.keyboard.press("Escape");
  await studio.waitFor({ state: "hidden" });

  await page.locator(".video-pick").first().click();
  const discDock = page.locator(".discover-actions.v-floating-dock");
  await discDock.waitFor();
  await discDock.getByRole("button", { name: "审核选择 · 1" }).waitFor();
  const gridWithDock = await grid.boundingBox();
  assert(Math.abs(gridWithDock.y - gridBefore.y) < 1, `Discovery grid shifted when selection dock appeared: ${gridBefore.y} -> ${gridWithDock.y}`);

  await page.setViewportSize({ width: 640, height: 460 });
  const discDockBox = await discDock.boundingBox();
  assert(discDockBox && discDockBox.x >= 0 && discDockBox.x + discDockBox.width <= 640, `Discovery selection dock clipped at 640x460: ${JSON.stringify(discDockBox)}`);

  await page.locator('.rail [aria-label="追踪"]').click();
  await page.locator(".tracking-tabs .v-seg").waitFor();
  await page.locator(".tracking-tabs").getByRole("button", { name: "本地识别" }).click();
  await page.locator(".tracking .v-setting-card").first().waitFor();
  const trackingOverflow = await page.locator(".tracking-scroll").evaluate(el => el.scrollWidth - el.clientWidth);
  assert(trackingOverflow <= 1, `Unexpected horizontal overflow in tracking-scroll at 640x460: ${trackingOverflow}px`);
});

test("polish checks: light-theme card artist contrast, downloads pill actions, rail badge, titlebar crumb, check badge and density", async t => {
  const page = await openDownloads(t);
  await page.addInitScript(() => {
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "core_request" && args.method === "browse.options") {
        return {
          sites: ["Hanime1"], site: "Hanime1", filters: { genres: [], tags: [], sorts: [], years: [], months: [] },
          draft: [], current: [], skipDownloaded: true, skipBlacklist: true,
        };
      }
      if (command === "core_request" && args.method === "browse.status" && !window.failDiscovery) {
        return {
          status: "ready", page: 1, hasNext: false, categories: [],
          videos: [{ key: "h-1", title: "Demo Work", url: "https://example.com/h-1", thumbnail: "", duration: "12:34", version: "" }],
          marks: { "h-1": { artist: "LinuxDx", membership: "white", checked: true } },
        };
      }
      return origInvoke(command, args);
    };
  });
  await page.goto("http://localhost/");

  assert.equal(await page.locator(".rail .brand").count(), 0);
  assert.equal(await page.locator("#downloads-nav-count").textContent(), "80");

  const selectAllBtn = page.locator(".downloads-main .toolbar").getByRole("button", { name: "全选当前" });
  await selectAllBtn.click();
  await page.locator(".downloads-main .toolbar").getByRole("button", { name: "取消全选" }).waitFor();
  assert.equal(await page.locator(".task-row input:checked").count(), await page.locator(".task-row").count());
  await page.locator(".downloads-main .toolbar").getByRole("button", { name: "取消全选" }).click();
  await page.locator(".downloads-main .toolbar").getByRole("button", { name: "开始全部" }).waitFor();
  await page.locator(".downloads-main .toolbar").getByRole("button", { name: "全局暂停下载" }).waitFor();

  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();
  assert.equal(await page.locator(".titlebar-page").textContent(), "设置 · 下载");
  await page.locator(".tracking-tabs").getByText("外观", { exact: true }).click();
  assert.equal(await page.locator(".titlebar-page").textContent(), "设置 · 外观");
  await page.getByRole("group", { name: "主题" }).getByRole("button", { name: "浅色" }).click();
  await page.getByRole("group", { name: "界面密度" }).getByRole("button", { name: "紧凑" }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.density), "compact");

  await page.locator('.rail [aria-label="发现"]').click();
  const artistBtn = page.locator("button.mark-artist").first();
  await artistBtn.waitFor();
  const artistColor = await artistBtn.evaluate(el => getComputedStyle(el).color);
  const rgb = artistColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  assert(rgb && Number(rgb[1]) > 200 && Number(rgb[2]) > 200 && Number(rgb[3]) > 200,
    `Artist badge text not light in Light theme: ${artistColor}`);

  await page.locator(".video-pick").first().click();
  await page.locator(".video-check-badge").first().waitFor();
});

test("discovery review offers one-click blacklist deselection and unknown-creator hint", async t => {
  const page = await openDownloads(t);
  await page.addInitScript(() => {
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "core_request" && args.method === "browse.options") {
        return {
          sites: ["Hanime1"], site: "Hanime1", filters: { genres: [], tags: [], sorts: [], years: [], months: [] },
          draft: [], current: [], skipDownloaded: false, skipBlacklist: false,
        };
      }
      if (command === "core_request" && args.method === "browse.status" && !window.failDiscovery) {
        return {
          status: "ready", page: 1, hasNext: false, categories: [],
          videos: [
            { key: "h-u", title: "Unknown Creator Work", url: "https://hanime1.me/watch?v=101", thumbnail: "", duration: "10:00", version: "" },
            { key: "h-b", title: "Blocked Creator Work", url: "https://hanime1.me/watch?v=102", thumbnail: "", duration: "12:00", version: "" },
          ],
          marks: {
            "h-u": { artist: "", membership: "", checked: true },
            "h-b": { artist: "Blocked", membership: "black", checked: true },
          },
        };
      }
      if (command === "core_request" && args.method === "browse.submit") {
        return [
          { key: "h-u", status: "unknown_creator" },
          { key: "h-b", status: "blacklist" },
        ];
      }
      return origInvoke(command, args);
    };
  });
  await page.goto("http://localhost/");
  await page.locator('.rail [aria-label="发现"]').click();
  await page.locator(".video-pick").first().waitFor();
  await page.getByRole("button", { name: "全选本页" }).click();
  await page.getByRole("button", { name: /审核选择/ }).click();
  const dialog = page.locator("#review-title").locator("..");
  await dialog.waitFor();
  await page.locator("dialog[open]").getByRole("button", { name: "开始下载" }).click();
  await page.locator("dialog[open]").getByRole("note").waitFor();
  const noteText = await page.locator("dialog[open]").getByRole("note").textContent();
  assert(noteText.includes("无法识别创作者时：暂不提交"));
  await page.locator("dialog[open]").getByRole("button", { name: "取消选择黑名单项（1）" }).click();
  assert.equal(await page.locator("dialog[open] li").count(), 1);
  assert(await page.locator("dialog[open]").getByText("Unknown Creator Work").isVisible());
});

test("discovery error card guides challenge and layout changes with settings deep links", async t => {
  const page = await openDownloads(t);
  const requestedSiteHosts = [];
  await page.exposeFunction("recordSiteHost", host => requestedSiteHosts.push(host));
  await page.addInitScript(() => {
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "core_request" && args.method === "browse.options") {
        return {
          sites: ["SupJav", "Huangguo"], site: "SupJav", filters: { genres: [], tags: [], sorts: [], years: [], months: [] },
          draft: [], current: [], skipDownloaded: false, skipBlacklist: false,
        };
      }
      if (command === "core_request" && args.method === "browse.status") {
        if (window.errorMode === "challenge") {
          return {
            status: "error",
            message: "请求失败。请查看连接诊断或稍后重试。",
            diagnostic: { reason: "challenge", site: "SupJav", host: "supjav.com", has_cf_override: true, status: 403, proxy: "manual", stage: "listing" },
          };
        }
        return {
          status: "error",
          message: "请求失败。请查看连接诊断或稍后重试。",
          diagnostic: { reason: "page", site: "Huangguo", host: "huangguoai.com", has_cf_override: false, status: 200, proxy: "manual", stage: "listing" },
        };
      }
      if (command === "core_request" && args.method === "settings.site") {
        await window.recordSiteHost(args.params?.host || "");
      }
      return origInvoke(command, args);
    };
  });

  await page.setViewportSize({ width: 640, height: 460 });
  await page.goto("http://localhost/");
  await page.evaluate(() => { window.errorMode = "challenge"; });
  await page.locator('.rail [aria-label="发现"]').click();
  await page.locator(".discover-error-card").waitFor();
  await page.locator(".discover-error-alert").waitFor();
  assert((await page.locator(".discover-error-steps li").count()) === 3);
  const challengeOverflow = await page.locator(".discover-stage").evaluate(el => el.scrollWidth - el.clientWidth);
  assert(challengeOverflow <= 1, `Horizontal overflow on challenge card at 640x460: ${challengeOverflow}px`);
  await page.locator(".discover-error-card").getByRole("button", { name: "配置站点凭据" }).click();
  await page.locator(".settings-group-head").waitFor();
  assert(requestedSiteHosts.includes("supjav.com"), `Expected supjav.com requested, got ${JSON.stringify(requestedSiteHosts)}`);

  await page.evaluate(() => { window.errorMode = "page"; });
  await page.locator('.rail [aria-label="发现"]').click();
  await page.locator(".discover-error-card").waitFor();
  await page.locator("select[aria-label='站点']").selectOption("Huangguo");
  await page.locator(".discover-error-card").getByText("站点页面结构可能已变更").waitFor();
  await page.locator(".discover-error-card").getByRole("button", { name: "检查更新" }).click();
  await page.locator(".tracking-tabs .is-active, .settings-group-head").first().waitFor();
  assert.equal(await page.locator(".titlebar-page").textContent(), "设置 · 更新");
});

test("site access validates UA and cf_clearance, displays plain text and saved preview, and auto-tests after save", async t => {
  const page = await openDownloads(t);
  await page.locator(".rail").getByRole("button", { name: "设置", exact: true }).click();
  await page.locator(".tracking-tabs").getByText("站点访问", { exact: true }).click();

  const uaInput = page.getByLabel("浏览器标识（User-Agent，可选）");
  const cookieInput = page.getByLabel("站点凭据");
  const saveBtn = page.getByRole("button", { name: "保存站点设置" });
  assert.equal(await cookieInput.getAttribute("type"), "text");

  await uaInput.fill("user-agent: bad");
  await page.getByText(/格式不正确：需为 8–512 位/).waitFor();
  assert(await saveBtn.isDisabled());

  await uaInput.fill("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36");
  await cookieInput.fill("bad; value=1");
  await page.getByText(/格式不正确：请仅粘贴值本身/).waitFor();
  assert(await saveBtn.isDisabled());

  await cookieInput.fill("AbCdEf123456_xyz-789.012");
  await page.getByText("格式检查通过，点击保存后将自动测试访问。").waitFor();
  assert(await saveBtn.isEnabled());

  await saveBtn.click();
  await page.locator(".site-test-result[data-state='ok']").waitFor();
  await page.getByText(/cf_clearance：已配置 · AbCd…\.012（24 字符）/).waitFor();
  await page.getByText(/访问测试通过：.*HTTP 200/).waitFor();
  assert.equal((await page.evaluate(() => window.siteTests)).length, 1);
});

test("tracking ignored tab, local scan ignore action, and discovery ignored creator label", async t => {
  const page = await openDownloads(t);
  await page.addInitScript(() => {
    window.trackingCalls = [];
    window.trackingAuthors = [
      { id: "w1", name: "Alpha", list: "white", paused: 0, baselined: 1 },
    ];
    window.trackingReview = [
      { candidate: "c1", artist: "Gamma", artist_source: "https://hanime1.me/search?query=Gamma", file: "Gamma.mp4" },
      { candidate: "c2", artist: "AlreadyIgnored", artist_source: "https://hanime1.me/search?query=AlreadyIgnored", file: "Ig.mp4", membership: "ignore" },
    ];
    window.browseMarks = {
      "h-ig": { artist: "IgnoredArtist", membership: "ignore", checked: true },
    };
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "core_request" && args.method === "tracking.status") {
        return {
          cursor: String(window.trackingCalls.length),
          operation: "", busy: false, transferring: false, cancelling: false, error: "",
          progress: {}, authorProgress: {}, outcome: "", retryWait: 0,
          authors: window.trackingAuthors, updates: [], review: window.trackingReview,
          settings: {
            subscription_check_on_startup: false, subscription_mode: "confirm",
            select_skip_downloaded: true, select_skip_blacklist: true,
            block_browse: true, block_subscription: true, browse_refresh_after_creator_edit: false,
          },
          destination: "C:\\Downloads", scanDirectory: "C:\\Downloads", receipt: {},
        };
      }
      if (command === "core_request" && args.method === "tracking.author") {
        window.trackingCalls.push({ method: args.method, params: args.params });
        if (args.params.action === "ignore") {
          window.trackingAuthors = window.trackingAuthors.map(a => a.id === args.params.author ? { ...a, list: "ignore" } : a);
        }
        return {};
      }
      if (command === "core_request" && args.method === "tracking.apply") {
        window.trackingCalls.push({ method: args.method, params: args.params });
        return {};
      }
      if (command === "core_request" && args.method === "browse.options") {
        return {
          sites: ["Hanime1"], site: "Hanime1", filters: { genres: [], tags: [], sorts: [], years: [], months: [] },
          draft: [], current: [], skipDownloaded: false, skipBlacklist: false,
        };
      }
      if (command === "core_request" && args.method === "browse.status") {
        return {
          status: "ready", page: 1, hasNext: false, categories: [],
          videos: [
            { key: "h-ig", title: "Ignored Creator Work", url: "https://hanime1.me/watch?v=201", thumbnail: "", duration: "08:00", version: "" },
          ],
          marks: window.browseMarks,
        };
      }
      return origInvoke(command, args);
    };
  });

  await page.setViewportSize({ width: 1240, height: 780 });
  await page.goto("http://localhost/");
  await page.locator('.rail [aria-label="追踪"]').click();
  await page.locator(".tracking-tabs").getByRole("button", { name: /白名单/ }).click();
  await page.locator(".tracking-list").getByText("Alpha", { exact: true }).waitFor();
  const pick = page.locator(".tracking-list input[type=checkbox]").first();
  await pick.check();
  const prompt = page.waitForEvent("dialog").then(async dialog => {
    const message = dialog.message();
    await dialog.dismiss();
    return message;
  });
  await page.getByRole("button", { name: "批量彻底移除" }).click();
  assert.match(await prompt, /移除 1 位作者/);
  assert(await pick.isChecked());
  await pick.uncheck();
  await page.getByRole("button", { name: "移入已忽略", exact: true }).click();
  await page.locator(".tracking-tabs").getByRole("button", { name: /已忽略/ }).click();
  await page.locator(".tracking-list").getByText("Alpha", { exact: true }).waitFor();
  await page.getByRole("button", { name: "移到白名单", exact: true }).waitFor();
  await page.getByRole("button", { name: "移到黑名单", exact: true }).waitFor();
  await page.getByRole("button", { name: "彻底移除", exact: true }).waitFor();

  // Check tabs fit cleanly at 640x460
  await page.setViewportSize({ width: 640, height: 460 });
  const tabOverflow = await page.locator(".tracking .tracking-tabs").evaluate(el => el.scrollWidth - el.clientWidth);
  assert(tabOverflow <= 1, `Horizontal overflow on tracking tabs at 640x460: ${tabOverflow}px`);

  // Check local scan review tab shows ignore badge and bulk ignore button
  await page.setViewportSize({ width: 1240, height: 780 });
  await page.locator(".tracking-tabs").getByRole("button", { name: /本地识别/ }).click();
  await page.locator(".tracking-list .task-status-badge[data-tone='muted']").getByText("已忽略").waitFor();
  const selectOptions = await page.locator(".tracking-list select").first().locator("option").allTextContents();
  assert(selectOptions.includes("已忽略（不追踪）"), `Expected ignored option, got ${JSON.stringify(selectOptions)}`);
  await page.getByRole("button", { name: "全选已识别" }).click();
  await page.getByRole("button", { name: /移入已忽略 · 1/ }).click();

  const calls = await page.evaluate(() => window.trackingCalls);
  assert.equal(calls[0].method, "tracking.author");
  assert.equal(calls[0].params.action, "ignore");
  assert.equal(calls[1].method, "tracking.apply");
  assert.equal(calls[1].params.target, "ignore");

  // Discovery card must show 已忽略作者 (never 黑名单作者) and dialog offers 移出已忽略
  await page.locator('.rail [aria-label="发现"]').click();
  await page.locator(".video-marks .mark-ignore").getByText("已忽略作者").waitFor();
  assert.equal(await page.locator(".video-marks").getByText("黑名单作者").count(), 0);
  await page.locator(".mark-artist").click();
  await page.locator("dialog.creator-dialog[open]").getByRole("button", { name: "移出已忽略" }).waitFor();
});
