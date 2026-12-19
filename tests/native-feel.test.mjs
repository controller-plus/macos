import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

// The studio's native-feel script, run against a minimal document.
async function load({ mac }) {
  const listeners = [];
  const element = { classList: { add() {}, remove() {}, contains: (c) => mac && c === "mac-window" } };
  const document = {
    documentElement: element, body: element,
    addEventListener: (type, fn, options) => listeners.push({ type, options }),
    querySelectorAll: () => [],
  };
  const source = await fs.readFile(new URL("../runtime/web/native.mjs", import.meta.url), "utf8");
  vm.runInNewContext(source, { document, MutationObserver: class { observe() {} } });
  return listeners;
}

test("in the Mac window the studio has no blocking wheel listener, so WebKit scrolls it", async () => {
  // WebKit stops wheel scrolling when a non-passive wheel listener meets overscroll-behavior: none
  // (checked in a WKWebView on 6 Nov 2026: 0 px before, 600 px after). The Mac app turns page zoom
  // off natively, so the ctrl + wheel blocker is only for browser windows.
  assert.equal((await load({ mac: true })).filter((l) => l.type === "wheel").length, 0);
  const browser = (await load({ mac: false })).filter((l) => l.type === "wheel");
  assert.equal(browser.length, 1);
  assert.equal(browser[0].options?.passive, false, "browsers still block ctrl + wheel page zoom");
});
