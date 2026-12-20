import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";

// Run after npm run build. All requests stay in the browser fixture.
test("download selection, search and recovery at minimum window size", async t => {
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
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command !== "core_request") return null;
        if (args.method === "hello") return { lang: "zh-Hans", destination: "D:/Downloads" };
        if (args.method !== "tasks.snapshot") return {};
        return {
          cursor: "1", notices: [], paused: false,
          rows: Array.from({ length: 80 }, (_, i) => ({
            id: String(i), title: "Sample " + i, state: "等待中", category: "queued",
            source: "manual", url: "https://example.com/" + i, action: "start",
            destination: "D:/Downloads", progress: 0,
          })),
        };
      },
    };
  });
  await page.goto("http://localhost/");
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
