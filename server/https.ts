import { readFileSync, statSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";

// Certificates are renewed every few weeks. This server picks up a new one without a restart.
export function httpsServer(files: { cert: string; key: string }, handle: RequestListener) {
  const read = () => ({ cert: readFileSync(files.cert), key: readFileSync(files.key) });
  const server = createServer(read(), handle);
  let seen = statSync(files.cert).mtimeMs;
  setInterval(() => {
    try {
      const changed = statSync(files.cert).mtimeMs;
      if (changed === seen) return;
      server.setSecureContext(read());
      seen = changed;
    } catch (error) {
      console.error("Couldn't read the new certificate. Trying again in a minute.", error);
    }
  }, 60_000).unref();
  return server;
}
