// Complete notice text, shared by every canvas controller. The code stays on each page.
export const LCD_PAGE_MS = 2500;
export function lcdNoticePages(ctx, message, width, size) {
  ctx.font = `800 ${size}px Pixel, monospace`;
  const lines = [];
  for (const paragraph of String(message).toUpperCase().split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && ctx.measureText(line + ' ' + word).width > width) { lines.push(line); line = ''; }
      if (ctx.measureText(word).width <= width) line += (line ? ' ' : '') + word;
      else {
        for (const char of word) {
          if (line && ctx.measureText(line + char).width > width) { lines.push(line); line = ''; }
          line += char;
        }
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
export function paintLCDNotice(ctx, { x, y, w, h }, ink, { hint = '', code = '', hintPage = 0, onNoticePage }, size = 12) {
  const pad = 6, width = w - pad * 2, lineHeight = size * 1.3;
  const message = code && hint.startsWith(code + ' · ') ? hint.slice(code.length + 3) : hint;
  const lines = lcdNoticePages(ctx, message, width, size);
  const heading = code || lines.length > Math.max(1,Math.floor((h-pad*2)/lineHeight)) ? lineHeight : 0;
  const rows = Math.max(1, Math.floor((h - pad * 2 - heading) / lineHeight));
  const pages = Math.max(1, Math.ceil(lines.length / rows)), page = hintPage % pages;
  const shown = lines.slice(page * rows, (page + 1) * rows);
  ctx.save(); ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `800 ${size}px Pixel, monospace`;
  if (heading) ctx.fillText([code,pages > 1 ? `${page + 1}/${pages}` : ''].filter(Boolean).join('  '), x + w / 2, y + pad + lineHeight / 2);
  shown.forEach((line, i) => ctx.fillText(line, x + w / 2, y + pad + heading + lineHeight * (i + .5)));
  ctx.restore();
  onNoticePage?.({ hint, page, pages });
  return { lines, rows, pages, page, shown };
}
