// Stands in front of a sign-in server. On request it breaks one sign-in rule,
// so we can see whether the tests notice. Only the lab can reach the control port.
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createControl } from "node:http";
import { createServer } from "node:https";

const { UPSTREAM } = process.env;
// What an answer is about, by the last part of its address. Keycloak and FamilyID use different names.
const KINDS = { token: "token", certs: "keys", jwks: "keys", userinfo: "userinfo", me: "userinfo" };
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ownKey = { ...createPublicKey(privateKey).export({ format: "jwk" }), kid: "gateway", use: "sig", alg: "RS256" };
const usedCodes = new Map();
let broken = "";

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function changeIdToken(answer, change) {
  if (!answer.id_token) return;
  const claims = JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url"));
  const unsigned = `${encode({ alg: "RS256", kid: "gateway", typ: "JWT" })}.${encode({ ...claims, ...change })}`;
  answer.id_token = `${unsigned}.${sign("sha256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
}

// Each fault may change the request's parameters, answer it outright, or change the JSON answer.
const faults = {
  signature: { token: (a) => (a.id_token = a.id_token?.replace(/\.[^.]{8}([^.]*)$/, ".AAAAAAAA$1")) },
  nonce: { token: (a) => changeIdToken(a, { nonce: "someone-elses" }) },
  audience: { token: (a) => changeIdToken(a, { aud: "another-app", azp: "another-app" }) },
  issuer: { token: (a) => changeIdToken(a, { iss: "https://elsewhere.test" }) },
  expired: { token: (a) => changeIdToken(a, { iat: 1, exp: 2 }) },
  "userinfo-person": { userinfo: (a) => (a.sub = "someone-else") },
  "userinfo-name": { userinfo: (a) => (a.preferred_username = "alex") },
  "code-reuse": { reuse: true },
  "fresh-sign-in": { params: (p) => ["prompt", "max_age"].forEach((name) => p.delete(name)) },
  pkce: { params: (p) => ["code_challenge", "code_challenge_method", "code_verifier"].forEach((name) => p.delete(name)) },
};

async function handle(req, res) {
  const fault = faults[broken] ?? {};
  const url = new URL(req.url, UPSTREAM);
  let body = Buffer.concat(await req.toArray());
  if (fault.params) {
    fault.params(url.searchParams);
    if (req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(body.toString());
      fault.params(params);
      body = Buffer.from(params.toString());
    }
  }
  const code = url.pathname.endsWith("/token") && new URLSearchParams(body.toString()).get("code");
  if (fault.reuse && usedCodes.has(code)) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(usedCodes.get(code));
  }

  const { "content-length": _, connection: __, ...headers } = req.headers;
  const answer = await fetch(url, {
    method: req.method,
    headers: { ...headers, "x-forwarded-host": req.headers.host, "x-forwarded-proto": "https", "x-forwarded-port": "8443" },
    body: body.length ? body : undefined,
    redirect: "manual",
  });
  let content = Buffer.from(await answer.arrayBuffer());
  if (answer.ok && answer.headers.get("content-type")?.startsWith("application/json")) {
    const json = JSON.parse(content.toString());
    const kind = KINDS[url.pathname.split("/").at(-1)];
    if (kind === "keys" && broken) json.keys.push(ownKey);
    fault[kind]?.(json);
    content = Buffer.from(JSON.stringify(json));
    if (code) usedCodes.set(code, content);
  }
  const out = Object.fromEntries(
    [...answer.headers].filter(([name]) => !["content-length", "content-encoding", "transfer-encoding", "set-cookie"].includes(name)),
  );
  res.writeHead(answer.status, { ...out, "set-cookie": answer.headers.getSetCookie() });
  res.end(content);
}

createServer({ key: readFileSync("/cert/key.pem"), cert: readFileSync("/cert/cert.pem") }, (req, res) =>
  handle(req, res).catch((error) => {
    console.error(error);
    res.writeHead(502).end();
  }),
).listen(8443);

createControl((req, res) => {
  broken = decodeURIComponent(req.url.slice(1));
  res.writeHead(broken && !faults[broken] ? 404 : 200).end();
}).listen(9000);
