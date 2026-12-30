import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { connect } from "node:tls";
import { httpsServer } from "./https.ts";
import { files, makeCertificate } from "./testing.ts";

test("a renewed certificate is used within a minute, and a broken one doesn't stop FamilyID", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const complaints = t.mock.method(console, "error", () => {});
  const server = httpsServer(files, (_req, res) => res.end());
  t.after(() => server.close());
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const shown = () =>
    new Promise<string>((resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () => {
        resolve(socket.getPeerX509Certificate()!.fingerprint256);
        socket.destroy();
      }).on("error", reject);
    });
  const onDisk = () => new X509Certificate(readFileSync(files.cert)).fingerprint256;

  const first = onDisk();
  assert.equal(await shown(), first);
  writeFileSync(files.cert, "half written");
  assert.doesNotThrow(() => t.mock.timers.tick(60_000));
  assert.equal(complaints.mock.callCount(), 1);
  assert.equal(await shown(), first);
  makeCertificate();
  t.mock.timers.tick(60_000);
  assert.notEqual(onDisk(), first);
  assert.equal(await shown(), onDisk());
});
