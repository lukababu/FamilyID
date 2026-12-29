// Can someone move to another family's sign-in server and keep their Jellyfin account?
//
// Oak is the family that owns Jellyfin. Elm is a second family on its own server.
// Dana (parent), Alex and Sam belong to Oak. Sam moves out to Elm.
// Elm also has its own, unrelated Alex, who visits.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const OAK = "http://oak.test:8080";
const ELM = "http://elm.test:8080";
const JELLYFIN = "http://jellyfin.test:8096";
const OPERATOR_PASSWORD = process.env.TRIAL_PASSWORD;

// ---------- a very small browser ----------

class Browser {
  cookies = new Map();

  async go(url, options = {}) {
    for (let hop = 0; hop < 20; hop++) {
      const { origin, host } = new URL(url);
      const jar = this.cookies.get(host) ?? new Map();
      this.cookies.set(host, jar);
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const res = await fetch(url, {
        ...options,
        redirect: "manual",
        headers: { ...options.headers, ...(cookie && { cookie }), ...(options.method === "POST" && { origin }) },
      });
      for (const line of res.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
        if (value === "" || /max-age=0/i.test(line)) jar.delete(name);
        else jar.set(name, value);
      }
      const next = res.headers.get("location");
      if (!next) return { url, status: res.status, html: await res.text() };
      url = new URL(next, url).href;
      options = {};
    }
    throw new Error("Too many redirects");
  }

  submit(page, fields) {
    const action = page.html.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/)?.[1];
    assert(action, `No sign-in form at ${page.url}: ${textOf(page)}`);
    return this.go(new URL(unescape(action), page.url).href, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  }
}

const unescape = (s) => s.replaceAll("&amp;", "&");
const textOf = (page) =>
  page.html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// ---------- servers ----------

async function call(url, { token, method = "GET", body, jellyfin } = {}) {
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

async function must(url, options) {
  const res = await call(url, options);
  assert(res.status < 300, `${options?.method ?? "GET"} ${url} -> ${res.status} ${JSON.stringify(res.data)}`);
  return res;
}

async function waitFor(url) {
  for (let i = 0; i < 90; i++) {
    const ok = await fetch(url).then((r) => r.ok, () => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${url} never came up`);
}

class SignInServer {
  constructor(base) {
    this.base = base;
    this.issuer = `${base}/realms/family`;
  }

  async admin(path, options = {}) {
    const res = await fetch(`${this.base}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: "operator", password: OPERATOR_PASSWORD }),
    });
    const { access_token: token } = await res.json();
    return must(`${this.base}/admin/realms${path}`, { ...options, token });
  }

  async create(path, body) {
    const { location } = await this.admin(path, { method: "POST", body });
    return location?.split("/").pop();
  }

  async addClient(clientId, redirectUris) {
    const secret = randomUUID();
    await this.create("/family/clients", {
      clientId, secret, redirectUris,
      standardFlowEnabled: true, directAccessGrantsEnabled: false,
      attributes: { "pkce.code.challenge.method": "S256" },
      protocolMappers: [{
        name: "roles", protocol: "openid-connect", protocolMapper: "oidc-usermodel-realm-role-mapper",
        config: { "claim.name": "roles", "jsonType.label": "String", multivalued: "true", "id.token.claim": "true", "userinfo.token.claim": "true", "access.token.claim": "true" },
      }],
    });
    return secret;
  }

  async addPerson(username, roles) {
    const password = randomUUID();
    const id = await this.create("/family/users", {
      username, enabled: true, emailVerified: true,
      email: `${randomUUID()}@${new URL(this.base).hostname}`, firstName: username, lastName: "Trial",
      credentials: [{ type: "password", value: password, temporary: false }],
    });
    for (const role of roles) await this.changeRole(id, role, "POST");
    return { id, username, password };
  }

  async changeRole(userId, role, method) {
    const { data } = await this.admin(`/family/roles/${role}`);
    await this.admin(`/family/users/${userId}/role-mappings/realm`, { method, body: [data] });
  }

  async edit(userId, change) {
    const { data } = await this.admin(`/family/users/${userId}`);
    await this.admin(`/family/users/${userId}`, { method: "PUT", body: { ...data, ...change } });
  }

  async find(username) {
    const { data } = await this.admin(`/family/users?exact=true&username=${encodeURIComponent(username)}`);
    return data[0];
  }
}

const oak = new SignInServer(OAK);
const elm = new SignInServer(ELM);

const jf = (path, options = {}) => call(`${JELLYFIN}${path}`, { ...options, jellyfin: true });
const jfMust = (path, options = {}) => must(`${JELLYFIN}${path}`, { ...options, jellyfin: true });

class Refused extends Error {}

const elmButton = (page) => {
  const link = page.html.match(/href="([^"]*\/broker\/elm\/login[^"]*)"/)?.[1];
  return link && new URL(unescape(link), page.url).href;
};

// Opens Jellyfin, signs in, and returns the Jellyfin session. `via: "elm"` presses "Elm family" on Oak's page.
async function signIn(person, { provider = "oak", via } = {}) {
  const browser = new Browser();
  let page = await browser.go(`${JELLYFIN}/sso/OID/start/${provider}`);
  if (via) {
    const link = elmButton(page);
    if (!link) throw new Refused("no Elm button");
    page = await browser.go(link);
  }
  page = await browser.submit(page, { username: person.username, password: person.password });
  if (!page.url.startsWith(JELLYFIN)) throw new Refused(textOf(page));
  if (page.status !== 200) throw new Refused(`Jellyfin: ${page.status} ${textOf(page)}`);
  const { data } = await jfMust(`/sso/OID/Auth/${provider}`, {
    method: "POST",
    body: { deviceId: randomUUID(), deviceName: "trial", appName: "trial", appVersion: "1", data: new URL(page.url).searchParams.get("state") },
  });
  return { id: data.User.Id, name: data.User.Name, admin: data.User.Policy.IsAdministrator, token: data.AccessToken };
}

// Returns why a sign-in was refused, so a crash or the wrong error can't pass for a refusal.
const refusal = (person, options) =>
  signIn(person, options).then(() => "signed in", (e) => {
    if (!(e instanceof Refused)) throw e;
    return e.message.match(/Invalid username or password|Account is disabled|no Elm button/)?.[0] ?? e.message;
  });

const filmsSeenBy = async ({ id, token }) => {
  const { data } = await jfMust(`/Items?userId=${id}&recursive=true&includeItemTypes=Movie&enableUserData=true`, { token });
  return data.Items.map((i) => ({ id: i.Id, name: i.Name, played: i.UserData.Played })).sort((a, b) => a.name.localeCompare(b.name));
};
const names = (films) => films.map((f) => f.name.split(" ")[1]).join("+");
const played = (films) => films.filter((f) => f.played).map((f) => f.name.split(" ")[1]).join("+") || "nothing";

// ---------- results ----------

const results = [];
function check(kind, name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ kind, ok });
  console.log(`${ok ? "as expected" : "UNEXPECTED "}  [${kind}] ${name}${ok ? "" : `\n    got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}
const holds = (name, actual, expected = true) => check("must hold", name, actual, expected);
const breaks = (name, actual, expected = true) => check("known danger", name, actual, expected);
const section = (title) => console.log(`\n${title}`);

// ---------- setup ----------

console.log("Waiting for the servers");
await Promise.all([waitFor(`${OAK}/realms/master`), waitFor(`${ELM}/realms/master`), waitFor(`${JELLYFIN}/System/Info/Public`)]);

for (const server of [oak, elm]) {
  await server.create("", { realm: "family", enabled: true, sslRequired: "none" });
  for (const name of ["family", "visitor", "jellyfin-admin"]) await server.create("/family/roles", { name });
}

const people = {
  dana: await oak.addPerson("dana", ["family", "jellyfin-admin"]),
  alex: await oak.addPerson("alex", ["family"]),
  sam: await oak.addPerson("sam", ["family"]),
  samAtElm: await elm.addPerson("sam", ["family"]),
  // The visitor is an administrator at home, which must mean nothing at Oak.
  alexAtElm: await elm.addPerson("alex", ["family", "jellyfin-admin"]),
};

const elmSecret = await elm.addClient("oak", [`${OAK}/realms/family/broker/elm/endpoint`]);
await oak.create("/family/identity-provider/instances", {
  alias: "elm", displayName: "Elm family", providerId: "oidc", enabled: true, trustEmail: false,
  config: {
    clientId: "oak", clientSecret: elmSecret, clientAuthMethod: "client_secret_post",
    issuer: elm.issuer, validateSignature: "true", useJwksUrl: "true", pkceEnabled: "true", pkceMethod: "S256",
    jwksUrl: `${elm.issuer}/protocol/openid-connect/certs`,
    authorizationUrl: `${elm.issuer}/protocol/openid-connect/auth`,
    tokenUrl: `${elm.issuer}/protocol/openid-connect/token`,
    userInfoUrl: `${elm.issuer}/protocol/openid-connect/userinfo`,
    defaultScope: "openid profile email", syncMode: "IMPORT",
  },
});
const mapper = (name, type, config) =>
  oak.create("/family/identity-provider/instances/elm/mappers", { name, identityProviderAlias: "elm", identityProviderMapper: type, config: { syncMode: "INHERIT", ...config } });
await mapper("visitor names say where they come from", "oidc-username-idp-mapper", { template: "${CLAIM.preferred_username}.${ALIAS}", target: "LOCAL" });
await mapper("visitors get the visitor role", "oidc-hardcoded-role-idp-mapper", { role: "visitor" });

const operator = { Name: "operator", Password: OPERATOR_PASSWORD };
await jfMust("/Startup/Configuration", { method: "POST", body: { UICulture: "en-US", MetadataCountryCode: "US", PreferredMetadataLanguage: "en" } });
await jfMust("/Startup/User");
await jfMust("/Startup/User", { method: "POST", body: operator });
await jfMust("/Startup/Complete", { method: "POST" });
const root = (await jfMust("/Users/AuthenticateByName", { method: "POST", body: { Username: operator.Name, Pw: operator.Password } })).data.AccessToken;

for (const name of ["shared", "private"]) {
  await jfMust(`/Library/VirtualFolders?name=${name}&collectionType=movies&paths=/media/${name}&refreshLibrary=false`, { token: root, method: "POST", body: { LibraryOptions: {} } });
}
// One scan after both libraries exist. Overlapping scans sometimes missed a film.
await jfMust("/Library/Refresh", { token: root, method: "POST" });
let films = [];
for (let i = 0; i < 60 && films.length < 2; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  films = (await jfMust("/Items?recursive=true&includeItemTypes=Movie", { token: root })).data.Items;
}
assert.equal(films.length, 2, "Jellyfin should list two films");
const folders = Object.fromEntries((await jfMust("/Library/MediaFolders", { token: root })).data.Items.map((f) => [f.Name, f.Id]));

// Three ways to connect Jellyfin: matching people by username (the plugin's default), by permanent ID,
// and the mistake of letting Jellyfin trust Elm directly.
async function connectJellyfin(provider, server, clientId, extra) {
  const oidSecret = await server.addClient(clientId, [`${JELLYFIN}/sso/OID/redirect/${provider}`]);
  await jfMust(`/sso/OID/Add/${provider}`, {
    token: root, method: "POST",
    body: {
      oidEndpoint: server.issuer, oidClientId: clientId, oidSecret, enabled: true, disableHttps: true,
      enableAuthorization: true, enableAllFolders: false, enabledFolders: [], roles: ["family", "visitor"], adminRoles: ["jellyfin-admin"],
      roleClaim: "roles", enableFolderRoles: true,
      folderRoleMapping: [{ role: "family", folders: [folders.shared, folders.private] }, { role: "visitor", folders: [folders.shared] }],
      ...extra,
    },
  });
}

async function markPlayed(session, name) {
  const film = (await filmsSeenBy(session)).find((f) => f.name.includes(name));
  await jfMust(`/UserPlayedItems/${film.id}?userId=${session.id}`, { token: session.token, method: "POST" });
}

await connectJellyfin("oak", oak, "jellyfin", {});
await connectJellyfin("oak-by-id", oak, "jellyfin-by-id", { defaultUsernameClaim: "sub" });
await connectJellyfin("elm-direct", elm, "jellyfin-direct", {});

// ---------- the trial ----------

section("1. Ordinary sign-in at Oak");
const dana = await signIn(people.dana);
const alex = await signIn(people.alex);
const sam = await signIn(people.sam);
holds("Dana, Alex and Sam get three accounts", new Set([dana.id, alex.id, sam.id]).size, 3);
holds("Dana is a Jellyfin admin, Alex and Sam aren't", [dana.admin, alex.admin, sam.admin], [true, false, false]);
holds("a wrong password is refused", await refusal({ ...people.sam, password: "wrong" }), "Invalid username or password");
await markPlayed(sam, "private");
await markPlayed(alex, "shared");
holds("Sam's history shows the private film as watched", played(await filmsSeenBy(sam)), "private");

section("2. A visitor from Elm with the same name as someone at Oak");
const visitor = await signIn(people.alexAtElm, { via: "elm" });
holds("Elm's Alex gets a separate account", visitor.id !== alex.id);
holds("the account is called alex.elm", visitor.name, "alex.elm");
holds("being an admin at Elm means nothing at Oak", visitor.admin, false);
holds("the visitor sees only the shared film", names(await filmsSeenBy(visitor)), "shared");
holds("the visitor has none of Alex's history", played(await filmsSeenBy(visitor)), "nothing");

section("3. Sam moves out to Elm");
await oak.admin(`/family/users/${people.sam.id}/federated-identity/elm`, {
  method: "POST", body: { identityProvider: "elm", userId: people.samAtElm.id, userName: "sam" },
});
const { data: credentials } = await oak.admin(`/family/users/${people.sam.id}/credentials`);
for (const c of credentials) await oak.admin(`/family/users/${people.sam.id}/credentials/${c.id}`, { method: "DELETE" });
const moved = await signIn(people.samAtElm, { via: "elm" });
holds("Sam signs in at Elm and lands in the same Jellyfin account", moved.id, sam.id);
holds("Sam's history is still there", played(await filmsSeenBy(moved)), "private");
holds("Sam's old Oak password no longer works", await refusal(people.sam), "Invalid username or password");
await oak.changeRole(people.sam.id, "family", "DELETE");
await oak.changeRole(people.sam.id, "visitor", "POST");
const limited = await signIn(people.samAtElm, { via: "elm" });
holds("Oak can cut Sam down to the shared film, same account", [limited.id === sam.id, names(await filmsSeenBy(limited))], [true, "shared"]);
await elm.admin("/family", { method: "PUT", body: { editUsernameAllowed: true } });
await elm.edit(people.samAtElm.id, { username: "dana", email: "new@elm.test" });
people.samAtElm.username = "dana";
const disguised = await signIn(people.samAtElm, { via: "elm" });
holds("renaming to \"dana\" at Elm gives Sam nothing of Dana's", [disguised.id, disguised.admin], [sam.id, false]);

section("4. Control: the same people without FamilyID's rules");
const direct = await signIn(people.alexAtElm, { provider: "elm-direct" });
breaks("if Jellyfin trusts Elm directly, Elm's Alex gets into Oak's Alex's account", direct.id, alex.id);
breaks("and becomes a Jellyfin admin there", direct.admin, true);

section("5. Usernames that change or get reused");
await oak.admin("/family", { method: "PUT", body: { editUsernameAllowed: true } });
await signIn(people.alex);
await oak.edit(people.alex.id, { username: "alexandra" });
const renamed = await signIn({ ...people.alex, username: "alexandra" });
breaks("matching by username: a renamed person loses their account", renamed.id !== alex.id);
const newcomer = await oak.addPerson("alex2", ["family"]);
await oak.edit(newcomer.id, { username: "alex" });
const recycled = await signIn({ ...newcomer, username: "alex" });
breaks("matching by username: the next person called alex gets the old alex's account", recycled.id, alex.id);
breaks("including the history", played(await filmsSeenBy(recycled)), "shared");

const pat = await oak.addPerson("pat", ["family"]);
const byId = { provider: "oak-by-id" };
const patBefore = await signIn(pat, byId);
await markPlayed(patBefore, "private");
await oak.edit(pat.id, { username: "patricia" });
const patAfter = await signIn({ ...pat, username: "patricia" }, byId);
holds("matching by ID: a renamed person keeps their account and history", [patAfter.id === patBefore.id, played(await filmsSeenBy(patAfter))], [true, "private"]);
const nextPat = await oak.addPerson("pat", ["family"]);
holds("matching by ID: the next person called pat gets a new account", (await signIn(nextPat, byId)).id !== patBefore.id);
console.log(`             [note] Jellyfin shows the by-ID account as "${patBefore.name}"`);
const { data: patUser } = await jfMust(`/Users/${patBefore.id}`, { token: root });
await jfMust(`/Users?userId=${patBefore.id}`, { token: root, method: "POST", body: { ...patUser, Name: "Pat" } });
const patNamed = await signIn({ ...pat, username: "patricia" }, byId);
holds("matching by ID: Jellyfin can show a friendly name and the account stays matched", [patNamed.id === patBefore.id, patNamed.name], [true, "Pat"]);

section("6. Disconnecting");
const stillIn = async (session) => (await jf("/Users/Me", { token: session.token })).status === 200;
const openSession = await signIn(people.alexAtElm, { via: "elm" });
const visitorAtOak = await oak.find("alex.elm");
await oak.edit(visitorAtOak.id, { enabled: false });
holds("blocking one visitor stops their next sign-in", await refusal(people.alexAtElm, { via: "elm" }), "Account is disabled");
holds("and leaves Sam alone", (await signIn(people.samAtElm, { via: "elm" })).id, sam.id);
breaks("but the visitor's open Jellyfin session keeps working", await stillIn(openSession));
const { data: account } = await jfMust(`/Users/${openSession.id}`, { token: root });
await jfMust(`/Users/${openSession.id}/Policy`, { token: root, method: "POST", body: { ...account.Policy, IsDisabled: true } });
holds("disabling the account in Jellyfin ends the open session", await stillIn(openSession), false);

const halfway = new Browser();
const savedLink = elmButton(await halfway.go(`${JELLYFIN}/sso/OID/start/oak`));
const { data: link } = await oak.admin("/family/identity-provider/instances/elm");
await oak.admin("/family/identity-provider/instances/elm", { method: "PUT", body: { ...link, enabled: false } });
holds("disconnecting Elm removes its button", await refusal(people.samAtElm, { via: "elm" }), "no Elm button");
const afterCut = await halfway.go(savedLink);
holds("a link saved before the disconnect stays on Oak and fails", [afterCut.url.startsWith(OAK), afterCut.status >= 400], [true, true]);
holds("Dana still signs in as before", (await signIn(people.dana)).id, dana.id);

const odd = results.filter((r) => !r.ok).length;
console.log(`\n${results.length} checks, ${odd} unexpected`);
process.exit(odd ? 1 : 0);
