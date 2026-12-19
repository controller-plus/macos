// Phone finish effects on the SDK's unchanged Wheel/Flight geometry. Keep the
// 3.2-second rim light and the instrument's fixed glow separate from Pixel FX.
export function paintHardwareEffects(ctx, l, theme, time, moving = true) {
  const accent = theme.accent || "#ff9f1c";
  ctx.save(); ctx.shadowColor = accent; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
  if (l.mode === "wheel") {
    const r = l.R + 2, dy = l.R * .8 + 2, dx = Math.sqrt(r * r - dy * dy);
    const start = Math.atan2(dy, -dx), end = Math.atan2(dy, dx) + Math.PI * 2;
    const outline = new Path2D(); outline.arc(l.cx, l.cy, r, start, end); outline.closePath();
    const length = r * (end - start) + dx * 2;
    ctx.strokeStyle = accent; ctx.globalAlpha = .7; ctx.lineWidth = 2; ctx.shadowBlur = 8; ctx.stroke(outline);
    ctx.globalAlpha = 1; ctx.strokeStyle = "#fff"; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.shadowBlur = 9;
    ctx.setLineDash([length * .08, length * .92]);
    ctx.lineDashOffset = -(moving ? time % 3200 / 3200 : 0) * length; ctx.stroke(outline);
  } else if (l.mode === "flight") {
    const ring = new Path2D(); ring.arc(l.cx, l.cy, l.R + 7, 0, Math.PI * 2);
    ctx.strokeStyle = accent; ctx.globalAlpha = .8; ctx.lineWidth = 2.5; ctx.shadowBlur = 10; ctx.stroke(ring);
  }
  ctx.restore();
}
