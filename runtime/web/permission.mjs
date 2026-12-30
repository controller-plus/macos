import { tr } from './locale.mjs';
export const controlGrant=(name,os='macOS')=>tr(os==='macOS'?'This lets {0} move the pointer and type on this Mac.':'This lets {0} move the pointer and type on this computer.',name);
export function permissionGuide(p,backendState,{el,action,request,fix=null,help=null}) {const parts=[];
  const problem = p.inputProblem;
  if (problem?.code === "accessibility") {
    const open = el("button", { type: "button", className: "btn small", textContent: tr("Open Accessibility settings") });
    open.addEventListener("click", () => action({ action: "accessibility-open" }));
    const screen = el("div", { className: "lcd", role: "status" }, el("b", { textContent: tr("Allow this Mac to use your phone") }),
      problem.text ? el("p", { textContent: problem.text }) : "",
      el("ol", {}, el("li", { textContent: tr("Open Accessibility settings.") }), el("li", { textContent: tr("Switch Controller+ on. Use your Mac password if asked.") })),
      el("small", { textContent: tr("Checks every second. Your phone works as soon as access is allowed.") }));
    const actions = el("div", { className: "permission-actions" }, open);
    const card = el("div", { className: "permission-card waiting" }, screen, actions);
    if (backendState.accessibilityAsked) {
      const repair = backendState.accessibilityFix;
      const fix = el("button", { type: "button", className: "btn light small", textContent: repair?.state === "working" ? tr("Working…") : tr("Fix it"), disabled: repair?.state === "working" });
      fix.addEventListener("click", () => {
        fix.disabled = true; fix.textContent = tr("Working…");
        request("/api/action", { action: "accessibility-fix" }).catch(error => {
          fix.disabled = false; fix.textContent = tr("Fix it");
          screen.append(el("p", { className: "permission-result failed", role: "status", textContent: error.message }));
        });
      });
      screen.append(el("div", { className: "stale-permission" }, el("b", { textContent: tr("Already on, but still not working?") }), el("p", { textContent: tr("macOS may remember an older copy. Try Fix it, or follow these steps:") }),
        el("ol", {}, el("li", { textContent: tr("Select each Controller+ in the list and press −.") }), el("li", { textContent: tr("Add this copy of Controller+ and switch it on again.") })),
        el("small", { textContent: tr("Fix it clears only this app's old permission and asks again.") })));
      if (repair) screen.append(el("p", { className: "permission-result " + repair.state, role: "status", textContent: ({ working: "Working: ", done: "Done: ", failed: "Fix it failed: " }[repair.state] || "") + repair.message }));
      actions.append(fix);
    }
    parts.push(card);
  } else if (problem) {
    const line = el("div", { className: "row-note input-problem", role: "status" }, el("b", { textContent: problem.text }));
    if (["layout-approval","system-approval"].includes(problem.code)) {
      const preset=problem.code==='layout-approval';
      const allow = el("button", { type: "button", className: "btn small", textContent: preset?tr('Allow mouse control'):tr('Allow mouse, keyboard and media') });
      allow.addEventListener("click", () => action({ action: "allow-system", playerId: p.id, ...(preset?{preset:true}:{}), enabled: true }));
      line.append(allow,el('small',{className:'control-grant',textContent:controlGrant(p.name,backendState.os)}));
    }
    // No gamepad can be made here: the way out sits beside the sentence that says so.
    if (problem.code === "gamepad") {
      for (const way of fix || []) { const b = el("button", { type: "button", className: "btn small", textContent: way.label }); b.addEventListener("click", way.action); line.append(b); }
      if (help) line.append(help);
    }
    parts.push(line);
  }

return parts;}
