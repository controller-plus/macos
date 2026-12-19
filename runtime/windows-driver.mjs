import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

// Official, unmodified ViGEmBus v1.22.0 release asset. Keep in sync with the
// Windows third-party/vigembus/README.txt and scripts/build.py.
export const XBOX_DRIVER_FILE = "ViGEmBus_1.22.0_x64_x86_arm64.exe";
export const XBOX_DRIVER_ASSET = "native/" + XBOX_DRIVER_FILE;
export const XBOX_DRIVER_SHA256 =
  "89220a7865076b342892f98865f3499fb7c4cfd673159e89d352c360fd014c6a";

// The script is constant. The locally generated filename is passed as data in
// the environment, never interpolated into PowerShell or a shell command.
const installScript = `
$ErrorActionPreference = 'Stop'
try {
  $installer = Start-Process -FilePath $env:CONTROLLER_PLUS_DRIVER_INSTALLER -Verb RunAs -Wait -PassThru
  exit $installer.ExitCode
} catch {
  exit 1
}
`;

export async function installXboxDriver({
  asset,
  platform = process.platform,
  spawnProcess = spawn,
} = {}) {
  if (platform !== "win32") throw new Error("Windows is required.");
  const bytes = await asset(XBOX_DRIVER_ASSET);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== XBOX_DRIVER_SHA256)
    throw new Error("The bundled driver integrity check failed.");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "controller-plus-driver-"));
  try {
    const file = path.join(directory, XBOX_DRIVER_FILE);
    await fs.writeFile(file, bytes, { mode: 0o700, flag: "wx" });
    return await launchXboxDriverInstaller(file, { platform, spawnProcess });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

// Internal launcher split out to test argument handling without executing a
// Windows installer. The bridge only calls installXboxDriver with bundled bytes.
export async function launchXboxDriverInstaller(
  file,
  { platform = process.platform, spawnProcess = spawn } = {},
) {
  if (platform !== "win32") throw new Error("Windows is required.");
  const powershell = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32", "WindowsPowerShell", "v1.0", "powershell.exe",
  );
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawnProcess(powershell, [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand",
      Buffer.from(installScript, "utf16le").toString("base64"),
    ], {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
      env: { ...process.env, CONTROLLER_PLUS_DRIVER_INSTALLER: file },
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
  if (![0, 1641, 3010].includes(exitCode))
    throw new Error("Driver setup did not finish. Approve the Windows prompt and try again.");
  return { restartRequired: exitCode !== 0 };
}
