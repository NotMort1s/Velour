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
    let pageNumber = 1;
    let query = "";
    const tasks = new Set();
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command === "active_tun") return true;
        if (command !== "core_request") return null;
        if (args.method === "hello") return { lang: "zh-Hans", destination: "D:/Downloads" };
        if (args.method === "settings.get") return { browse_site_order: ["JableTV"], proxy_mode: "direct", minimum_free_gb: 10, download_directory: "D:/Downloads" };
        if (args.method === "settings.system-proxy") return { status: "disabled", endpoint: "" };
        if (args.method === "settings.site") return { host: "example.com", available: ["example.com"], ua: "", has_cookie: false };
        if (args.method === "browse.status" && window.failDiscovery) return {
          status: "error", message: "DNS lookup failed", diagnostic: { reason: "dns", site: "JableTV", proxy: "direct" },
        };
        if (args.method === "browse.options") return {
          sites: ["JableTV"], site: "JableTV", filters: {}, draft: [], current: [],
          skipDownloaded: true, skipBlacklist: true,
        };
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
          const { urls } = args.params;
          window.submissions.push(urls);
          if (window.failBatch === window.submissions.length) throw new Error("Batch interrupted");
          return urls.map(input => {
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
  assert.deepEqual(await page.evaluate(() => window.submissions), [urls, ["https://example.com/fixed"]]);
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
  assert.deepEqual(await page.evaluate(() => window.submissions), [urls.slice(0, 100), urls.slice(100), urls.slice(100)]);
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
  await click("检测系统代理");
  await page.getByText(/TUN 不提供代理地址/).waitFor();
  await page.getByLabel("代理模式").selectOption("manual");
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
