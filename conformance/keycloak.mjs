// What the tests need to know about Keycloak. It shows that they also work on a server we didn't write.
import { randomUUID } from "node:crypto";
import { api, CALLBACK, until } from "./api.mjs";

const KEYCLOAK = "http://keycloak:8080";

export const issuer = "https://signin.test:8443/realms/family";
export const auth = `${issuer}/protocol/openid-connect/auth`;
export const token = `${issuer}/protocol/openid-connect/token`;
export const userinfo = `${issuer}/protocol/openid-connect/userinfo`;
export const gateway = "http://signin.test:9000";

export const signInPage = {
  address: `${issuer}/*`,
  form: "kc-form-login",
  name: "username",
  button: "kc-login",
  text: "Sign in to your account|Please re-authenticate",
};
export const errorPages = { "oidcc-ensure-registered-redirect-uri": "Invalid parameter: redirect_uri" };

export const ACCEPTED_WARNINGS = {
  EnsureIdTokenDoesNotContainName: "Keycloak puts the name in the ID token, even when the app didn't ask for it there",
  EnsureIdTokenDoesNotContainEmailForScopeEmail: "the same for the email address",
  EnsureIdTokenDoesNotContainNonRequestedClaims: "the same for everything else",
  EnsureUserInfoDoesNotContainName: "the same for the details an app asks for afterwards",
  VerifyScopesReturnedInUserInfoClaims: "Dana has no address or phone number",
};
export const ACCEPTED_SKIPS = {};
export const reasons = {
  "oidcc-max-age-1": "CheckSecondIdTokenAuthTimeIsLaterIfPresent: ",
  "oidcc-ensure-registered-redirect-uri": "WebRunner: Timed out waiting",
};

const client = (id) => ({ clientId: id, secret: randomUUID(), redirectUris: [CALLBACK] });
const clients = [client("first"), client("second"), client("post")];

async function admin(method, path, body) {
  const { access_token: token } = await api(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    type: "application/x-www-form-urlencoded",
    body: { grant_type: "password", client_id: "admin-cli", username: "operator", password: process.env.LAB_PASSWORD },
  });
  return api(`${KEYCLOAK}/admin/realms${path}`, { method, token, body });
}

export async function prepare() {
  const password = randomUUID();
  await until("Keycloak", () => fetch(`${KEYCLOAK}/realms/master`).then((r) => r.ok));
  await admin("POST", "", { realm: "family", enabled: true, sslRequired: "none", clients });
  for (const name of ["alex", "dana"])
    await admin("POST", "/family/users", {
      username: name,
      enabled: true,
      email: `${name}@example.com`,
      emailVerified: true,
      firstName: name,
      lastName: "Oak",
      credentials: [{ type: "password", value: name === "dana" ? password : randomUUID(), temporary: false }],
    });
  return { clients, password };
}

const changeClient = (change) => async () => {
  const [first] = await admin("GET", "/family/clients?clientId=first");
  await admin("PUT", `/family/clients/${first.id}`, { ...first, ...change });
};

export const allowAnyAddress = changeClient({ redirectUris: ["*"] });
export const allowAnySecret = changeClient({ publicClient: true });
export const repair = changeClient({ ...clients[0], publicClient: false });

export const ownChecks = {};
export const ownFaults = [];
