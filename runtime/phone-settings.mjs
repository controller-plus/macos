// The owner's choices about phones joining this computer, kept next to the pairings.
// askNewPhones: a phone that scans this computer's code waits in the studio until the owner lets
// it in (phones already let in, or paired, come straight back). The app turns it on by default;
// the bare companion (tests, embedders) keeps the old behaviour unless asked.
import fs from "node:fs/promises";
import path from "node:path";

export function memoryPhoneSettings(initial = {}) {
  let state = { askNewPhones: initial.askNewPhones === true };
  return {
    get askNewPhones() { return state.askNewPhones; },
    async set(next) { state = { ...state, ...clean(next) }; },
  };
}

export async function openPhoneSettings(directory, { askNewPhones = true } = {}) {
  const file = path.join(directory, "phone-settings.json");
  let state = { askNewPhones };
  try {
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    state = { ...state, ...clean(saved) };
  } catch {}
  return {
    get askNewPhones() { return state.askNewPhones; },
    async set(next) {
      state = { ...state, ...clean(next) };
      const temporary = file + "." + process.pid + ".tmp";
      await fs.writeFile(temporary, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
      await fs.rename(temporary, file);
    },
  };
}

function clean(value) {
  return value && typeof value === "object" && typeof value.askNewPhones === "boolean" ? { askNewPhones: value.askNewPhones } : {};
}
