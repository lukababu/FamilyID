// The lab's Jellyfin, as every trial uses it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { textOf } from "./browser.mjs";

export const JELLYFIN = process.env.JELLYFIN ?? "http://jellyfin.test:8096";

export async function call(url, { token, method = "GET", body, jellyfin } = {}) {
  const auth = `MediaBrowser Client="trial", Device="trial", DeviceId="trial", Version="1"${token ? `, Token="${token}"` : ""}`;
  const res = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(jellyfin ? { authorization: auth } : token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, location: res.headers.get("location"), data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
}

export async function must(url, options) {
  const res = await call(url, options);
  assert(res.status < 300, `${options?.method ?? "GET"} ${url} -> ${res.status} ${JSON.stringify(res.data)}`);
  return res;
}

export async function waitFor(url, timesInARow = 1) {
  for (let i = 0, up = 0; i < 90; i++) {
    up = (await fetch(url).then((r) => r.ok, () => false)) ? up + 1 : 0;
    if (up >= timesInARow) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${url} never came up`);
}

export const jf = (path, options = {}) => call(`${JELLYFIN}${path}`, { ...options, jellyfin: true });
export const jfMust = (path, options = {}) => must(`${JELLYFIN}${path}`, { ...options, jellyfin: true });

export class Refused extends Error {}

// Goes through Jellyfin's first start and returns its administrator's token.
export async function setUpJellyfin() {
  const operator = { Name: "operator", Password: process.env.TRIAL_PASSWORD };
  await jfMust("/Startup/Configuration", { method: "POST", body: { UICulture: "en-US", MetadataCountryCode: "US", PreferredMetadataLanguage: "en" } });
  await jfMust("/Startup/User");
  await jfMust("/Startup/User", { method: "POST", body: operator });
  await jfMust("/Startup/Complete", { method: "POST" });
  return (await jfMust("/Users/AuthenticateByName", { method: "POST", body: { Username: operator.Name, Pw: operator.Password } })).data.AccessToken;
}

// The last step of signing in to Jellyfin. `page` is where the sign-in server sent the browser.
export async function jellyfinSession(page, provider) {
  if (!page.url.startsWith(JELLYFIN)) throw new Refused(textOf(page));
  if (page.status !== 200) throw new Refused(`Jellyfin: ${page.status} ${textOf(page)}`);
  const { data } = await jfMust(`/sso/OID/Auth/${provider}`, {
    method: "POST",
    body: { deviceId: randomUUID(), deviceName: "trial", appName: "trial", appVersion: "1", data: new URL(page.url).searchParams.get("state") },
  });
  return { id: data.User.Id, name: data.User.Name, admin: data.User.Policy.IsAdministrator, token: data.AccessToken };
}
