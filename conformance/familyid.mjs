// What the tests need to know about FamilyID.
import assert from "node:assert/strict";
import { Browser, textOf } from "../trials/browser.mjs";
import { CALLBACK, until } from "./api.mjs";

const STAND = "familyid";
const REAL = "familyid-real";

export const issuer = "https://id.test:8443";
export const auth = `${issuer}/auth`;
export const token = `${issuer}/token`;
export const userinfo = `${issuer}/me`;
export const gateway = "http://id.test:9000";

export const signInPage = {
  address: `${issuer}/sign-in/*`,
  form: "sign-in",
  name: "name",
  button: "go",
  text: "Sign in to first",
};
export const errorPages = {
  "oidcc-ensure-registered-redirect-uri": "redirect_uri did not match",
  "oidcc-ensure-request-object-with-redirect-uri": "redirect_uri did not match",
};

export const ACCEPTED_WARNINGS = {
  VerifyScopesReturnedInUserInfoClaims: "of a person's profile, FamilyID only knows the name",
  ValidateIdTokenACRClaimAgainstAcrValuesRequest: "FamilyID has one way to sign in, so it doesn't say which was used",
  EnsureUserInfoContainsName: "apps get the name by asking for the profile, not for the name alone",
};

// How the suite notices these two faults.
export const reasons = {
  "oidcc-max-age-1": "CheckIdTokenAuthTimeClaimPresentDueToMaxAge: ",
  "oidcc-ensure-registered-redirect-uri": "WebRunner: Unexpected URL",
};

// The suite skips these. Each must be skipped for the reason given here, in the suite's own words.
const NOT_OFFERED = "scopes_supported from the discovery endpoint indicates the server doesn't support the scopes required";
export const ACCEPTED_SKIPS = {
  // FamilyID keeps no email addresses, postal addresses or phone numbers.
  "oidcc-scope-email": NOT_OFFERED,
  "oidcc-scope-address": NOT_OFFERED,
  "oidcc-scope-phone": NOT_OFFERED,
  "oidcc-scope-all": NOT_OFFERED,
  "oidcc-alternate-happy-flow": NOT_OFFERED,
  // An app asks with an ordinary address, never with a signed or packed request.
  "oidcc-unsigned-request-object-supported-correctly-or-rejected-as-unsupported": "'request_not_supported' error",
  // Apps get no long-lived keys, so that taking access away works at once.
  "oidcc-refresh-token": "No refresh token was issued",
};

async function control(path, body = {}) {
  const res = await fetch(`http://${STAND}:9000/${path}`, {
    method: "POST",
    headers: { authorization: process.env.LAB_PASSWORD },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  assert(res.ok, `${path}: ${res.status} ${text}`);
  return JSON.parse(text);
}

export async function prepare() {
  await until("FamilyID", () => control("repair").then(() => true));
  await control("person", { name: "alex" });
  const { password } = await control("person", { name: "dana" });
  const clients = [];
  for (const name of ["first", "second", "post"]) {
    const { id, secret } = await control("app", { name, callback: CALLBACK, person: "dana" });
    clients.push({ clientId: id, secret });
  }
  return { clients, password };
}

export const allowAnyAddress = () => control("break", { name: "any address" });
export const allowAnySecret = () => control("break", { name: "any secret" });
export const repair = async () => {
  realServer = REAL;
  await control("repair");
};

// ---------- the real start script ----------

// It runs next to the stand with the same settings and the same database. None of the stand's shortcuts may work there.
let realServer = REAL;
const askRealServer = (proof) =>
  new Browser().go(
    `https://${realServer}:8443/auth?${new URLSearchParams({
      client_id: "first", redirect_uri: CALLBACK, response_type: "code", scope: "openid", ...proof,
    })}`,
    { stopAt: CALLBACK },
  );

export const ownChecks = {
  "the real server asks for a password when the app sends its proof": async () => {
    const page = await askRealServer({ code_challenge: "x".repeat(43), code_challenge_method: "S256" });
    return page.html.includes('id="sign-in"');
  },
  "the real server refuses an app without its proof": async () => {
    const page = await askRealServer({});
    const answer = page.url.startsWith(CALLBACK) ? new URL(page.url).searchParams.get("error_description") : textOf(page);
    return /requires PKCE/.test(answer);
  },
  "the real server has no control port": () =>
    fetch(`http://${realServer}:9000/repair`).then(() => false, (error) => error.cause?.code === "ECONNREFUSED"),
};

// These checks must fail when they look at the stand instead.
const pretend = () => (realServer = STAND);
export const ownFaults = [
  ["the real server doesn't ask for the proof", pretend, "the real server refuses an app without its proof"],
  ["the real server can be controlled", pretend, "the real server has no control port"],
];
