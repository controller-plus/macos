// An embedded game may have the Gamepad API but no permission to use it.
// A denied read behaves like unplugging the pads, so held inputs are released.
export function browserGamepads(nav = globalThis.navigator) {
  try {
    return nav?.getGamepads?.() ?? [];
  } catch (error) {
    if (error?.name === "SecurityError" || error?.name === "NotAllowedError") return [];
    throw error;
  }
}
