// Enrich the existing surface without changing its structure or design. The editor can use
// keyState directly; actions and local paths must never be included in the returned fields.
export function duration(seconds) {
  const n = Math.max(0, Math.ceil(Number(seconds) || 0));
  return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
export function keyState(key, states = {}) {
  const obs = states.obs ?? {}, rule = key.light ?? key.toggle;
  let lit = rule === "mic" || rule === "mute" ? states[rule] === true : rule === "obs-live" ? obs.live === true : rule === "obs-rec" ? obs.recording === true : rule === "obs-replay" ? obs.replayActive === true : false;
  if (rule?.startsWith("obs-scene:")) lit = obs.scene === rule.slice(10);
  if (rule?.startsWith("obs-mute:")) lit = Object.hasOwn(obs.muted ?? {}, rule.slice(9)) && obs.muted[rule.slice(9)] === true;
  const a = key.action;
  let badge;
  if (a?.type === "counter") badge = String(states.counters?.[a.id] ?? 0);
  else if (a?.type === "timer") { const timer = states.timers?.[a.id]; badge = duration(timer?.remaining ?? a.seconds ?? 60); lit = timer?.running === true; }
  else if (rule === "obs-live" && obs.live) badge = `LIVE ${duration(obs.stats?.streamDuration)}`;
  else if (rule === "obs-rec" && obs.recording) badge = obs.recordPaused ? "PAUSED" : "REC";
  else if (rule === "obs-replay" && obs.replayActive) badge = "READY";
  // On air and recording show in red.
  const alert = badge !== undefined && (badge.startsWith("LIVE") || badge === "REC");
  return { lit, selected: lit, ...(badge === undefined ? {} : { badge, ...(alert ? { badgeTone: "alert" } : {}) }) };
}
export function enrichDeckSurface(view, deck, states) {
  function visit(node) {
    if (!node || typeof node !== "object") return;
    for (const cell of node.keys ?? []) if (cell.event === "deck-key") {
      const key = deck.pages.find(p => p.id === cell.payload?.page)?.keys.find(k => k.id === cell.payload?.key);
      if (key && cell.badge !== "PRO") Object.assign(cell, keyState(key, states));
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(view.surface?.root);
  return view;
}
