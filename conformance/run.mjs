// Runs the OpenID Foundation's certification tests against a sign-in server, plus our own checks for what
// they miss. Then breaks one sign-in rule at a time: every fault must be noticed, for the right reason.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Browser } from "../trials/browser.mjs";
import { ALIAS, api, CALLBACK, SUITE, until } from "./api.mjs";

// keycloak.mjs or familyid.mjs
const server = await import(`./${process.env.SERVER}.mjs`);

const suiteIsUp = until("The suite", () => fetch(`${SUITE}/api/runner/available`).then((r) => r.ok));
const { clients, password } = await server.prepare();
await suiteIsUp;
await until("The gateway", () => fetch(`${server.issuer}/.well-known/openid-configuration`).then((r) => r.ok));

// ---------- what the suite's scripted browser does on the server's pages ----------

const AUTH = `${server.auth}*`;
const signIn = (...first) => ({
  task: "Sign in",
  optional: true,
  match: server.signInPage.address,
  commands: [
    ...first,
    ["text", "id", server.signInPage.name, "dana", "optional"],
    ["text", "id", "password", password],
    ["click", "id", server.signInPage.button],
  ],
});
const done = {
  task: "Back at the suite",
  match: `${CALLBACK}*`,
  commands: [["wait", "id", "submission_complete", 10]],
};
const browser = (...tasks) => ({ browser: [{ match: AUTH, tasks }] });
const signInAgain = browser(
  signIn(["wait", "xpath", "//*", 10, server.signInPage.text, "update-image-placeholder-optional"]),
  done,
);
const refused = (text) =>
  browser({ task: "Error page", match: AUTH, commands: [["wait", "xpath", "//*", 10, text, "update-image-placeholder"]] });

const config = {
  alias: ALIAS,
  description: "FamilyID test stand",
  server: { discoveryUrl: `${server.issuer}/.well-known/openid-configuration` },
  client: { client_id: clients[0].clientId, client_secret: clients[0].secret },
  client2: { client_id: clients[1].clientId, client_secret: clients[1].secret },
  client_secret_post: { client_id: clients[2].clientId, client_secret: clients[2].secret },
  ...browser(signIn(), done),
  override: {
    "oidcc-prompt-login": signInAgain,
    "oidcc-max-age-1": signInAgain,
    ...Object.fromEntries(Object.entries(server.errorPages).map(([test, text]) => [test, refused(text)])),
  },
};

// ---------- running the suite ----------

async function waitFor(id, states, seconds) {
  const query = new URLSearchParams({ states: [...states, "INTERRUPTED"].join(","), timeoutMs: "5000" });
  for (const end = Date.now() + seconds * 1000; Date.now() < end; )
    if (!(await api(`${SUITE}/api/runner/${id}/wait-state?${query}`)).timeout) return;
}

const cameUp = new Set();

async function runModule(plan, { testModule, variant }, seconds) {
  const query = new URLSearchParams({ test: testModule, plan, ...(variant && { variant: JSON.stringify(variant) }) });
  const { id } = await api(`${SUITE}/api/runner?${query}`, { method: "POST" });
  await waitFor(id, ["CONFIGURED", "WAITING", "FINISHED"], 60);
  if ((await api(`${SUITE}/api/info/${id}`)).status === "CONFIGURED") await api(`${SUITE}/api/runner/${id}`, { method: "POST" });
  await waitFor(id, ["FINISHED"], seconds);
  const { status, result } = await api(`${SUITE}/api/info/${id}`);
  const log = await api(`${SUITE}/api/log/${id}`);
  const accept = (list, name) => Object.hasOwn(list, name) && cameUp.add(name);
  // Any warning that isn't accepted counts as a failure, because the suite also only warns about real holes,
  // such as a one-time code that works twice.
  const problems = log
    .filter((e) => e.result === "FAILURE" || (e.result === "WARNING" && !accept(server.ACCEPTED_WARNINGS, e.src)))
    .map((e) => `${e.src}: ${e.msg}`);
  const skippedAsExpected =
    result === "SKIPPED" && accept(server.ACCEPTED_SKIPS, testModule) && log.some((e) => e.msg?.includes(server.ACCEPTED_SKIPS[testModule]));
  // "REVIEW" means the suite kept a picture of a page for a person. Our script has already checked its text.
  if (status !== "FINISHED" || !(["PASSED", "WARNING", "REVIEW"].includes(result) || skippedAsExpected))
    problems.push(`ended as ${status} ${result}`, ...(result === "SKIPPED" ? log.slice(-1).map((e) => e.msg) : []));
  return problems;
}

async function plan(planName, variant) {
  const query = new URLSearchParams({ planName, ...(variant && { variant: JSON.stringify(variant) }) });
  return api(`${SUITE}/api/plan?${query}`, { method: "POST", body: config });
}

// ---------- our own checks ----------

const token = (params, { clientId, secret } = clients[0]) =>
  fetch(server.token, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "authorization_code", redirect_uri: CALLBACK, ...params }),
  });

const ask = (params) =>
  `${server.auth}?${new URLSearchParams({
    client_id: clients[0].clientId,
    redirect_uri: CALLBACK,
    response_type: "code",
    scope: "openid profile",
    code_challenge_method: "S256",
    ...params,
  })}`;

const asksToSignIn = (page) => page.html.includes(`id="${server.signInPage.form}"`);

async function signInWithPkce(browser = new Browser()) {
  const verifier = randomUUID() + randomUUID();
  const page = await browser.go(ask({ code_challenge: createHash("sha256").update(verifier).digest("base64url") }));
  const { form, name } = server.signInPage;
  const back = await browser.submit(page, { [name]: "dana", password }, { form, stopAt: CALLBACK });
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
  "a sign-in only goes back to the app's exact address": async () => {
    const others = [CALLBACK.replace("suite.test", "elsewhere.test"), CALLBACK.replace(":8443", ""), `${CALLBACK}/more`, `${CALLBACK}?more=1`];
    const pages = await Promise.all(others.map((address) => new Browser().go(ask({ redirect_uri: address, code_challenge: "x".repeat(43) }))));
    return pages.every((page) => page.status === 400 && !asksToSignIn(page));
  },
  // Alex is there too, and came first. Whoever is taken for someone else is most likely taken for Alex.
  "both answers about who signed in name the same person": async () => {
    const { code, verifier } = await signInWithPkce();
    const answer = await (await token({ code, code_verifier: verifier })).json();
    const { sub, preferred_username: name } = await api(server.userinfo, { token: answer.access_token });
    return name === "dana" && sub === JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url")).sub;
  },
  "an app that asks for a fresh sign-in gets one": async () => {
    const browser = new Browser();
    await signInWithPkce(browser);
    const page = await browser.go(ask({ prompt: "login", code_challenge: "x".repeat(43) }), { stopAt: CALLBACK });
    return asksToSignIn(page);
  },
  "an app that sets a limit gets a fresh sign-in after it": async () => {
    const browser = new Browser();
    await signInWithPkce(browser);
    for (let i = 0; i < 10; i++, await new Promise((r) => setTimeout(r, 500)))
      if (asksToSignIn(await browser.go(ask({ max_age: "1", code_challenge: "x".repeat(43) }), { stopAt: CALLBACK }))) return true;
    return false;
  },
  ...server.ownChecks,
};

// ---------- faults ----------

const gatewayFault = (name) => () => fetch(`${server.gateway}/${name}`).then((r) => assert(r.ok, `No fault called ${name}`));

// What breaks, how, and which test must notice with which reason.
const FAULTS = [
  ["the signature is wrong", gatewayFault("signature"), "oidcc-server", "ValidateIdTokenSignature: "],
  ["the answer belongs to another sign-in", gatewayFault("nonce"), "oidcc-server", "ValidateIdTokenNonce: "],
  ["the answer is meant for another app", gatewayFault("audience"), "oidcc-server", "ValidateIdToken: 'aud'"],
  ["the answer names another server", gatewayFault("issuer"), "oidcc-server", "ValidateIdToken: Issuer"],
  ["the answer has expired", gatewayFault("expired"), "oidcc-server", "ValidateIdToken: Token expired"],
  ["a one-time code works twice", gatewayFault("code-reuse"), "oidcc-codereuse", "ServerAllowedReusingAuthorizationCode: "],
  ["a fresh sign-in is skipped", gatewayFault("fresh-sign-in"), "oidcc-max-age-1", server.reasons["oidcc-max-age-1"]],
  ["people can be sent back to any address", server.allowAnyAddress, "oidcc-ensure-registered-redirect-uri", server.reasons["oidcc-ensure-registered-redirect-uri"]],
  ["the app's proof is ignored", gatewayFault("pkce"), "a stolen code without the app's proof is refused"],
  ["the app's proof is ignored", gatewayFault("pkce"), "a stolen code with the wrong proof is refused"],
  ["any app secret works", server.allowAnySecret, "an app with the wrong secret is refused"],
  ["people can be sent back to any address", server.allowAnyAddress, "a sign-in only goes back to the app's exact address"],
  ["another person's details come back", gatewayFault("userinfo-person"), "both answers about who signed in name the same person"],
  ["another person's name comes back", gatewayFault("userinfo-name"), "both answers about who signed in name the same person"],
  ["a fresh sign-in is skipped", gatewayFault("fresh-sign-in"), "an app that asks for a fresh sign-in gets one"],
  ["an old sign-in is good enough", gatewayFault("fresh-sign-in"), "an app that sets a limit gets a fresh sign-in after it"],
  ...server.ownFaults,
];
// Confirms the repair too, so a fault can't be "noticed" because of the one before it.
const repair = async () => {
  await gatewayFault("")();
  await server.repair();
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

const configPlan = await plan("oidcc-config-certification-test-plan");
const basicPlan = await plan("oidcc-basic-certification-test-plan", {
  server_metadata: "discovery",
  client_registration: "static_client",
});

console.log(`\n${process.env.SERVER} as it is: every test must pass`);
for (const p of [configPlan, basicPlan])
  for (const module of p.modules) {
    const problems = await runModule(p.id, module, 90);
    check(module.testModule, problems.length === 0, problems);
  }
// An exception that isn't needed would only hide something later.
for (const name of Object.keys({ ...server.ACCEPTED_WARNINGS, ...server.ACCEPTED_SKIPS }))
  if (!cameUp.has(name)) check(`${name} is accepted, but never came up`, false);
for (const [name, behaves] of Object.entries(ownChecks)) check(name, await behaves());

console.log(`\n${process.env.SERVER} broken on purpose: the named test must fail`);
for (const [what, breakIt, test, reason] of FAULTS) {
  await breakIt();
  const module = basicPlan.modules.find((m) => m.testModule === test);
  if (module) {
    const problems = await runModule(basicPlan.id, module, 20);
    check(`${what} (${test})`, problems.some((p) => p.startsWith(reason)), ["not noticed", ...problems]);
  } else check(`${what} (${test})`, !(await ownChecks[test]()), ["not noticed"]);
  await repair();
}

console.log(`\n${process.env.SERVER}: ${checks} checks, ${unexpected} unexpected`);
process.exit(unexpected ? 1 : 0);
