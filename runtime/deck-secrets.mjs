import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

export function secretCommand(file, args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let out = "", done = false;
    const finish = (error) => { if (done) return; done = true; clearTimeout(timer); error ? reject(new Error("credential_store_unavailable")) : resolve(out); };
    const timer = setTimeout(() => { child.kill(); finish(true); }, 5000); timer.unref();
    child.on("error", () => finish(true)); child.stdin.on("error", () => {});
    child.stdout.on("data", b => { out += b; if (out.length > 16384) { child.kill(); finish(true); } });
    child.on("close", code => finish(code !== 0)); child.stdin.end(input);
  });
}
export async function privateJSON(directory, name, value) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name), temp = file + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
  try { await fs.writeFile(temp, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 }); await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
}
export async function readPrivateJSON(directory, name) {
  const file = path.join(directory, name), st = await fs.lstat(file);
  if (!st.isFile() || st.size > 65536) throw new Error("invalid_settings");
  return JSON.parse(await fs.readFile(file, "utf8"));
}
// The settings file records which backend owns a credential. A cleared password never falls
// through to an older keychain item. The caller serializes saves with the corresponding settings.
export function createSecretStore({ directory, platform = process.platform, command = secretCommand, service = "plus.controller.deck" } = {}) {
  const account = "owner";
  const key = name => `${service}.${name}`;
  const quote = text => '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  async function dpapi(mode, text) {
    const method = mode === "protect" ? "Protect" : "Unprotect";
    const script = `Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $b=[Convert]::FromBase64String($v); $r=[Security.Cryptography.ProtectedData]::${method}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`;
    return command("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], text);
  }
  // `security -w` prints a password with non-ASCII characters as hex. Decode it only when the
  // bytes are valid UTF-8 text with such characters (an ASCII password is printed as itself).
  function unhex(s) {
    if (!/^(?:[0-9a-f]{2})+$/i.test(s)) return s;
    const bytes = Buffer.from(s, "hex"), text = bytes.toString("utf8");
    return /[^\x20-\x7e]/.test(text) && Buffer.from(text, "utf8").equals(bytes) ? text : s;
  }
  return {
    async save(name, password, previous) {
      if (!["obs", "streamerbot"].includes(name) || typeof password !== "string" || Buffer.byteLength(password) > 1024 || /[\p{C}\p{Zl}\p{Zp}]/u.test(password)) throw new Error("invalid_credential");
      if (!directory) throw new Error("state_directory_required");
      if (!password) {
        if (previous === "keychain") await command("/usr/bin/security", ["delete-generic-password", "-s", key(name), "-a", account]).catch(() => {});
        if (previous === "secret-tool") await command("secret-tool", ["clear", "service", key(name), "account", account]).catch(() => {});
        await fs.rm(path.join(directory, `${name}.credential.json`), { force: true });
        return "none";
      }
      let backend;
      try {
        if (platform === "darwin") {
          await command("/usr/bin/security", ["-i"], `add-generic-password -U -s ${quote(key(name))} -a ${quote(account)} -w ${quote(password)}\n`);
          // security's interactive exit status can hide a failed subcommand. Verify only this
          // app's item before discarding a fallback file; never enumerate the user's keychain.
          const saved = unhex((await command("/usr/bin/security", ["find-generic-password", "-s", key(name), "-a", account, "-w"])).replace(/\r?\n$/, ""));
          if (saved !== password) throw new Error("credential_store_unavailable");
          backend = "keychain";
        }
        else if (platform === "linux") { await command("secret-tool", ["store", "--label=Controller+ streaming", "service", key(name), "account", account], password); backend = "secret-tool"; }
        else if (platform === "win32") { const value = await dpapi("protect", Buffer.from(password).toString("base64")); await privateJSON(directory, `${name}.credential.json`, { value }); return "dpapi"; }
      } catch { /* No usable keychain: use the private state directory. */ }
      if (backend) { await fs.rm(path.join(directory, `${name}.credential.json`), { force: true }); return backend; }
      await privateJSON(directory, `${name}.credential.json`, { value: password }); return "file";
    },
    async read(name, backend) {
      if (!["obs", "streamerbot"].includes(name)) throw new Error("invalid_credential");
      if (!backend || backend === "none") return "";
      if (backend === "keychain") return unhex((await command("/usr/bin/security", ["find-generic-password", "-s", key(name), "-a", account, "-w"])).replace(/\r?\n$/, ""));
      if (backend === "secret-tool") return (await command("secret-tool", ["lookup", "service", key(name), "account", account])).replace(/\r?\n$/, "");
      const { value } = await readPrivateJSON(directory, `${name}.credential.json`);
      if (typeof value !== "string" || value.length > 8192) throw new Error("invalid_credential");
      return backend === "dpapi" ? Buffer.from(await dpapi("unprotect", value), "base64").toString("utf8") : value;
    },
  };
}
