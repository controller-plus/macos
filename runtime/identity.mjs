import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { X509Certificate, createPrivateKey, createPublicKey, createHash } from "node:crypto";
import selfsigned from "selfsigned";
import { localAddress } from "./local-address.mjs";
export function stateDirectory() {
  if (process.env.CONTROLLER_PLUS_STATE_DIR)
    return path.resolve(process.env.CONTROLLER_PLUS_STATE_DIR);
  if (process.platform === "darwin")
    return path.join(os.homedir(), "Library/Application Support/Controller+");
  if (process.platform === "win32")
    return path.join(process.env.LOCALAPPDATA || os.homedir(), "Controller+");
  return path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
    "controller-plus",
  );
}
export async function localIdentity(directory = stateDirectory()) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory())
    throw new Error("The private state directory must be a real directory.");
  await fs.chmod(directory, 0o700);
  const addresses = [
    ...new Set([
      "127.0.0.1",
      "::1",
      "10.0.2.2",
      ...Object.values(os.networkInterfaces())
        .flat()
        .filter((x) => x && !x.internal && x.family === "IPv4")
        .map((x) => x.address),
    ]),
  ];
  const file = path.join(directory, "local-identity.json");
  // The key is this computer's identity: phones that paired pin it, so it is kept for good. The
  // certificate is re-issued with the same key only when it no longer covers the address in the
  // QR code (a new network), adding that address to the ones it had. A VPN, a virtual machine's
  // network or an iPhone plugged in by USB used to make a new key, and every paired phone then
  // failed to reconnect without saying why.
  const required = ["127.0.0.1", localAddress()];
  let identity, keep = null;
  try {
    const s = await fs.lstat(file);
    if (s.isSymbolicLink() || !s.isFile())
      throw new Error("Invalid identity file.");
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    const cert = new X509Certificate(saved.cert);
    if (cert.checkPrivateKey(createPrivateKey(saved.key))) {
      keep = { key: saved.key, addresses: certificateAddresses(cert) };
      if (Date.parse(cert.validTo) > Date.now() + 30 * 86400000 && required.every((ip) => cert.checkIP(ip)))
        identity = saved;
    }
    await fs.chmod(file, 0o600);
  } catch (error) {
    if (error.code !== "ENOENT" && error.message === "Invalid identity file.")
      throw error;
  }
  if (!identity) {
    const covered = [...new Set([...required, ...addresses, ...(keep?.addresses || [])])].slice(0, 64);
    const pems = await selfsigned.generate(
      [{ name: "commonName", value: "Controller+ local companion" }],
      {
        keyType: "ec",
        curve: "P-256",
        algorithm: "sha256",
        notBeforeDate: new Date(Date.now() - 300000),
        notAfterDate: new Date(Date.now() + 365 * 86400000),
        ...(keep ? { keyPair: { privateKey: keep.key, publicKey: createPublicKey(keep.key).export({ type: "spki", format: "pem" }) } } : {}),
        extensions: [
          { name: "basicConstraints", cA: false, critical: true },
          { name: "keyUsage", digitalSignature: true, critical: true },
          { name: "extKeyUsage", serverAuth: true },
          {
            name: "subjectAltName",
            altNames: [
              { type: 2, value: "localhost" },
              ...covered.map((ip) => ({ type: 7, ip })),
            ],
          },
        ],
      },
    );
    identity = { key: keep ? keep.key : pems.private, cert: pems.cert };
    const temporary = path.join(directory, "identity-" + process.pid + ".tmp");
    await fs.writeFile(temporary, JSON.stringify(identity), {
      mode: 0o600,
      flag: "wx",
    });
    await fs.rename(temporary, file);
  }
  const certificate = new X509Certificate(identity.cert);
  return {
    ...identity,
    renew: () => localIdentity(directory),
    fingerprint: certificate.fingerprint256.replaceAll(":", "").toLowerCase(),
    // The key's own fingerprint (SHA-256 of its public key): the same across re-issued
    // certificates, so phones that pin it keep reconnecting after a network change.
    keyFingerprint: createHash("sha256").update(createPublicKey(identity.key).export({ type: "spki", format: "der" })).digest("base64url"),
  };
}

// The IP addresses a certificate covers (its subject alternative names).
function certificateAddresses(cert) {
  return (cert.subjectAltName || "").split(",").map((x) => x.trim()).filter((x) => x.startsWith("IP Address:")).map((x) => x.slice(11));
}
