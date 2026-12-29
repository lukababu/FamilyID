// Runs the OpenID Foundation's certification tests against a sign-in server, plus our own checks for what
// they miss. Then breaks one sign-in rule at a time: every fault must be noticed, for the right reason.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Browser } from "../trials/browser.mjs";

const SUITE = "https://suite.test:8443";
const KEYCLOAK = "http://keycloak:8080";
const SIGNIN = "https://signin.test:8443";
const ALIAS = "familyid";
const REALM = `${SIGNIN}/realms/family`;
const CALLBACK = `${SUITE}/test/a/${ALIAS}/callback`;

async function api(url, { method = "GET", token, body, type = "application/json" } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body && { "content-type": type }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body && (type === "application/json" ? JSON.stringify(body) : new URLSearchParams(body)),
  });
  const text = await res.text();
  assert(res.ok, `${method} ${url}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

async function until(what, check) {
  for (let i = 0; i < 180; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} didn't start`);
}

// ---------- the sign-in server under test ----------

const password = randomUUID();
const client = (id) => ({
  clientId: id,
  secret: randomUUID(),
  redirectUris: [CALLBACK],
});
const clients = [client("first"), client("second"), client("post")];

async function admin(method, path, body) {
  const { access_token: token } = await api(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    type: "application/x-www-form-urlencoded",
    body: { grant_type: "password", client_id: "admin-cli", username: "operator", password: process.env.LAB_PASSWORD },
  });
  return api(`${KEYCLOAK}/admin/realms${path}`, { method, token, body });
}

async function prepareKeycloak() {
  await until("Keycloak", () => fetch(`${KEYCLOAK}/realms/master`).then((r) => r.ok));
  await admin("POST", "", { realm: "family", enabled: true, sslRequired: "none", clients });
  await admin("POST", "/family/users", {
    username: "dana",
    enabled: true,
    email: "dana@example.com",
    emailVerified: true,
    firstName: "Dana",
    lastName: "Oak",
    credentials: [{ type: "password", value: password, temporary: false }],
  });
}

// ---------- what the suite's scripted browser does on Keycloak's pages ----------

const AUTH = `${REALM}/protocol/openid-connect/auth*`;
const signIn = (...first) => ({
  task: "Sign in",
  optional: true,
  match: `${REALM}/*`,
  commands: [
    ...first,
    ["text", "id", "username", "dana", "optional"],
    ["text", "id", "password", password],
    ["click", "id", "kc-login"],
  ],
});
const done = {
  task: "Back at the suite",
  match: `${CALLBACK}*`,
  commands: [["wait", "id", "submission_complete", 10]],
};
const browser = (...tasks) => ({ browser: [{ match: AUTH, tasks }] });
const signInAgain = browser(
  signIn(["wait", "xpath", "//*", 10, "Sign in to your account|Please re-authenticate", "update-image-placeholder-optional"]),
  done,
);
const refused = (text) =>
  browser({ task: "Error page", match: AUTH, commands: [["wait", "xpath", "//*", 10, text, "update-image-placeholder"]] });

const config = {
  alias: ALIAS,
  description: "FamilyID test stand",
  server: { discoveryUrl: `${REALM}/.well-known/openid-configuration` },
  client: { client_id: clients[0].clientId, client_secret: clients[0].secret },
  client2: { client_id: clients[1].clientId, client_secret: clients[1].secret },
  client_secret_post: { client_id: clients[2].clientId, client_secret: clients[2].secret },
  ...browser(signIn(), done),
  override: {
    "oidcc-prompt-login": signInAgain,
    "oidcc-max-age-1": signInAgain,
    "oidcc-ensure-registered-redirect-uri": refused("Invalid parameter: redirect_uri"),
  },
};

// ---------- running the suite ----------

// The suite only warns about these. Any other warning counts as a failure, because the suite also only warns
// about real holes, such as a one-time code that works twice.
const ACCEPTED_WARNINGS = new Set([
  // Keycloak puts the name and email in the ID token, even when the app didn't ask for them there.
  "EnsureIdTokenDoesNotContainName",
  "EnsureIdTokenDoesNotContainEmailForScopeEmail",
  "EnsureIdTokenDoesNotContainNonRequestedClaims",
  "EnsureUserInfoDoesNotContainName",
  // Dana has no address or phone number.
  "VerifyScopesReturnedInUserInfoClaims",
]);

async function waitFor(id, states, seconds) {
  const query = new URLSearchParams({ states: [...states, "INTERRUPTED"].join(","), timeoutMs: "5000" });
  for (const end = Date.now() + seconds * 1000; Date.now() < end; )
    if (!(await api(`${SUITE}/api/runner/${id}/wait-state?${query}`)).timeout) return;
}

async function runModule(plan, { testModule, variant }, seconds) {
  const query = new URLSearchParams({ test: testModule, plan, ...(variant && { variant: JSON.stringify(variant) }) });
  const { id } = await api(`${SUITE}/api/runner?${query}`, { method: "POST" });
  await waitFor(id, ["CONFIGURED", "WAITING", "FINISHED"], 60);
  if ((await api(`${SUITE}/api/info/${id}`)).status === "CONFIGURED") await api(`${SUITE}/api/runner/${id}`, { method: "POST" });
  await waitFor(id, ["FINISHED"], seconds);
  const { status, result } = await api(`${SUITE}/api/info/${id}`);
  const problems = (await api(`${SUITE}/api/log/${id}`))
    .filter((e) => e.result === "FAILURE" || (e.result === "WARNING" && !ACCEPTED_WARNINGS.has(e.src)))
    .map((e) => `${e.src}: ${e.msg}`);
  // "REVIEW" means the suite kept a picture of a page for a person. Our script has already checked its text.
  if (status !== "FINISHED" || !["PASSED", "WARNING", "REVIEW"].includes(result)) problems.push(`ended as ${status} ${result}`);
  return problems;
}

async function plan(planName, variant) {
  const query = new URLSearchParams({ planName, ...(variant && { variant: JSON.stringify(variant) }) });
  return api(`${SUITE}/api/plan?${query}`, { method: "POST", body: config });
}

// ---------- our own checks ----------

const token = (params, { clientId, secret } = clients[0]) =>
  fetch(`${REALM}/protocol/openid-connect/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "authorization_code", redirect_uri: CALLBACK, ...params }),
  });

async function signInWithPkce() {
  const verifier = randomUUID() + randomUUID();
  const browser = new Browser();
  const page = await browser.go(
    `${REALM}/protocol/openid-connect/auth?${new URLSearchParams({
      client_id: clients[0].clientId,
      redirect_uri: CALLBACK,
      response_type: "code",
      scope: "openid",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    })}`,
  );
  const back = await browser.submit(page, { username: "dana", password }, { stopAt: CALLBACK });
  const code = new URL(back.url).searchParams.get("code");
  assert(code, `Dana couldn't sign in: ${back.url}`);
  return { code, verifier };
}

// Each returns true when the sign-in server behaves.
const ownChecks = {
  "the right app with the right proof gets in": async () => {
    const { code, verifier } = await signInWithPkce();
    return (await token({ code, code_verifier: verifier })).ok;
  },
  "a stolen code without the app's proof is refused": async () => {
    const { code } = await signInWithPkce();
    return !(await token({ code })).ok;
  },
  "a stolen code with the wrong proof is refused": async () => {
    const { code } = await signInWithPkce();
    return !(await token({ code, code_verifier: randomUUID() + randomUUID() })).ok;
  },
  "an app with the wrong secret is refused": async () => {
    const { code, verifier } = await signInWithPkce();
    return !(await token({ code, code_verifier: verifier }, { ...clients[0], secret: "wrong" })).ok;
  },
  "both answers about who signed in name the same person": async () => {
    const { code, verifier } = await signInWithPkce();
    const answer = await (await token({ code, code_verifier: verifier })).json();
    const { sub } = await api(`${REALM}/protocol/openid-connect/userinfo`, { token: answer.access_token });
    return sub === JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url")).sub;
  },
};

// ---------- faults ----------

const gatewayFault = (name) => () => fetch(`http://gateway:9000/${name}`).then((r) => assert(r.ok, `No fault called ${name}`));
const clientFault = (change) => async () => {
  const [first] = await admin("GET", "/family/clients?clientId=first");
  await admin("PUT", `/family/clients/${first.id}`, { ...first, ...change });
};

// What breaks, how, and which test must notice with which reason.
const FAULTS = [
  ["the signature is wrong", gatewayFault("signature"), "oidcc-server", "ValidateIdTokenSignature: "],
  ["the answer belongs to another sign-in", gatewayFault("nonce"), "oidcc-server", "ValidateIdTokenNonce: "],
  ["the answer is meant for another app", gatewayFault("audience"), "oidcc-server", "ValidateIdToken: 'aud'"],
  ["the answer names another server", gatewayFault("issuer"), "oidcc-server", "ValidateIdToken: Issuer"],
  ["the answer has expired", gatewayFault("expired"), "oidcc-server", "ValidateIdToken: Token expired"],
  ["a one-time code works twice", gatewayFault("code-reuse"), "oidcc-codereuse", "ServerAllowedReusingAuthorizationCode: "],
  ["a fresh sign-in is skipped", gatewayFault("fresh-sign-in"), "oidcc-max-age-1", "CheckSecondIdTokenAuthTimeIsLaterIfPresent: "],
  ["people can be sent back to any address", clientFault({ redirectUris: ["*"] }), "oidcc-ensure-registered-redirect-uri", "WebRunner: Timed out waiting"],
  ["the app's proof is ignored", gatewayFault("pkce"), "a stolen code without the app's proof is refused"],
  ["the app's proof is ignored", gatewayFault("pkce"), "a stolen code with the wrong proof is refused"],
  ["any app secret works", clientFault({ publicClient: true }), "an app with the wrong secret is refused"],
  ["another person's details come back", gatewayFault("userinfo-person"), "both answers about who signed in name the same person"],
];
// Confirms the repair too, so a fault can't be "noticed" because of the one before it.
const repair = async () => {
  await gatewayFault("pkce")();
  await clientFault({ ...clients[0], publicClient: false })();
  assert(await ownChecks["the right app with the right proof gets in"](), "The sign-in server is still broken after a repair");
};

// ---------- the run ----------

let checks = 0;
let unexpected = 0;
function check(name, ok, problems = []) {
  checks++;
  if (!ok) unexpected++;
  console.log(`${ok ? "as expected" : "UNEXPECTED "}  ${name}`);
  if (!ok) for (const p of problems) console.log(`               ${p}`);
}

await Promise.all([
  prepareKeycloak(),
  until("The suite", () => fetch(`${SUITE}/api/runner/available`).then((r) => r.ok)),
]);
await until("The gateway", () => fetch(REALM).then((r) => r.ok));

const configPlan = await plan("oidcc-config-certification-test-plan");
const basicPlan = await plan("oidcc-basic-certification-test-plan", {
  server_metadata: "discovery",
  client_registration: "static_client",
});

console.log("\nThe sign-in server as it is: every test must pass");
for (const p of [configPlan, basicPlan])
  for (const module of p.modules) {
    const problems = await runModule(p.id, module, 90);
    check(module.testModule, problems.length === 0, problems);
  }
for (const [name, behaves] of Object.entries(ownChecks)) check(name, await behaves());

console.log("\nBroken on purpose: the named test must fail");
for (const [what, breakIt, test, reason] of FAULTS) {
  await breakIt();
  const module = basicPlan.modules.find((m) => m.testModule === test);
  if (module) {
    const problems = await runModule(basicPlan.id, module, 20);
    check(`${what} (${test})`, problems.some((p) => p.startsWith(reason)), ["not noticed", ...problems]);
  } else check(`${what} (${test})`, !(await ownChecks[test]()), ["not noticed"]);
  await repair();
}

console.log(`\n${checks} checks, ${unexpected} unexpected`);
process.exit(unexpected ? 1 : 0);
