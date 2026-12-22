import test from "node:test";
import assert from "node:assert/strict";
import { stickKeys } from "../runtime/web/stick-keys.mjs";
import { presetOutput } from "../runtime/presets.mjs";

const names = (keys) => keys.map((on, i) => (on ? ["up", "down", "left", "right"][i] : "")).filter(Boolean).join("+");
const at = (degrees, reach) => { const a = degrees * Math.PI / 180; return [Math.cos(a) * reach, -Math.sin(a) * reach]; };

test("a stick that sends keys has eight equal zones, and the diagonal ones press two keys at any reach", () => {
  assert.equal(names(stickKeys(0, 0)), "");
  assert.equal(names(stickKeys(...at(45, 0.3))), "", "inside the first third nothing is pressed");
  for (const reach of [0.4, 0.6, 1]) {
    for (const [degrees, want] of [[0, "right"], [20, "right"], [25, "up+right"], [45, "up+right"], [65, "up+right"], [70, "up"], [90, "up"], [135, "up+left"], [180, "left"],
      [-45, "down+right"], [-90, "down"], [-135, "down+left"], [-160, "left"]])
      assert.equal(names(stickKeys(...at(degrees, reach))), want, `${degrees} degrees at ${reach}`);
  }
});

test("a half-pushed diagonal holds both keys of a stick mapped to the arrow keys", () => {
  const key = (code) => ({ type: "key", code });
  const preset = { buttons: Array(12).fill(null), dpad: [null, null, null, null],
    sticks: [{ mode: "keys", directions: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map(key) }, { mode: "right", directions: [null, null, null, null] }] };
  const [x, y] = at(45, 0.45); // each axis is about 0.32: under the old per-axis threshold of 0.35
  const out = presetOutput(preset, [x, y, 0, 0], Array(16).fill(0), true);
  assert.deepEqual([...out.keys].sort(), ["ArrowRight", "ArrowUp"]);
});

test("once held, neither angular nor radial jitter restarts a key", () => {
  const held={};
  const sample=(deg,r)=>stickKeys(...at(deg,r),held);
  assert.deepEqual(sample(20,.36),[false,false,false,true]);
  assert.deepEqual(sample(24,.32),[false,false,false,true]);
  assert.deepEqual(sample(30,.32),[true,false,false,true]);
  assert.deepEqual(sample(23,.26),[false,false,false,false]);
  assert.deepEqual(sample(30,.32),[false,false,false,false]);
});
