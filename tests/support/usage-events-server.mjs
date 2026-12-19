// What the Controller+ events API accepts from a desktop batch and what its /admin summary reads,
// written down from the server's analytics (events from every client, 11 November 2026): event
// names it records, the batch envelope, and the props each desktop event needs to be counted.
// The server keeps props that are short plain words; anything else in a prop is dropped there.
const WORD = /^[A-Za-z0-9_.:-]{1,64}$/;
// Fields every launch and perf event may carry (engineering contract v1, 19 December 2026).
const COMMON = ['os', 'device', 'env', 'osMajor', 'screen'];
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const common = p => ['mac', 'windows', 'linux', 'other'].includes(p.os) && (p.device === undefined || p.device === 'computer')
  && (p.env === undefined || ['production', 'test', 'debug', 'sideload', 'unknown'].includes(p.env)) && (p.osMajor === undefined || int(p.osMajor, 1, 100))
  && (p.screen === undefined || p.screen === 'desktop');
const fields = (p, keys, numbers) => (numbers = [...numbers, 'osMajor'], true) && !!p && typeof p === 'object' && Object.keys(p).every(k => keys.includes(k) || numbers.includes(k))
  && Object.entries(p).every(([k, v]) => numbers.includes(k) ? int(v, 0, 1e9) : typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v)) && common(p);
const plain = (p, keys) => !!p && typeof p === 'object' && Object.keys(p).every(k => WORD.test(k) && keys.includes(k)) && Object.values(p).every(v => typeof v === 'string' && v.length <= 64 && /^[a-z0-9_.:-]+$/i.test(v));
export const ENVELOPE = {install: /^[A-Za-z0-9_-]{8,64}$/, session: /^[A-Za-z0-9_-]{8,64}$/, version: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/, platform: 'desktop'};
const RID = /^[A-Za-z0-9_-]{8,64}$/;
const profileCreated = p => !!p && Object.keys(p).every(k => ['mode', 'source', 'count', 'rid', 'os', 'env'].includes(k))
  && ['gamepad', 'trackpad', 'keyboard', 'deck'].includes(p.mode) && ['copy', 'import', 'starter', 'new'].includes(p.source)
  && Number.isInteger(p.count) && p.count >= 1 && p.count <= 1000 && typeof p.rid === 'string' && RID.test(p.rid)
  && (p.os === undefined || ['mac', 'windows', 'linux'].includes(p.os)) && (p.env === undefined || ['production', 'test', 'debug', 'sideload', 'unknown'].includes(p.env));
export const EVENT_SHAPES = {
  profile_created: profileCreated,
  first_open: p => fields(p, [...COMMON, 'visitor'], []),
  app_open: p => fields(p, COMMON, []),
  // Desktop helper reliability: loop lateness, helper running time and fatal exceptions.
  perf_loop: p => fields(p, COMMON, ['elapsedMs', 'samples', 'slow', 'stalls', 'maxMs']) && p.screen === 'desktop' && int(p.samples, 1, 1e6) && p.slow <= p.samples && p.stalls <= p.slow,
  perf_visit: p => fields(p, [...COMMON, 'reason'], ['activeMs']) && int(p.activeMs, 1, 3600000) && ['background', 'close', 'interval'].includes(p.reason),
  perf_exit: p => fields(p, [...COMMON, 'cause', 'rid', 'affectedVersion'], ['count', 'durationMs']) && ['uncaught', 'promise'].includes(p.cause)
    && int(p.count, 1, 1000) && /^[A-Za-z0-9_-]{8,64}$/.test(p.rid) && (p.durationMs === undefined || int(p.durationMs, 0, 3600000))
    && (p.affectedVersion === undefined || /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(p.affectedVersion)),
  // /admin "Features used": platform · area · action.
  feature_use: p => plain(p, ['area', 'action', 'body', 'buttons', 'screen', 'effect']) && !!p.area && !!p.action,
  // /admin "Modes": platform · mode.
  mode_change: p => plain(p, ['mode']) && !!p.mode,
  // /admin "Codes": platform · code.
  status_code: p => plain(p, ['code', 'route']) && /^[A-Z][0-9]{1,2}$/.test(p.code),
  // /admin "Joins": platform · route.
  phone_join: p => plain(p, ['route', 'app']) && !!p.route,
};
