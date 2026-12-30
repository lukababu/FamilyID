// One test or more for each rule in plans/smallest-familyid.md.
// `node server/break.ts` removes the rules one by one and expects these to fail.
import assert from "node:assert/strict";
import { argon2Sync, createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { errors } from "oidc-provider";
import { Family } from "./family.ts";
import { page, signInPage } from "./pages.ts";
import { fingerprint, passwordFits } from "./passwords.ts";
import { familyServer } from "./server.ts";
import { ADDRESS, Client, codeIn, dir, files, form, inApp, inside, Tab, type TestApp } from "./testing.ts";

const family = new Family(files.data, ADDRESS);
const { handle, provider } = familyServer(family);
const server = createServer({ cert: readFileSync(files.cert), key: readFileSync(files.key) }, handle);
const client = new Client();
const newTab = () => new Tab(client);
const database = new DatabaseSync(files.data);
const setPassword = (id: string, stored: string) => database.prepare("UPDATE person SET password = ? WHERE id = ?").run(stored, id);

const addApp = (name: string, callback: string): TestApp => ({ ...family.addApp(name, callback), callback });
const films = addApp("Films", "https://films.test/back");
const photos = addApp("Photos", "https://photos.test/back");
// Dana may open both apps. Alex may open neither.
const dana = await family.addPerson("Dana");
const alex = await family.addPerson("alex");
const danaRow = () => family.person(dana.id)!;
const give = (app: TestApp, role: string) => family.give(danaRow(), family.app(app.id)!, role);
give(films, "admin");
give(photos, "viewer");
const danaSignsIn = (tab: Tab, app = films) => tab.signIn(app, "dana", dana.password);

before(async () => {
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  client.port = (server.address() as AddressInfo).port;
});
after(() => {
  server.close();
  server.closeAllConnections();
  database.close();
  family.close();
});

// ---------- signing in ----------

test("the app learns who signed in, by permanent ID", async () => {
  const tab = newTab();
  const tokens = await client.trade(tab, codeIn(await danaSignsIn(tab)), films);
  const claims = inside(tokens.id_token);
  assert.equal(claims.sub, dana.id);
  assert.deepEqual(["name", "roles", "amr"].filter((claim) => claim in claims), []);
  assert.deepEqual(JSON.parse((await client.whoIs(tokens.access_token)).body), {
    sub: dana.id, name: "dana", preferred_username: "dana", roles: ["admin"],
  });
});

test("a renamed person keeps their ID, and the next person with the old name gets a new one", async () => {
  const pat = await family.addPerson("pat");
  family.give(family.person(pat.id)!, family.app("films")!, "viewer");
  const idOf = async (name: string, password: string) => {
    const tab = newTab();
    return inside((await client.trade(tab, codeIn(await tab.signIn(films, name, password)), films)).id_token).sub;
  };
  assert.equal(await idOf("pat", pat.password), pat.id);
  // There is no command for this yet.
  database.prepare("UPDATE person SET name = 'patricia' WHERE id = ?").run(pat.id);
  assert.equal(await idOf("patricia", pat.password), pat.id);
  const next = await family.addPerson("pat").catch(() => pat);
  assert.notEqual(next.id, pat.id);
});

test("an app may send its secret in the form, and people here with a form", async () => {
  const tab = newTab();
  const { path } = await tab.open(films);
  const code = codeIn(await tab.go("POST", path, form({ name: "dana", password: dana.password })));
  const answer = await client.ask("POST", "/token", {}, form({
    grant_type: "authorization_code", redirect_uri: films.callback, code, code_verifier: tab.proof, client_id: films.id, client_secret: films.secret,
  }));
  assert.equal(answer.status, 200);
  assert.match((await newTab().go("POST", "/auth", form({ client_id: films.id }))).path, /^\/auth\?client_id=films$/);
});

test("each app hears only its own role", async () => {
  const tab = newTab();
  const tokens = await client.trade(tab, codeIn(await danaSignsIn(tab, photos)), photos);
  assert.deepEqual(JSON.parse((await client.whoIs(tokens.access_token)).body).roles, ["viewer"]);
});

test("capitals and spaces in a typed name don't matter", async () => {
  assert.ok(codeIn(await newTab().signIn(films, "  DANA ", dana.password)));
});

test("someone else at the same computer has to sign out first, and can", async () => {
  const tab = newTab();
  await danaSignsIn(tab);
  const { path } = await tab.open(films, { prompt: "login" });
  assert.equal((await tab.go("POST", path, form({ name: "alex", password: alex.password }))).status, 409);
  const { body } = await tab.go("GET", "/session/end");
  const xsrf = body.match(/name="xsrf" value="([^"]+)"/)?.[1];
  const [, name, value] = body.match(/<button [^>]*name="(\w+)" value="(\w+)"/) ?? [];
  await tab.go("POST", "/session/end/confirm", form({ xsrf, [name!]: value }));
  assert.equal(await tab.isSignedIn(films), false);
  assert.match((await tab.signIn(films, "alex", alex.password)).body, /can&#39;t open Films/);
});

// ---------- who may open what ----------

test("someone without access to an app is refused", async () => {
  const tab = newTab();
  const refused = await tab.signIn(films, "alex", alex.password);
  assert.equal(refused.status, 403);
  assert.match(refused.body, /can&#39;t open Films/);
  const silent = await tab.open(films, { prompt: "none" });
  assert.equal(inApp(silent, "error"), "consent_required");
  assert.equal(codeIn(silent), "");
});

test("taking access away stops a waiting code and an open token at once", async (t) => {
  t.after(() => give(films, "admin"));
  const [one, two] = [newTab(), newTab()];
  const waiting = codeIn(await danaSignsIn(one));
  const tokens = await client.trade(two, codeIn(await danaSignsIn(two)), films);
  assert.equal((await client.whoIs(tokens.access_token)).status, 200);
  family.take(danaRow(), family.app("films")!);
  assert.equal((await client.trade(one, waiting, films)).error, "invalid_grant");
  assert.equal((await client.whoIs(tokens.access_token)).status, 401);
  assert.equal((await two.open(films)).status, 403);
});

// ---------- passwords ----------

test("a wrong password and a name nobody has get the same answer", async () => {
  const [wrong, nobody] = [await newTab().signIn(films, "dana", "wrong"), await newTab().signIn(films, "nobody", "wrong")];
  const same = (answer: typeof wrong) => [answer.status, answer.body.replaceAll(answer.path, "")];
  assert.match(wrong.body, /Wrong name or password/);
  assert.deepEqual(same(wrong), same(nobody));
});

test("a new password ends every session, code and token", async () => {
  const [one, two] = [newTab(), newTab()];
  const waiting = codeIn(await danaSignsIn(one));
  const tokens = await client.trade(two, codeIn(await danaSignsIn(two)), films);
  const old = dana.password;
  dana.password = await family.newPassword(danaRow());
  assert.equal((await client.trade(one, waiting, films)).error, "invalid_grant");
  assert.equal((await client.whoIs(tokens.access_token)).status, 401);
  assert.match((await two.open(films)).path, /^\/sign-in\//);
  assert.match((await newTab().signIn(films, "dana", old)).body, /Wrong name or password/);
});

test("a sign-in with the old password that was held back until after the change is worthless", async () => {
  const tab = newTab();
  const { path } = await tab.open(films);
  const held = await tab.step("POST", path, form({ name: "dana", password: dana.password }));
  assert.equal(held.status, 303);
  dana.password = await family.newPassword(danaRow());
  assert.equal(codeIn(await tab.go("GET", new URL(held.to, ADDRESS).pathname)), "");
  assert.equal(await tab.isSignedIn(photos), false);
});

test("the old password is worthless when its check was still waiting during the change", async (t) => {
  const tab = newTab();
  const { path } = await tab.open(films);
  const before = danaRow().password;
  t.after(() => setPassword(dana.id, before));
  // The change comes right after FamilyID read the old password, which is long before the check is done.
  const read = family.personNamed.bind(family);
  const wasRead = new Promise<void>((done) => {
    t.mock.method(family, "personNamed", (name: string) => {
      done();
      return read(name);
    });
  });
  const late = tab.go("POST", path, form({ name: "dana", password: dana.password }));
  await wasRead;
  setPassword(dana.id, family.person(alex.id)!.password);
  assert.notEqual((await late).status, 200, "the old password was still accepted, so this tested the right moment");
  assert.equal(await tab.isSignedIn(films), false);
});

test("passwords are long, random and stored with their cost, which can go up later", async (t) => {
  assert.match(dana.password, /^([0-9a-z]{5}-){3}[0-9a-z]{5}$/);
  const before = danaRow().password;
  assert.match(before, /^19456\.2\.[\w-]{22}\.[\w-]{43}$/);
  assert.notEqual(before, family.person(alex.id)!.password);
  t.after(() => setPassword(dana.id, before));
  const salt = Buffer.alloc(16, 7);
  const cheap = argon2Sync("argon2id", { message: "old", nonce: salt, parallelism: 1, tagLength: 32, memory: 1024, passes: 1 });
  setPassword(dana.id, `1024.1.${salt.toString("base64url")}.${cheap.toString("base64url")}`);
  assert.ok(codeIn(await newTab().signIn(films, "dana", "old")));
});

// Sends more passwords at once than the queue holds.
async function crowd(names: string[]) {
  const pages = await Promise.all(names.map(async (name) => ({ name, tab: newTab() })));
  const paths = await Promise.all(pages.map(async ({ tab }) => (await tab.open(films)).path));
  return Promise.all(pages.map(async ({ name, tab }, i) => (await tab.step("POST", paths[i]!, form({ name, password: "wrong" }))).status));
}

test("the queue of password checks has an end", async () => {
  const statuses = await crowd(Array(80).fill("dana"));
  assert.ok(statuses.includes(200));
  assert.ok(statuses.includes(503));
});

test("a name nobody has costs as much work as a real one", async () => {
  // With more unknown names than the queue holds, some must be turned away. Without the work, none would be.
  assert.ok((await crowd(Array(80).fill("nobody"))).includes(503));
});

test("people who are signed in don't wait for a queue of password checks", async () => {
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  let checked = 0;
  const checks = Array.from({ length: 40 }, () => passwordFits(undefined, "wrong").then(() => checked++));
  assert.equal((await client.trade(tab, code, films)).status, 200);
  assert.ok(checked < 20, `${checked} of 40 were checked first`);
  await Promise.all(checks);
});

// ---------- codes and app secrets ----------

test("a code works once, even when it is handed in 40 times together", async () => {
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  const answers = await Promise.all(Array.from({ length: 40 }, () => client.trade(tab, code, films)));
  assert.equal(answers.filter(({ status }) => status === 200).length, 1);
  assert.equal(answers.filter(({ error }) => error === "invalid_grant").length, 39);
});

test("a code that is handed in twice ends what the first one gave", async () => {
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  const tokens = await client.trade(tab, code, films);
  assert.equal((await client.trade(tab, code, films)).error, "invalid_grant");
  assert.equal((await client.whoIs(tokens.access_token)).status, 401);
});

test("marking a code as used fails the second time", async () => {
  const tab = newTab();
  const code = await provider.AuthorizationCode.find(codeIn(await danaSignsIn(tab)));
  await code!.consume();
  await assert.rejects(async () => code!.consume(), /invalid_grant/);
});

test("a code belongs to one app and needs its proof", async () => {
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  assert.equal((await client.trade(tab, code, photos)).error, "invalid_grant");
  assert.equal((await client.trade(tab, code, films, { code_verifier: randomUUID() + randomUUID() })).error, "invalid_grant");
  const without = await newTab().open(films, { code_challenge: undefined, code_challenge_method: undefined });
  assert.equal(inApp(without, "error"), "invalid_request");
});

test("nobody is sent anywhere but the app's own address", async () => {
  const answer = await newTab().open(films, { redirect_uri: "https://evil.test/" });
  assert.equal(answer.status, 400);
  assert.equal(answer.to, "");
});

test("an app's secret isn't kept, and its fingerprint doesn't work as one", async () => {
  assert.match(films.secret, /^[\w-]{43}$/);
  assert.match(family.setting("cookies", () => [""])[0]!, /^[\w-]{43}$/);
  const kept = family.app("films")!.secret;
  assert.equal(kept, fingerprint(films.secret));
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  for (const secret of [kept, "wrong"]) assert.equal((await client.trade(tab, code, { ...films, secret })).status, 401);
  assert.equal((await client.trade(tab, code, films)).status, 200);
});

test("a leaked app secret can be replaced", async () => {
  const old = { ...photos };
  photos.secret = family.newSecret(family.app("photos")!);
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab, photos));
  assert.equal((await client.trade(tab, code, old)).status, 401);
  assert.equal((await client.trade(tab, code, photos)).status, 200);
});

test("sessions, sign-in pages, codes and tokens end in time", async (t) => {
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, "now", () => real() + ahead * 1000);
  const tab = newTab();
  const code = codeIn(await danaSignsIn(tab));
  const other = newTab();
  const tokens = await client.trade(other, codeIn(await danaSignsIn(other)), films);
  const { exp, iat } = inside(tokens.id_token);
  assert.equal(exp - iat, 600);
  const waiting = newTab();
  const { path } = await waiting.open(films);
  ahead = 61;
  assert.equal((await client.trade(tab, code, films)).error, "invalid_grant");
  assert.equal((await client.whoIs(tokens.access_token)).status, 200);
  ahead = 601;
  assert.equal((await client.whoIs(tokens.access_token)).status, 401);
  assert.match((await waiting.step("GET", path)).body, /Start again/);
  for (const hours of [10, 20, 23.9]) {
    ahead = hours * 3600;
    assert.equal(await tab.isSignedIn(films), true, `${hours} hours`);
  }
  ahead = 24.1 * 3600;
  assert.equal(await tab.isSignedIn(films), false);
  // Made while the clock was a month ahead, and used after it was corrected.
  ahead = 30 * 86_400;
  const early = newTab();
  await danaSignsIn(early);
  assert.equal(await early.isSignedIn(films), true);
  ahead = 0;
  assert.equal(await early.isSignedIn(films), false);
});

// ---------- browsers, other sites and other apps ----------

test("a sign-in page opened in another browser does nothing", async () => {
  const { path } = await newTab().open(films);
  const other = await newTab().step("POST", path, form({ name: "dana", password: dana.password }));
  assert.equal(other.status, 400);
  assert.match(other.body, /another browser/);
});

test("a sign-in that another app planted in this browser is refused", async () => {
  const thief = newTab();
  const { path } = await thief.open(films);
  const password = form({ name: "dana", password: dana.password });
  // An app on a neighbouring address can set any cookie, except those that start with __Host-.
  const victim = newTab();
  for (const [name, value] of thief.cookies) if (!name.startsWith("__Host-")) victim.cookies.set(name, value);
  assert.equal((await victim.step("POST", path, password)).status, 400);
  // The same on a page the victim opened: their password must not finish the thief's sign-in.
  const own = await victim.open(films);
  for (const name of ["_interaction", "_interaction.sig"]) victim.cookies.set(name, thief.cookies.get(name)!);
  assert.equal((await victim.step("POST", own.path, password)).status, 400);
  assert.equal(await thief.isSignedIn(films), false);
});

test("a finished sign-in that another app planted in this browser is refused", async () => {
  const thief = newTab();
  const { path } = await thief.open(films);
  // The thief signs in, but keeps the last step for someone else.
  const last = await thief.step("POST", path, form({ name: "dana", password: dana.password }));
  assert.equal(last.status, 303);
  for (const step of [new URL(last.to, ADDRESS).pathname, "/AUTH/anything/"]) {
    const victim = newTab();
    for (const [name, value] of thief.cookies) if (!name.startsWith("__Host-")) victim.cookies.set(name, value);
    assert.equal((await victim.step("GET", step)).status, 400);
    assert.equal(await victim.isSignedIn(films), false);
  }
});

test("closing the browser ends the session, and an altered cookie is worthless", async () => {
  const tab = newTab();
  await danaSignsIn(tab);
  const lines = tab.received.filter((line) => line.startsWith("__Host-session"));
  assert.equal(lines.length, 2);
  for (const line of lines) assert.doesNotMatch(line, /expires|max-age/i);
  assert.equal(await tab.isSignedIn(films), true);
  tab.cookies.set("__Host-session.sig", "x".repeat(27));
  assert.equal(await tab.isSignedIn(films), false);
});

test("the session and start cookies can't be planted", async () => {
  const tab = newTab();
  await danaSignsIn(tab);
  const ours = tab.received.filter((line) => line.startsWith("__Host-"));
  assert.ok(ours.some((line) => line.startsWith("__Host-session=")));
  assert.ok(ours.some((line) => line.startsWith("__Host-start-")));
  for (const line of ours) {
    // Browsers only honour the prefix with exactly these.
    assert.match(line, /; path=\/(;|$)/i);
    assert.doesNotMatch(line, /; domain=/i);
  }
});

test("cookies are for https only, hidden from scripts, and not sent with other sites' forms", async () => {
  const tab = newTab();
  await danaSignsIn(tab);
  assert.ok(tab.received.length > 3);
  for (const line of tab.received) for (const rule of [/; secure/i, /; httponly/i, /; samesite=lax/i]) assert.match(line, rule);
});

test("pages can't be framed or run scripts, and show what they're given as text", async () => {
  const { headers } = await newTab().open(films);
  assert.equal(
    headers["content-security-policy"],
    "default-src 'none'; script-src 'none'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'",
  );
  assert.match(`${headers["strict-transport-security"]}`, /max-age=\d{8}/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["cache-control"], "no-store");
  const written = signInPage(`"><script>`, "<script>", "<script>") + page("<script>", "");
  assert.doesNotMatch(written, /<script/);
  assert.equal(written.match(/&#60;script&#62;/g)?.length, 6);
  const logoutSource = () => { throw new errors.InvalidRequest("<script>"); };
  const failing = familyServer(family, { features: { devInteractions: { enabled: false }, rpInitiatedLogout: { logoutSource } } });
  const tab = newTab();
  await danaSignsIn(tab);
  server.removeAllListeners("request").on("request", failing.handle);
  const { body } = await tab.go("GET", "/session/end").finally(() => server.removeAllListeners("request").on("request", handle));
  assert.match(body, /invalid_request: &#60;script&#62;/);
});

test("the library's own pages may run their one script, and no other", async () => {
  const { body, headers } = await client.ask("GET", "/session/end");
  const script = body.match(/<script>(.*?)<\/script>/s)?.[1] ?? "";
  assert.ok(script);
  const allowed = `${headers["content-security-policy"]}`.match(/script-src ([^;]*)/)?.[1];
  assert.equal(allowed, `'none' 'sha256-${createHash("sha256").update(script).digest("base64")}'`);
});

test("FamilyID offers nothing more than it needs", async () => {
  const offers = JSON.parse((await client.ask("GET", "/.well-known/openid-configuration")).body);
  assert.deepEqual(offers, {
    issuer: ADDRESS,
    authorization_endpoint: `${ADDRESS}/auth`,
    token_endpoint: `${ADDRESS}/token`,
    userinfo_endpoint: `${ADDRESS}/me`,
    jwks_uri: `${ADDRESS}/jwks`,
    end_session_endpoint: `${ADDRESS}/session/end`,
    response_types_supported: ["code"],
    response_modes_supported: ["form_post", "fragment", "query"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    id_token_signing_alg_values_supported: ["RS256"],
    scopes_supported: ["openid", "profile", "roles"],
    claims_supported: ["sub", "name", "preferred_username", "roles", "sid", "auth_time", "iss"],
    claim_types_supported: ["normal"],
    subject_types_supported: ["public"],
    authorization_response_iss_parameter_supported: true,
    claims_parameter_supported: false,
    request_uri_parameter_supported: false,
  });
  for (const path of ["/request", "/reg", "/device", "/interaction/x", "/token/introspection", "/token/revocation"])
    assert.equal((await client.ask("POST", path, {}, "")).status, 404, path);
  // Apps may ask for a token for another server. They only get one for FamilyID.
  assert.match((await newTab().open(films, { resource: "https://other.test" })).body, /Sign in to Films/);
});

// ---------- addresses ----------

test("only https, for FamilyID and for every app", () => {
  assert.throws(() => new Family(files.data, "http://id.test"), /https address/);
  assert.throws(() => new Family(files.data, "https://id.test/family"), /https address/);
  assert.throws(() => family.addApp("Plain", "http://plain.test/back"), /must start with https/);
  assert.throws(() => family.addApp("Hash", "https://hash.test/back#x"), /#/);
  assert.throws(() => database.exec("INSERT INTO app VALUES ('x', 'x', 'x', 'http://plain.test/back')"), /CHECK/);
});

test("no app may share FamilyID's name, also after its address changed", () => {
  assert.throws(() => family.addApp("Nas", "https://id.test:9443/back"), /nothing else uses/);
  assert.throws(() => new Family(files.data, "https://films.test:8443"), /nothing else uses/);
});

test("a forged address changes nothing", async () => {
  const settings = "/.well-known/openid-configuration";
  assert.equal(JSON.parse((await client.ask("GET", settings)).body).token_endpoint, `${ADDRESS}/token`);
  const forged: [string, Record<string, string>][] = [
    [settings, { host: "evil.test" }],
    [settings, { "x-forwarded-host": "evil.test", "x-forwarded-proto": "http", forwarded: "host=evil.test" }],
    [`https://evil.test${settings}`, {}],
    [`//evil.test${settings}`, {}],
  ];
  for (const [path, headers] of forged) {
    const answer = await client.ask("GET", path, headers);
    assert.doesNotMatch(answer.body + answer.to, /evil|http:/, `${path} ${JSON.stringify(headers)}`);
  }
});

test("one visit can't store much", async () => {
  const refused = await client.ask("GET", `/auth?${"x".repeat(5000)}`);
  assert.equal(refused.status, 414);
  assert.ok(refused.headers["strict-transport-security"]);
  assert.equal((await client.ask("POST", "/auth", {}, "x".repeat(12_000))).status, 413);
});

test("many visits can't fill the disk or sign anyone out", async (t) => {
  t.after(() => database.exec("DELETE FROM record WHERE expires = 9999999999"));
  const tab = newTab();
  await danaSignsIn(tab);
  const count = (who: string) => database.prepare(`SELECT count(*) AS n FROM record WHERE ${who}`).get()!.n;
  const fill = (person: string) =>
    database.exec(`INSERT INTO record (kind, id, payload, expires, person)
      WITH RECURSIVE i (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < 6000)
      SELECT 'Grant', ${person} || n, '{}', 9999999999, nullif(${person}, '') FROM i`);
  fill("''");
  const visitor = newTab();
  const { path } = await visitor.open(films);
  assert.equal(count("person IS NULL"), 5000);
  assert.match((await visitor.step("GET", path)).body, /Sign in to Films/, "the newest visitor can go on");
  assert.equal(await tab.isSignedIn(films), true);
  fill("'alex'");
  family.saveRecord("Grant", "one more", { accountId: "alex" }, 60);
  assert.equal(count("person = 'alex'"), 5000);
  assert.equal(await tab.isSignedIn(films), true);
});

test("what a visitor without a session leaves behind is gone in ten minutes", async () => {
  const before = Date.now() / 1000;
  await newTab().step("GET", "/session/end");
  const { expires } = database.prepare("SELECT expires FROM record WHERE kind = 'Session' ORDER BY rowid DESC").get()!;
  assert.ok(Math.abs(Number(expires) - before - 600) < 60);
});

// ---------- what is stored ----------

test("expired records are deleted every minute, and a failing database doesn't stop FamilyID", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const complaints = t.mock.method(console, "error", () => {});
  const other = new Family(join(dir, "other.db"), ADDRESS);
  familyServer(other);
  other.saveRecord("Grant", "old", {}, -1);
  other.saveRecord("Grant", "new", {}, 60);
  t.mock.timers.tick(60_000);
  assert.deepEqual([other.record("Grant", "old"), other.record("Grant", "new")?.payload], [undefined, "{}"]);
  other.close();
  assert.doesNotThrow(() => t.mock.timers.tick(60_000));
  assert.equal(complaints.mock.callCount(), 1);
});

test("only the server's own user can read the data", () => {
  for (const end of ["", "-wal", "-shm"]) assert.equal(statSync(files.data + end).mode & 0o077, 0, end);
  const copy = join(dir, "copy.db");
  writeFileSync(copy, "", { mode: 0o644 });
  new Family(copy, ADDRESS).close();
  assert.equal(statSync(copy).mode & 0o077, 0, "a copy that was put back");
});

test("names that look the same are the same, and empty or odd ones are refused", async () => {
  await family.addPerson("jos\u00e9");
  await assert.rejects(family.addPerson("Jose\u0301"), /already someone/);
  await assert.rejects(family.addPerson("  "), /needs a name/);
  assert.throws(() => family.addApp("Caf\u00e9", "https://cafe.test/"), /letters a to z/);
  assert.throws(() => family.addApp("FILMS", "https://films2.test/"), /already an app/);
  assert.throws(() => give(films, "two words"), /role/);
});
