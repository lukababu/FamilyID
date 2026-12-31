import assert from "node:assert/strict";

export const SUITE = "https://suite.test:8443";
export const ALIAS = "familyid";
export const CALLBACK = `${SUITE}/test/a/${ALIAS}/callback`;

export async function api(url, { method = "GET", token, body, type = "application/json" } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body && { "content-type": type }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body && (type === "application/json" ? JSON.stringify(body) : new URLSearchParams(body)),
  });
  const text = await res.text();
  assert(res.ok, `${method} ${url}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

export async function until(what, check) {
  for (const end = Date.now() + 180_000; Date.now() < end; ) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} didn't start`);
}
