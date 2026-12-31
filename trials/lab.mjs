// The lab every trial runs in: a small browser, two sign-in servers and a Jellyfin.
//
// Oak is the family that owns Jellyfin. Elm is a second family on its own server.
// Dana (parent), Alex and Sam belong to Oak. Sam also has an account at Elm, their new home.
// Elm also has its own, unrelated Alex, who visits.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Browser, textOf, unescape } from "./browser.mjs";
import { JELLYFIN, Refused, jellyfinSession, jf, jfMust, must, setUpJellyfin, waitFor } from "./jellyfin.mjs";

export { Browser, JELLYFIN, Refused, jf, jfMust, textOf, unescape };
export * from "./results.mjs";

export const OAK = "http://oak.test:8080";
export const ELM = "http://elm.test:8080";
const OPERATOR_PASSWORD = process.env.TRIAL_PASSWORD;

// ---------- servers ----------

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

export const oak = new SignInServer(OAK);
export const elm = new SignInServer(ELM);

export const elmButton = (page) => {
  const link = page.html.match(/href="([^"]*\/broker\/elm\/login[^"]*)"/)?.[1];
  return link && new URL(unescape(link), page.url).href;
};

// Opens Jellyfin, signs in, and returns the Jellyfin session. `via: "elm"` presses "Elm family" on Oak's page.
export async function signIn(person, { provider = "oak", via } = {}) {
  const browser = new Browser();
  let page = await browser.go(`${JELLYFIN}/sso/OID/start/${provider}`);
  if (via) {
    const link = elmButton(page);
    if (!link) throw new Refused("no Elm button");
    page = await browser.go(link);
  }
  page = await browser.submit(page, { username: person.username, password: person.password });
  return jellyfinSession(page, provider);
}

// Returns why a sign-in was refused, so a crash or the wrong error can't pass for a refusal.
export const refusal = (person, options) =>
  signIn(person, options).then(() => "signed in", (e) => {
    if (!(e instanceof Refused)) throw e;
    return e.message.match(/Invalid username or password|Account is disabled|no Elm button/)?.[0] ?? e.message;
  });

export const filmsSeenBy = async ({ id, token }) => {
  const { data } = await jfMust(`/Items?userId=${id}&recursive=true&includeItemTypes=Movie&enableUserData=true`, { token });
  return data.Items.map((i) => ({ id: i.Id, name: i.Name, played: i.UserData.Played })).sort((a, b) => a.name.localeCompare(b.name));
};
export const names = (films) => films.map((f) => f.name.split(" ")[1]).join("+");
export const played = (films) => films.filter((f) => f.played).map((f) => f.name.split(" ")[1]).join("+") || "nothing";

// ---------- setup ----------

console.log("Waiting for the servers");
await Promise.all([waitFor(`${OAK}/realms/master`), waitFor(`${ELM}/realms/master`), waitFor(`${JELLYFIN}/System/Info/Public`)]);

for (const server of [oak, elm]) {
  await server.create("", { realm: "family", enabled: true, sslRequired: "none" });
  for (const name of ["family", "visitor", "jellyfin-admin"]) await server.create("/family/roles", { name });
}

export const people = {
  dana: await oak.addPerson("dana", ["family", "jellyfin-admin"]),
  alex: await oak.addPerson("alex", ["family"]),
  sam: await oak.addPerson("sam", ["family"]),
  samAtElm: await elm.addPerson("sam", ["family"]),
  // The visitor is an administrator at home, which must mean nothing at Oak.
  alexAtElm: await elm.addPerson("alex", ["family", "jellyfin-admin"]),
};

export const elmSecret = await elm.addClient("oak", [`${OAK}/realms/family/broker/elm/endpoint`]);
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
export const mapper = (name, type, config) =>
  oak.create("/family/identity-provider/instances/elm/mappers", { name, identityProviderAlias: "elm", identityProviderMapper: type, config: { syncMode: "INHERIT", ...config } });
await mapper("visitor names say where they come from", "oidc-username-idp-mapper", { template: "${CLAIM.preferred_username}.${ALIAS}", target: "LOCAL" });
await mapper("visitors get the visitor role", "oidc-hardcoded-role-idp-mapper", { role: "visitor" });

export const root = await setUpJellyfin();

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
export async function connectJellyfin(provider, server, clientId, extra) {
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

export async function markPlayed(session, name) {
  const film = (await filmsSeenBy(session)).find((f) => f.name.includes(name));
  await jfMust(`/UserPlayedItems/${film.id}?userId=${session.id}`, { token: session.token, method: "POST" });
}

await connectJellyfin("oak", oak, "jellyfin", {});
await connectJellyfin("oak-by-id", oak, "jellyfin-by-id", { defaultUsernameClaim: "sub" });
await connectJellyfin("elm-direct", elm, "jellyfin-direct", {});
