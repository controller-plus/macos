/** Positional control IDs are independent of the labels painted on a skin. */
export const BUTTONS = Object.freeze([
  "face.south",
  "face.east",
  "face.west",
  "face.north",
  "shoulder.left",
  "shoulder.right",
  "trigger.left",
  "trigger.right",
  "menu.select",
  "menu.start",
  "stick.left.press",
  "stick.right.press",
  "dpad.up",
  "dpad.down",
  "dpad.left",
  "dpad.right",
]);
export const AXES = Object.freeze([
  "stick.left.x",
  "stick.left.y",
  "stick.right.x",
  "stick.right.y",
]);
export const CLASSIC_LABELS = Object.freeze({
  "face.south": "B",
  "face.east": "A",
  "face.west": "Y",
  "face.north": "X",
});
export const STANDARD_LABELS = Object.freeze({
  "face.south": "A",
  "face.east": "B",
  "face.west": "X",
  "face.north": "Y",
});
export const NEUTRAL = () => ({
  axes: [0, 0, 0, 0],
  buttons: Array(16).fill(0),
});
export function clamp(value, low = -1, high = 1) {
  return Math.max(low, Math.min(high, value));
}
export function deadzone(value, threshold = 0.12) {
  if (Math.abs(value) <= threshold) return 0;
  return (Math.sign(value) * (Math.abs(value) - threshold)) / (1 - threshold);
}
export function controlValue(input, id) {
  const button = BUTTONS.indexOf(id);
  if (button >= 0) return input.buttons?.[button] || 0;
  const axis = AXES.indexOf(id);
  if (axis >= 0) return input.axes?.[axis] || 0;
  return input.custom?.[id] || 0;
}
export function movement(input) {
  return [
    clamp(
      (input.axes?.[0] || 0) +
        (input.buttons?.[15] || 0) -
        (input.buttons?.[14] || 0),
    ),
    clamp(
      (input.axes?.[1] || 0) +
        (input.buttons?.[13] || 0) -
        (input.buttons?.[12] || 0),
    ),
  ];
}
export function physicalStick(x, y, threshold) {
  const length = Math.hypot(x,y);
  if (!threshold) return [x,y];
  if (length <= threshold) return [0,0];
  const gain = deadzone(Math.min(1,length),threshold) / length;
  return [x*gain,y*gain];
}
export function fromGamepad(gamepad, threshold = 0.12) {
  if (gamepad.connected === false) return NEUTRAL();
  return {
    axes: [0,2].flatMap(i => physicalStick(clamp(gamepad.axes[i] || 0),clamp(gamepad.axes[i+1] || 0),threshold)),
    buttons: Array.from({ length: 16 }, (_, i) =>
      clamp(gamepad.buttons[i]?.value || 0, 0, 1),
    ),
  };
}
export function quantize(input) {
  const round = (number) => Math.round(number * 1000) / 1000;
  const result = {
    axes: input.axes.map(round),
    buttons: input.buttons.map(round),
  };
  if (input.motion) result.motion = structuredClone(input.motion);
  return result;
}
