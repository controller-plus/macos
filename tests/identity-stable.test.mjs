import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import selfsigned from "selfsigned";
import { localIdentity } from "../runtime/identity.mjs";

// Paired phones pin this computer's identity: a network change must not make a new key
// (6 Nov 2026: a new address made a new key and the paired phone sat on "Reconnecting").
test("the identity keeps its key; a certificate that misses the QR address is re-issued with the same key", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "identity-stable-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  // An identity made on another network: its certificate covers only an old address.
  const old = await selfsigned.generate([{ name: "commonName", value: "Controller+ local companion" }], {
    keyType: "ec", curve: "P-256", algorithm: "sha256",
    notBeforeDate: new Date(Date.now() - 300000), notAfterDate: new Date(Date.now() + 365 * 86400000),
    extensions: [{ name: "subjectAltName", altNames: [{ type: 7, ip: "10.99.0.7" }] }],
  });
  await fs.writeFile(path.join(dir, "local-identity.json"), JSON.stringify({ key: old.private, cert: old.cert }), { mode: 0o600 });
  const first = await localIdentity(dir);
  assert.equal(first.key, old.private, "the same key, so phones that pin the key keep working");
  assert.notEqual(first.cert, old.cert, "a new certificate covers this network");
  const { X509Certificate } = await import("node:crypto");
  const cert = new X509Certificate(first.cert);
  assert.ok(cert.checkIP("10.99.0.7"), "and still the old address");
  assert.ok(cert.checkIP("127.0.0.1"));
  // Nothing changed: the same certificate and the same fingerprints.
  const again = await localIdentity(dir);
  assert.equal(again.cert, first.cert);
  assert.equal(again.fingerprint, first.fingerprint);
  assert.equal(again.keyFingerprint, first.keyFingerprint);
  assert.match(first.keyFingerprint, /^[A-Za-z0-9_-]{43}$/);
});
