/** Event stamps use performance.now()'s clock; older WebKit events used epoch milliseconds. */
export function inputTime(event) {
  const stamp = event?.timeStamp, now = performance.now();
  if (!Number.isFinite(stamp) || stamp < 0) return now;
  const at = stamp > 1e12 ? stamp - performance.timeOrigin : stamp;
  return at >= 0 && at <= now + 1000 ? at : now;
}
