// Every old-screen operation is independent. A failed callback must never
// stop later releases or prevent installation of the next screen.
export function surfaceSteps(steps) {
  for (const step of steps) { try { step(); } catch (error) { console.warn("Surface cleanup failed", error); } }
}
