import { tr, leftToRight } from './locale.mjs';
// Connection details and Report a problem: what this computer and each phone are doing, with
// the shared short codes, the recent steps, and a report the owner can edit, email or copy.
// The runtime supplies a safe snapshot (diagnostics.mjs); nothing here sends a report by itself.

const INPUT = { starting: "Starting", ready: "Ready", unavailable: "Not available", stopped: "Stopped", test: "Test mode", unknown: "Unknown" };
const MODES = { gamepad: "Controller", trackpad: "Trackpad", keyboard: "Keyboard", deck: "Button deck" };
const RELAY = { off: "Off", connecting: "Connecting", renewing: "Renewing its room", reconnecting: "Reconnecting", ready: "Ready", error: "Cannot connect" };
// A mail link longer than this is cut at its oldest steps; Copy report always has every line.
const MAIL_LIMIT = 7000;

export function mailLink(subject, body) {
  const link = (text) => `mailto:hello@controller.plus?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  let text = body;
  while (link(text).length > MAIL_LIMIT && text.includes("\n")) {
    const lines = text.split("\n"), steps = lines.findIndex((l) => /^Recent steps/.test(l));
    // Drop the oldest step, or the last line when there are no steps left to drop.
    if (steps >= 0 && steps + 1 < lines.length) lines.splice(steps + 1, 1); else lines.pop();
    text = lines.join("\n");
  }
  return link(text);
}

// count(action) tells usage data which support key was used (the runtime decides whether to send).
export function mountConnectionDetails({ request, root = document, timers = globalThis, count = () => {} }) {
  const $ = (id) => root.getElementById(id);
  const details = $("details-dialog"), report = $("report-dialog");
  let timer = 0, refreshing = false, stopped = false, subject = "";
  const el = (tag, props = {}, ...children) => { const n = Object.assign(root.createElement(tag), props); n.append(...children.filter((c) => c != null)); return n; };
  const chip = (c) => el("b", { className: "code-chip " + c.level, textContent: c.code, title: c.text });
  const codeRow = (c) => el("div", { className: "code-row " + c.level }, chip(c), el("span", { className: "code-words" }, el("strong", { textContent: c.text }), c.action && c.action !== "Nothing to do." ? el("small", { textContent: c.action }) : null));
  const time = (at) => new Date(at).toISOString().slice(11, 19);
  function render(d) {
    const c = d.computer, relay = c.relay;
    $("details-now").replaceChildren(el("div", { className: "details-lcd lcd" },
      el("p", { className: "details-lcd-top" }, el("span", { textContent: tr("THIS COMPUTER") }), el("span", { textContent: `CONTROLLER+ ${d.app.version}`.toUpperCase() })),
      ...c.codes.map(codeRow),
      el("dl", { className: "details-facts" },
        el("dt", { textContent: tr("Computer input") }), el("dd", { textContent: tr(INPUT[c.input]) || c.input }),
        el("dt", { textContent: tr("Gamepads") }), el("dd", { textContent: c.gamepad ? tr("Can be created") : tr("Not available") }),
        el("dt", { textContent: "controller.plus" }), el("dd", { textContent: `${relay.code} · ${tr(RELAY[relay.state]) || relay.state}` + (relay.attempt ? ` · attempt ${relay.attempt}` : "") + (relay.error ? ` · ${relay.error}` : "") }),
        el("dt", { textContent: tr("On this Wi-Fi") }), el("dd", { textContent: (c.local.address || tr("Address not shown")) + (c.local.port ? ` · port ${c.local.port}` : "") + (c.local.securePort ? ` · app port ${c.local.securePort}` : "") }),
        el("dt", { textContent: tr("System") }), el("dd", { textContent: `${d.system.os} · ${d.system.arch}` }))));
    $("details-phones").replaceChildren(...(d.phones.length ? d.phones.map((p) => el("article", { className: "details-phone" + (p.connected ? "" : " away") },
      el("div", { className: "details-phone-top" }, el("b", { className: "player-tag", textContent: "P" + p.player }),
        el("span", {}, el("strong", { textContent: `${tr("Player")} ${p.player} · ${tr(MODES[p.mode])}` }),
          el("small", { textContent: [p.connected ? p.routeText : tr("Not connected"), p.app, p.network, p.pingMs === null ? null : leftToRight(p.pingMs + " ms")].filter(Boolean).join(" · ") }))),
      ...p.codes.map(codeRow))) : [el("p", { className: "details-empty", textContent: tr("No phones yet. Scan this computer's code with a phone to add one.") })]));
    const log = $("details-log"), top = log.scrollTop;
    log.replaceChildren(...(d.entries.length ? d.entries.slice().reverse().map((e) => el("li", { className: "log-entry " + e.level },
      el("time", { dateTime: e.at, textContent: time(e.at) }), e.code ? el("b", { className: "code-chip " + e.level, textContent: e.code }) : el("i", { className: "code-gap" }),
      el("span", { textContent: e.text }))) : [el("li", { className: "log-entry info" }, el("span", { textContent: tr("No steps yet.") }))]));
    log.scrollTop = top;
  }
  async function refresh() {
    if (stopped || !details.open || refreshing) return;
    refreshing = true;
    try {
      render(await (await request("/api/diagnostics")).json());
      $("details-message").textContent = "";
    } catch (error) {
      $("details-message").textContent = error.message || tr("Could not read the details. Try again.");
    } finally {
      refreshing = false;
      timers.clearTimeout(timer);
      if (!stopped && details.open) timer = timers.setTimeout(refresh, 2000);
    }
  }
  async function copy(text, status) {
    try {
      try { await navigator.clipboard.writeText(text); }
      catch {
        const field = el("textarea", { value: text });
        field.setAttribute("aria-hidden", "true");
        Object.assign(field.style, { position: "fixed", opacity: "0", width: "1px", height: "1px" });
        const host = report.open ? report : details.open ? details : root.body, focus = root.activeElement;
        host.append(field); field.select();
        const done = root.execCommand("copy");
        field.remove(); focus?.focus?.();
        if (!done) throw new Error(tr("Could not copy. Select the report text and copy it yourself."));
      }
      status.textContent = tr("Copied. Paste it into an email to hello@controller.plus.");
      return true;
    } catch (error) { status.textContent = error.message; return false; }
  }
  function openDetails() {
    if (!details.open) details.showModal();
    count("details-open");
    void refresh();
  }
  async function openReport() {
    try {
      const r = await (await request("/api/report")).json();
      subject = r.subject;
      $("report-body").value = r.body;
      $("report-email").href = mailLink(subject, r.body);
      $("report-message").textContent = "";
      if (details.open) details.close();
      report.showModal();
      count("report-open");
      // The cursor waits under the first question.
      $("report-body").focus({ preventScroll: true });
      $("report-body").setSelectionRange(tr("What happened?\n").length, tr("What happened?\n").length);
      $("report-body").scrollTop = 0;
    } catch (error) {
      (details.open ? $("details-message") : $("error") || $("details-message")).textContent = error.message || tr("Could not prepare the report. Try again.");
    }
  }
  details.addEventListener("close", () => timers.clearTimeout(timer));
  $("details-close").addEventListener("click", () => details.close());
  $("report-close").addEventListener("click", () => report.close());
  $("details-copy").addEventListener("click", async () => {
    try {
      const r = await (await request("/api/report")).json();
      if (await copy(`To: ${r.to}\nSubject: ${r.subject}\n\n${r.body}`, $("details-message"))) count("details-copy");
    } catch (error) { $("details-message").textContent = error.message; }
  });
  $("details-report").addEventListener("click", openReport);
  $("report-copy").addEventListener("click", async () => {
    if (await copy(`To: hello@controller.plus\nSubject: ${subject}\n\n${$("report-body").value}`, $("report-message"))) count("report-copy");
  });
  // The draft carries what the owner edited. Automated browsers (tests, captures) never open a
  // mail app; the dialog keeps Copy report for them.
  $("report-email").addEventListener("click", (event) => {
    $("report-email").href = mailLink(subject, $("report-body").value);
    if (navigator.webdriver) { event.preventDefault(); $("report-message").textContent = tr("Email is off in this test browser. Use Copy report."); return; }
    count("report-email");
    $("report-message").textContent = tr("Your email app opens with this report. If it does not, use Copy report.");
  });
  for (const id of ["details-open", "status-details"]) $(id)?.addEventListener("click", () => { root.getElementById("settings-dialog")?.close?.(); openDetails(); });
  $("report-open")?.addEventListener("click", () => { root.getElementById("settings-dialog")?.close?.(); void openReport(); });
  // A code on a phone's page opens the details too.
  root.addEventListener("click", (event) => { if (event.target.closest?.("[data-open-details]")) openDetails(); });
  return { openDetails, openReport, stop() { stopped = true; timers.clearTimeout(timer); } };
}
