import test from 'node:test';
import assert from 'node:assert/strict';

// A missing module fails each regression on the old implementation.
const feel = await import('../runtime/pointer-feel.mjs').catch(() => ({}));
const settings = { trackingSpeed: 0.875, reportRate: 120, resolution: 400, naturalScroll: false };
const close = (a, b, tolerance = 1e-8) => assert(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

// Independent scalar oracle, derived from the published equations, using the
// saved trackpad row at 0.875. No production curve evaluator or table is used.
function reference(mm) {
  const speed = mm / 25.4 * 67 / 120;
  const a = 61604 / 65536, b = (65536 / 65536) ** 2, c = (9830 / 65536) ** 3;
  const p = x => a * x + b * x * x + c * x * x * x;
  const slope = a + 2 * b * 7 + 3 * c * 49;
  const atRoot = p(7) + slope * (17 - 7);
  const result = speed <= 7 ? p(speed) : speed <= 17 ? p(7) + slope * (speed - 7)
    : Math.sqrt(atRoot ** 2 + 2 * atRoot * slope * (speed - 17));
  return result * (96 / 67) * 120;
}

test('pointer matches the trackpad reference from crawl through both tangents', () => {
  for (const mm of [0, 0.1, 1, 5, 10, 25, 50, 100, 200, 318.447761194, 400, 773.373134328, 1000, 1500])
    close(feel.pointerSpeed(mm, settings), reference(mm));
});

test('pointer gain rises through ordinary finger speeds and both joins are smooth', () => {
  let lastGain = 0;
  for (let mm = 0.1; mm < 700; mm += 0.5) {
    const gain = feel.pointerSpeed(mm, settings) / mm;
    assert(gain >= lastGain, `gain fell at ${mm} mm/s`); lastGain = gain;
  }
  // The square-root tail deliberately reduces gain at extreme speeds, like macOS.
  for (const mm of [7, 17].map(x => x * 120 / 67 * 25.4)) {
    const below = feel.pointerSpeed(mm - 1e-5, settings), above = feel.pointerSpeed(mm + 1e-5, settings);
    assert(above > below && above - below < 0.01);
    const left = (feel.pointerSpeed(mm, settings) - below) / 1e-5;
    const right = (above - feel.pointerSpeed(mm, settings)) / 1e-5;
    close(left, right, 0.001);
  }
});

test('settings interpolate coefficients, update live, and retain subpixel movement', () => {
  const pointer = new feel.PointerFeel({ ...settings, trackingSpeed: 0 });
  let total = 0;
  for (let i = 0; i < 1000; i++) total += pointer.move(0.017, 0, i * 1000 / 60).x;
  close(total, 6, 1); // 10 finger points / 160 inch * 96 pixels/inch.
  const slow = feel.pointerSpeed(100, { ...settings, trackingSpeed: 0.5 });
  assert(feel.pointerSpeed(100, settings) > slow);
  const interpolated = feel.selectCurve(feel.DEFAULT_CURVES, 0.78125);
  const low = feel.selectCurve(feel.DEFAULT_CURVES, 0.6875), high = feel.selectCurve(feel.DEFAULT_CURVES, 0.875);
  for (const key of Object.keys(interpolated)) close(interpolated[key], (low[key] + high[key]) / 2);
  const before = pointer.move(17, 0, 17000).x;
  pointer.configure(settings);
  assert(pointer.move(17, 0, 17000 + 1000 / 60).x > before);
});

test('even and Wi-Fi-bunched swipes differ by less than five percent without a sticky start', () => {
  for (const mm of [1, 10, 50, 200, 600]) {
    const swipe = jitter => {
      const p = new feel.PointerFeel(settings); let total = 0;
      for (let i = 0; i < 120; i++) {
        const dx = mm / 25.4 * 160 * 1.7 / 60;
        const out = p.move(dx, 0, i * 1000 / 60 + jitter(i));
        if (i === 0 && mm >= 50) assert(out.x > 0, 'first whole pixel is delivered immediately');
        total += out.x;
      }
      return total;
    };
    const even = swipe(() => 0);
    for (const jitter of [i => i % 2 ? -8 : 8, i => i % 2 ? -15 : 15, i => [15, -1, -14, 0][i % 4]]) {
      // TCP retains ordering even when neighbouring arrival timestamps coincide.
      let previous = -Infinity;
      const bunched = swipe(i => { const target = i * 1000 / 60 + jitter(i); const at = Math.max(previous, target); previous = at; return at - i * 1000 / 60; });
      assert(Math.abs(bunched / even - 1) <= 0.05, `${mm} mm/s: ${even} vs ${bunched}`);
    }
  }
});

test('fractional motion is symmetric, finite, and a gesture restart has no speed jump', () => {
  const p = new feel.PointerFeel(settings);
  let x = 0, y = 0;
  for (let i = 0; i < 100; i++) { const d = p.move(0.17, -0.17, i * 16.67); x += d.x; y += d.y; }
  assert(x > 0); assert.equal(x, -y);
  p.move(200, 0, 1700);
  const restart = p.move(1.7, 0, 3000), fresh = new feel.PointerFeel(settings).move(1.7, 0, 3000);
  assert(Math.abs(restart.x - fresh.x) <= 1);
  assert.throws(() => p.move(NaN, 0, 3001));
});

test('scroll carries fractions and respects the Mac scroll direction on both axes', () => {
  const run = naturalScroll => {
    const s = new feel.ScrollFeel({ naturalScroll }); let x = 0, y = 0;
    for (let i = 0; i < 100; i++) for (const e of s.move(0.017, -0.034, i * 16.67)) { x += e.x; y += e.y; }
    return [x, y];
  };
  assert.deepEqual(run(true), [3, -6]); assert.deepEqual(run(false), [-3, 6]);
});

test('only a flick starts momentum, which decays smoothly and closes its phases', () => {
  const slow = new feel.ScrollFeel(settings);
  for (let i = 0; i < 8; i++) slow.move(0, 0.1, i * 16.67);
  assert(!slow.tick(250).some(e => e.momentumPhase === 1));
  const single = new feel.ScrollFeel(settings); single.move(0, 50, 0);
  assert(!single.tick(100).some(e => e.momentumPhase === 1));
  const s = new feel.ScrollFeel(settings), frames = [];
  for (let i = 0; i < 8; i++) frames.push(...s.move(0, 8, i * 16.67));
  frames.push(...s.tick(200));
  assert.equal(frames[0].scrollPhase, 1);
  assert(frames.some(e => e.scrollPhase === 4));
  assert(frames.some(e => e.momentumPhase === 1));
  let previous = Infinity;
  for (let at = 216; at < 3500; at += 16) {
    const step = s.tick(at); frames.push(...step);
    const distance = step.reduce((sum, e) => sum + Math.abs(e.y), 0);
    assert(distance <= previous + 1); previous = distance;
  }
  assert.equal(frames.at(-1).momentumPhase, 3);
  assert(frames.filter(e => e.y).every(e => e.y < 0));
  assert.deepEqual(s.tick(4000), []);
});

test('touch stops momentum immediately; explicit contact prevents false lift-off', () => {
  const s = new feel.ScrollFeel(settings);
  s.touch(2, 0);
  for (let i = 0; i < 8; i++) s.move(0, 8, i * 16.67);
  assert.deepEqual(s.tick(250), [], 'stationary fingers remain in contact');
  // A fresh lift after a flick, rather than a long stationary hold.
  s.move(0, 8, 266); s.move(0, 8, 282); s.move(0, 8, 298);
  assert(s.touch(0, 300).some(e => e.momentumPhase === 1));
  assert(s.touch(1, 301).some(e => e.momentumPhase === 3));
  assert.deepEqual(s.tick(400), []);
});

test('scroll reversal, stopping before lift, cancellation and long stalls do not launch a stale flick', () => {
  const s = new feel.ScrollFeel(settings);
  s.touch(2, 0);
  for (let i = 0; i < 8; i++) s.move(0, 8, i * 16.67);
  assert(!s.touch(0, 500).some(e => e.momentumPhase === 1));
  const drag = new feel.ScrollFeel(settings);
  for (let i = 0; i < 8; i++) drag.move(0, 8, i * 16.67);
  assert(drag.cancel().some(e => e.scrollPhase === 8));
  assert.deepEqual(drag.tick(500), []);
  const reversal = new feel.ScrollFeel(settings);
  for (let i = 0; i < 8; i++) reversal.move(0, 8, i * 16.67);
  reversal.move(0, -8, 130);
  assert(!reversal.tick(215).some(e => e.momentumPhase === 1));
  const stalled = new feel.ScrollFeel(settings);
  for (let i = 0; i < 8; i++) stalled.move(0, 8, i * 16.67);
  stalled.tick(200);
  assert.deepEqual(stalled.tick(700), [{ type: 'system', action: 'scroll', trackpad: true, x: 0, y: 0, scrollPhase: 0, momentumPhase: 3 }]);
});
