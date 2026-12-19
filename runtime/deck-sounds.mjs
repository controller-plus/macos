import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { validDeckId } from "./decks.mjs";
export const MAX_SOUND_BYTES = 10 * 1024 * 1024;
// Validate both the declared type/extension and a container signature. Decode/playback still
// belongs to the native audio stack, and the upload's filename is never used as a local path.
const formats = {
  ".wav": { types: ["audio/wav", "audio/wave", "audio/x-wav"], check: b => b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE" },
  ".mp3": { types: ["audio/mpeg", "audio/mp3"], check: b => b.toString("ascii", 0, 3) === "ID3" || b[0] === 255 && (b[1] & 224) === 224 },
  ".ogg": { types: ["audio/ogg", "audio/opus"], check: b => b.toString("ascii", 0, 4) === "OggS" },
  ".opus": { types: ["audio/ogg", "audio/opus"], check: b => b.toString("ascii", 0, 4) === "OggS" },
  ".flac": { types: ["audio/flac", "audio/x-flac"], check: b => b.toString("ascii", 0, 4) === "fLaC" },
  ".m4a": { types: ["audio/mp4", "audio/x-m4a"], check: b => b.toString("ascii", 4, 8) === "ftyp" },
  ".aac": { types: ["audio/aac"], check: b => b[0] === 255 && (b[1] & 246) === 240 },
  ".aiff": { types: ["audio/aiff", "audio/x-aiff"], check: b => b.toString("ascii", 0, 4) === "FORM" && ["AIFF", "AIFC"].includes(b.toString("ascii", 8, 12)) },
  ".aif": { types: ["audio/aiff", "audio/x-aiff"], check: b => b.toString("ascii", 0, 4) === "FORM" && ["AIFF", "AIFC"].includes(b.toString("ascii", 8, 12)) },
};
export function createSounds({ directory } = {}) {
  const folder = directory && path.join(directory, "sounds");
  return {
    async upload(stream, filename, contentType) {
      if (!folder) throw new Error("state_directory_required");
      if (typeof filename !== "string" || filename.length > 160 || /[\\/\p{C}]/u.test(filename)) throw new Error("invalid_audio");
      const ext = path.extname(filename).toLowerCase(), format = formats[ext];
      // Some browsers (WebKit) send no type for a picked file: then the extension and the
      // signature decide.
      const type = String(contentType ?? "").split(";")[0].trim().toLowerCase();
      if (!format || !(format.types.includes(type) || ["", "application/octet-stream"].includes(type))) throw new Error("invalid_audio");
      let size = 0; const chunks = [];
      // Do not destroy the incoming request before the API can send a 413 response.
      for await (const chunk of stream.iterator({ destroyOnReturn: false })) { size += chunk.length; if (size > MAX_SOUND_BYTES) throw new Error("sound_too_large"); chunks.push(chunk); }
      const data = Buffer.concat(chunks); if (data.length < 12 || !format.check(data)) throw new Error("invalid_audio");
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      const id = crypto.randomBytes(12).toString("hex");
      await fs.writeFile(path.join(folder, id + ext), data, { flag: "wx", mode: 0o600 });
      return { id, file: id, name: filename, bytes: size };
    },
    async resolve(id) {
      if (!folder || !validDeckId(id)) throw new Error("sound_not_found");
      for (const ext of Object.keys(formats)) {
        const file = path.join(folder, id + ext);
        try { const st = await fs.lstat(file); if (st.isFile() && st.size <= MAX_SOUND_BYTES) return file; } catch (e) { if (e.code !== "ENOENT") throw e; }
      }
      throw new Error("sound_not_found");
    },
  };
}
