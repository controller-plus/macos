import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../Sources/InputHelper.swift', import.meta.url), 'utf8');
test('helper advertises position posting and selects only trackpad curves using public IOKit', () => {
  for (const token of ['import IOKit', 'HIDTrackpadAcceleration', 'HIDAccelCurves', 'HIDPointerResolution', 'HIDPointerReportRate', 'IOServiceGetMatchingServices', 'IOObjectRelease', '"pointerMode":"position"', '"trackpadFeel"']) assert(source.includes(token), token);
});
test('helper refreshes global tracking speed and scroll direction without writing settings', () => {
  for (const token of ['com.apple.trackpad.scaling', 'com.apple.swipescrolldirection', 'refreshTrackpadFeel()', 'CFPreferencesCopyValue', 'CFPreferencesSynchronize']) assert(source.includes(token), token);
  assert(!/CFPreferencesSet|defaults\s+write|IORegistryEntrySet/.test(source));
  assert(source.includes('"curves":'), 'the capability contains the hardware table or an empty fallback marker');
});
test('helper posts a continuous phased scroll with pixel, point and fixed-point deltas', () => {
  for (const token of ['.scrollWheelEventIsContinuous', '.scrollWheelEventScrollPhase', '.scrollWheelEventMomentumPhase', '.scrollWheelEventPointDeltaAxis1', '.scrollWheelEventPointDeltaAxis2', '.scrollWheelEventFixedPtDeltaAxis1', '.scrollWheelEventFixedPtDeltaAxis2']) assert(source.includes(token), token);
  assert(source.includes('r.trackpad == true'), 'already accelerated trackpad output has its own bounded path');
});
test('helper sets click counts for double/triple taps and reports the actual mouse displacement', () => {
  for (const token of ['.mouseEventClickState', 'NSEvent.doubleClickInterval', '.mouseEventDeltaX', '.mouseEventDeltaY']) assert(source.includes(token), token);
});

test('the Mac helper offers the native gamepad whenever it is entitled', async () => {
  const fs = await import('node:fs/promises');
  const swift = await fs.readFile(new URL('../Sources/InputHelper.swift', import.meta.url), 'utf8');
  assert.match(swift, /func nativeGamepadOffered\(\) -> Bool \{ hidEntitled\(\) \}/);
  assert.match(swift, /"gamepadAvailable":nativeGamepadOffered\(\),"gamepadEntitled":hidEntitled\(\)/);
  assert(!swift.includes('native-gamepad'));
});
