import { tr } from './locale.mjs';
// Use the route carrying controls, never the signaling socket or the Wi-Fi name.
export function describeLink(phone, os) {
  const local = ["local", "lan"].includes(phone.route);
  const direct = local || phone.route === "p2p";
  const relayed = ["relay", "turn"].includes(phone.route);
  const cellular = (phone.connection?.network || phone.network) === "cellular";
  const measured = Number.isFinite(phone.pingMs) && phone.pingMs >= 0;
  const slow = measured && phone.pingMs >= 120;
  const path = ({local:tr("Local connection"), lan:tr("Direct on this network"), p2p:tr("Peer to peer"),
    turn:tr("Via a nearby server"), relay:tr("Via server")})[phone.route] || tr("Checking connection");
  const steps = [];
  if (relayed) {
    steps.push(cellular ? tr("This phone is using mobile data. Join the computer’s Wi-Fi to try a shorter route.") :
      tr("Use the same home network on both devices. Guest Wi-Fi can keep devices apart."));
    if (os === "macOS") steps.push(tr("On this Mac, open System Settings → Privacy & Security → Local Network. Allow Controller+."));
    else if (os === "Windows") steps.push(tr("On a trusted home network, check that Windows Firewall allows Controller+ on private networks."));
    else steps.push(tr("Check that your computer allows Controller+ to communicate on this local network."));
    steps.push(tr("If you use a VPN, check that it allows local connections."));
  } else if (direct && slow) steps.push(tr("Move closer to the Wi-Fi access point. Check for downloads using the connection."));
  return {direct, relayed, path, steps, slow, ping:measured ? (phone.pingMs < 1 ? "<1" : Math.round(phone.pingMs))+" ms" : tr("Measuring…"),
    caption:relayed ? tr("Keep playing while you check the connection.") :
      local ? tr("Controls travel straight to this computer over your network.") :
      direct ? tr("Controls go straight from the phone to this computer.") : tr("Waiting for the phone to report its route.")};
}

export function mountPhoneLink({request}) {
  const make = (tag, cls, text = "") => Object.assign(document.createElement(tag),{className:cls,textContent:text});
  const panel = make("div","phone-route-popover");
  panel.id = "phone-route-popover"; panel.hidden = true;
  panel.setAttribute("role","region"); panel.setAttribute("aria-label",tr("Phone connection"));
  const who = make("span","pl-who"), close = make("button","pl-close","×");
  close.type = "button"; close.setAttribute("aria-label",tr("Close connection panel"));
  const line = make("div","pl-line"), route = make("strong","pl-route"), ping = make("strong","pl-ping");
  line.append(route,ping);
  const diagram = make("div","pl-track"), phone = make("span","pl-phone",tr("Phone")),
    via = make("span","pl-via"), computer = make("span","pl-computer",tr("Computer"));
  diagram.append(phone,via,computer);
  const caption = make("p","pl-caption"), steps = make("ol","pl-steps");
  const footer = make("div","pl-footer"), retry = make("button","pl-retry",tr("Retry direct connection")), details = make("button","pl-details",tr("Details"));
  retry.type = details.type = "button"; details.dataset.openDetails = "";
  const note = make("p","pl-note"); note.setAttribute("role","status");
  footer.append(retry,details);
  panel.append(who,close,line,diagram,caption,steps,footer,note);
  document.body.append(panel);
  // The panel is made once: after a change of language its fixed words follow.
  document.addEventListener("controllerplus-languagechange", () => {
    panel.setAttribute("aria-label",tr("Phone connection")); close.setAttribute("aria-label",tr("Close connection panel"));
    phone.textContent = tr("Phone"); computer.textContent = tr("Computer");
    retry.textContent = tr("Retry direct connection"); details.textContent = tr("Details");
  });
  let key, current, platform, identity, routeKey, hintTimer, requesting, hintSeen = false, cooldown;
  function place() {
    if (panel.hidden || !key) return;
    const box = key.getBoundingClientRect();
    if (!key.isConnected || box.bottom <= 0 || box.top >= innerHeight) return hide();
    const left = Math.max(12,Math.min(innerWidth-panel.offsetWidth-12,box.left));
    panel.style.left = left+"px";
    const below = box.bottom+9, top = innerHeight-below < 255 && box.top > innerHeight/2 ?
      Math.max(12, box.top-panel.scrollHeight-12) : below;
    panel.style.top = top+"px"; panel.style.maxHeight = Math.max(120,innerHeight-top-12)+"px";
  }
  function hide() {
    clearTimeout(hintTimer);
    panel.hidden = true;
    key?.setAttribute("aria-expanded","false");
  }
  function show(manual) {
    if (!key || !current) return;
    hintSeen = true; clearTimeout(hintTimer);
    key.setAttribute("aria-expanded","true");
    panel.hidden = false; panel.scrollTop = 0; place();
    if (manual) close.focus({preventScroll:true});
  }
  function clearRequest() {
    clearTimeout(cooldown); requesting = null; note.textContent = "";
    retry.disabled = false; retry.textContent = tr("Retry direct connection");
  }
  retry.onclick = async () => {
    if (!current?.canRetryDirect || requesting) return;
    const ticket = requesting = {};
    retry.disabled = true; retry.textContent = tr("Checking…");
    try {
      const response = await request("/api/action",{action:"retry-direct",playerId:current.id});
      const result = await response.json();
      if (requesting !== ticket) return;
      note.textContent = result.started ? tr("Waiting for the phone to connect directly…") : tr("A check may already be running. Keep the phone open.");
    } catch {
      if (requesting !== ticket) return;
      note.textContent = tr("Couldn’t start a check. Make sure the phone is still connected.");
    }
    place();
    cooldown = setTimeout(() => {
      if (requesting !== ticket) return;
      clearRequest(); note.textContent = tr("Still using the server. Check the steps above and retry."); place();
    },8500);
  };
  close.onclick = () => { hide(); key?.focus({preventScroll:true}); };
  details.onclick = hide;
  document.addEventListener("pointerdown",e=>{
    if (!panel.hidden && !panel.contains(e.target) && !key?.contains(e.target)) hide();
  },true);
  document.addEventListener("keydown",e=>{
    if (e.key === "Escape" && !panel.hidden) { e.preventDefault(); e.stopPropagation(); close.click(); }
  },true);
  window.addEventListener("resize",place);
  document.addEventListener("scroll",e=>{if(e.target!==panel) place();},true);
  return {sync(p, os) {
    const trigger = document.getElementById("phone-link-key");
    if (!p?.connected || p.approved === false || !trigger || document.getElementById("stage-phone")?.dataset.phone !== p.id) {
      hide(); clearRequest(); current = key = identity = routeKey = null; return;
    }
    if (p.id !== identity) { hide(); clearRequest(); hintSeen = false; identity = p.id; routeKey = null; }
    key = trigger; current = p; platform = os;
    const info = describeLink(current,platform);
    key.onclick = () => panel.hidden ? show(true) : hide();
    key.setAttribute("aria-controls",panel.id);
    key.setAttribute("aria-expanded",String(!panel.hidden));
    key.title = tr("Connection details");
    key.dataset.tone = panel.dataset.tone = !info.direct || info.slow ? "warning" : "direct";
    who.textContent = "P"+p.id.replace(/^p/,"")+" · "+p.name;
    route.textContent = info.path; ping.textContent = info.ping;
    ping.title = p.route === "relay" ? tr("Phone to server round trip") : tr("Phone to computer round trip");
    via.textContent = info.direct ? tr("Direct") : info.relayed ? tr("Server") : tr("Checking");
    caption.textContent = info.caption;
    const fingerprint = JSON.stringify(info.steps);
    if (steps.dataset.content !== fingerprint) {
      steps.replaceChildren(...info.steps.map(step=>make("li","",step))); steps.dataset.content = fingerprint;
    }
    retry.hidden = !info.relayed || !p.canRetryDirect;
    if (routeKey !== p.route) {
      const recovered = info.direct && !panel.hidden && routeKey && ["relay","turn"].includes(routeKey);
      clearTimeout(hintTimer); clearRequest();
      if (recovered) note.textContent = tr("Connection restored.");
      routeKey = p.route;
      if (info.relayed && !hintSeen) hintTimer = setTimeout(()=>{
        if (!document.hidden && !document.querySelector("dialog[open]") && key?.getBoundingClientRect().width) show(false);
      },8500);
    }
    place();
  }};
}
