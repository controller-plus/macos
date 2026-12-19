// This version keeps its profiles in one new file, profiles-2.json. It is made on first start
// from the two files 1.12.0 wrote (presets.json: key layouts; profiles.json: gamepad, trackpad
// and keyboard profiles), which are then never written, renamed or removed again: going back to
// 1.12.0 finds them exactly as it left them. The file has one section per store; a store only
// ever replaces its own section.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export const PROFILE_FILE = "profiles-2.json";
const LIMIT = 4 * 1024 * 1024;
const queues = new Map();
function inOrder(file, task) {
  const next = (queues.get(file) || Promise.resolve()).then(task, task);
  queues.set(file, next.catch(() => {}));
  return next;
}
async function readJson(file, limit) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error("Invalid file.");
  return JSON.parse(await fs.readFile(file, "utf8"));
}
/** {doc} when the file is there and readable, {} when it is not there, {unreadable:true} otherwise. */
export async function readDocument(directory) {
  try {
    const doc = await readJson(path.join(directory, PROFILE_FILE), LIMIT);
    if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.version !== 2) throw new Error("Invalid file.");
    return { doc };
  } catch (error) {
    return error.code === "ENOENT" ? {} : { unreadable: true };
  }
}
/** A file an older version wrote. Never changed here. */
export async function readLegacy(directory, name, limit = 262144) {
  try { return { value: await readJson(path.join(directory, name), limit) }; }
  catch (error) { return error.code === "ENOENT" ? {} : { unreadable: true }; }
}
export const unreadableWarning = name => "Could not read " + name + ". Your saved files have been kept.";
export function writeSection(directory, section, value) {
  const file = path.join(directory, PROFILE_FILE);
  return inOrder(file, async () => {
    const current = await readDocument(directory);
    // Never replace a file that is there but cannot be understood: it may be a newer version's.
    if (current.unreadable) throw new Error(unreadableWarning(PROFILE_FILE) + " Restore a readable file before saving profiles.");
    const serialized = JSON.stringify({ ...(current.doc || {}), version: 2, [section]: value }, null, 2) + "\n";
    if (Buffer.byteLength(serialized) > LIMIT) throw new Error("Profile storage is full.");
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = file + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
    try {
      await fs.writeFile(temporary, serialized, { flag: "wx", mode: 0o600 });
      await fs.rename(temporary, file);
    } finally { await fs.rm(temporary, { force: true }); }
  });
}
