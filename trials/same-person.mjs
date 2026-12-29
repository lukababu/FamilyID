// When someone moves out, how do we know they are the same person on both servers?
//
// Here Sam links the two accounts in a browser, with no administrator involved.
// Mallory has an account at Elm and tries to end up inside other people's accounts at Oak.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { ELM, OAK, Browser, elm, elmSecret, finish, breaks, holds, oak, people, refusal, Refused, section, signIn, textOf, unescape } from "./lab.mjs";

const FAMILYID = "http://familyid.test/";
await oak.addClient("familyid", [`${FAMILYID}*`]);

const openOak = (extra) =>
  `${oak.issuer}/protocol/openid-connect/auth?${new URLSearchParams({
    client_id: "familyid", redirect_uri: `${FAMILYID}done`, response_type: "code", scope: "openid", state: randomUUID(), nonce: randomUUID(),
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(randomUUID()).digest("base64url"), ...extra,
  })}`;

const openElm = () =>
  `${elm.issuer}/protocol/openid-connect/auth?${new URLSearchParams({ client_id: "account", redirect_uri: `${elm.issuer}/account/`, response_type: "code", scope: "openid" })}`;

// A browser where this person is signed in at Oak.
async function atOak(person) {
  const browser = new Browser();
  let page = await browser.go(openOak());
  page = await browser.submit(page, person, { stopAt: FAMILYID });
  assert(page.url.startsWith(FAMILYID), textOf(page));
  await new Promise((r) => setTimeout(r, 1500)); // Keycloak counts sign-in age in whole seconds.
  return browser;
}

const asksForPassword = (page) => page.html.includes('id="kc-form-login"');
const isAt = (page, server) => page.url.startsWith(server);
const startLinking = (browser) => browser.go(openOak({ kc_action: "idp_link:elm" }), { stopAt: FAMILYID });
const confirm = (browser, page) => browser.submit(page, {}, { form: null, stopAt: FAMILYID });
const linksOf = async ({ id }) => (await oak.admin(`/family/users/${id}/federated-identity`)).data.map((l) => l.userId);
const unlink = ({ id }) => oak.admin(`/family/users/${id}/federated-identity/elm`, { method: "DELETE" });

async function changeElmConnection(change, top = {}) {
  const { data } = await oak.admin("/family/identity-provider/instances/elm");
  await oak.admin("/family/identity-provider/instances/elm", { method: "PUT", body: { ...data, ...top, config: { ...data.config, ...change } } });
}

const mallory = await elm.addPerson("mallory", ["family"]);
const kim = await oak.addPerson("kim", ["family"]);
const home = { dana: await signIn(people.dana), alex: await signIn(people.alex), sam: await signIn(people.sam), kim: await signIn(kim) };

section("1. An open session is not proof (someone else at Alex's unlocked computer)");
const unlocked = await atOak(people.alex);
let page = await startLinking(unlocked);
breaks("default settings: linking starts without asking for the password", asksForPassword(page), false);
await unlocked.submit(await confirm(unlocked, page), mallory, { stopAt: FAMILYID });
breaks("so Mallory links their own account and gets into Alex's Jellyfin account", (await signIn(mallory, { via: "elm" })).id, home.alex.id);
await unlink(people.alex);
const { data: action } = await oak.admin("/family/authentication/required-actions/idp_link");
await oak.admin("/family/authentication/required-actions/idp_link", { method: "PUT", body: { ...action, config: { ...action.config, max_auth_age: "0" } } });
page = await startLinking(await atOak(people.alex));
holds("with a fresh sign-in required, Oak asks for Alex's password first", [isAt(page, OAK), asksForPassword(page)], [true, true]);

section("2. A shared family computer, where Mallory is still signed in at Elm");
async function linkOnSharedComputer(person) {
  const browser = await atOak(person);
  let p = await browser.go(openElm());
  await browser.submit(p, mallory);
  p = await browser.submit(await startLinking(browser), person, { stopAt: FAMILYID });
  return confirm(browser, p);
}
page = await linkOnSharedComputer(kim);
breaks("default settings: Kim gets linked to Mallory's account without seeing a sign-in page", await linksOf(kim), [mallory.id]);
await unlink(kim);
await changeElmConnection({ prompt: "login" });
page = await linkOnSharedComputer(kim);
holds("with a fresh sign-in required at Elm too, Elm asks who it is", [isAt(page, ELM), asksForPassword(page)], [true, true]);
holds("and nothing is linked yet", await linksOf(kim), []);

section("3. Alex sends Sam a prepared link");
// Alex starts linking, signs in at Elm with Mallory's account, and stops just before the last step.
const trap = await atOak(people.alex);
page = await trap.submit(await startLinking(trap), people.alex, { stopAt: FAMILYID });
page = await confirm(trap, page);
const prepared = await trap.submit(page, mallory, { stopAt: `${OAK}/realms/family/broker/elm/endpoint` });
assert(prepared.url.includes("code="), `no prepared link: ${prepared.url} ${textOf(prepared)}`);
// Sam is signed in and halfway through a move of their own when the link arrives.
const victim = await atOak(people.sam);
await confirm(victim, await victim.submit(await startLinking(victim), people.sam, { stopAt: FAMILYID }));
await victim.go(prepared.url, { stopAt: FAMILYID });
holds("opening it links nothing to Sam", await linksOf(people.sam), []);
await trap.go(prepared.url, { stopAt: FAMILYID });
holds("the link was live: it works in the browser that started it", await linksOf(people.alex), [mallory.id]);
await unlink(people.alex);

section("4. Sam links the two accounts, with no administrator");
const samsBrowser = await atOak(people.sam);
page = await startLinking(samsBrowser);
page = await samsBrowser.submit(page, people.sam, { stopAt: FAMILYID });
page = await confirm(samsBrowser, page);
holds("Oak sends Sam to Elm to sign in", [isAt(page, ELM), asksForPassword(page)], [true, true]);
page = await samsBrowser.submit(page, people.samAtElm, { stopAt: FAMILYID });
holds("Sam's Oak account is linked to Sam's Elm account", await linksOf(people.sam), [people.samAtElm.id]);
holds("signing in at Elm opens Sam's Jellyfin account", (await signIn(people.samAtElm, { via: "elm" })).id, home.sam.id);

section("5. One person at Elm can't be two people at Oak");
const kimsBrowser = await atOak(kim);
page = await kimsBrowser.submit(await startLinking(kimsBrowser), kim, { stopAt: FAMILYID });
await kimsBrowser.submit(await confirm(kimsBrowser, page), people.samAtElm, { stopAt: FAMILYID });
holds("Sam's Elm account can't be linked to Kim as well", await linksOf(kim), []);
holds("and still belongs to Sam", (await signIn(people.samAtElm, { via: "elm" })).id, home.sam.id);

section("6. The same email address is not proof");
const { data: danaAtOak } = await oak.admin(`/family/users/${people.dana.id}`);
const impostor = await elm.addPerson("impostor", ["family"]);
await elm.edit(impostor.id, { email: danaAtOak.email, emailVerified: true });
await changeElmConnection({}, { trustEmail: true });
const answer = await refusal(impostor, { via: "elm" });
holds("an Elm account with Dana's email is stopped", answer.includes("already exists"));
holds("and is not linked to Dana", await linksOf(people.dana), []);
await oak.create("/family/authentication/flows", { alias: "match by email", providerId: "basic-flow", topLevel: true, builtIn: false });
for (const provider of ["idp-create-user-if-unique", "idp-auto-link"]) {
  await oak.admin("/family/authentication/flows/match%20by%20email/executions/execution", { method: "POST", body: { provider } });
}
for (const step of (await oak.admin("/family/authentication/flows/match%20by%20email/executions")).data) {
  await oak.admin("/family/authentication/flows/match%20by%20email/executions", { method: "PUT", body: { ...step, requirement: "ALTERNATIVE" } });
}
await changeElmConnection({}, { firstBrokerLoginFlowAlias: "match by email" });
const asDana = await signIn(impostor, { via: "elm" });
breaks("if Oak matches people by email, the impostor becomes Dana, a Jellyfin admin", [asDana.id, asDana.admin], [home.dana.id, true]);
await unlink(people.dana);
await changeElmConnection({}, { firstBrokerLoginFlowAlias: "first broker login", trustEmail: false });

section("7. The old way in, after the move");
const inbox = [];
const mailServer = createServer((socket) => {
  let inMessage = false, message = "";
  socket.write("220 mail\r\n");
  socket.on("data", (chunk) => {
    if (inMessage) {
      message += chunk;
      if (!message.endsWith("\r\n.\r\n")) return;
      inbox.push(message);
      [inMessage, message] = [false, ""];
      return void socket.write("250 ok\r\n");
    }
    const command = chunk.toString().slice(0, 4).toUpperCase();
    if (command === "DATA") inMessage = true;
    socket.write(command === "DATA" ? "354 go\r\n" : command === "QUIT" ? "221 bye\r\n" : "250 ok\r\n");
  });
  socket.on("error", () => {});
}).listen(2525);
const host = Object.values(networkInterfaces()).flat().find((n) => n.family === "IPv4" && !n.internal).address;
await oak.admin("/family", { method: "PUT", body: { resetPasswordAllowed: true, smtpServer: { host, port: "2525", from: "oak@oak.test" } } });
for (const c of (await oak.admin(`/family/users/${people.sam.id}/credentials`)).data) {
  await oak.admin(`/family/users/${people.sam.id}/credentials/${c.id}`, { method: "DELETE" });
}
holds("Sam's old password is gone", await refusal(people.sam), "Invalid username or password");
const thief = new Browser();
page = await thief.go(openOak());
page = await thief.go(new URL(unescape(page.html.match(/href="([^"]*reset-credentials[^"]*)"/)[1]), page.url).href);
await thief.submit(page, { username: "sam" }, { form: "kc-reset-password-form" });
for (let i = 0; i < 20 && !inbox.length; i++) await new Promise((r) => setTimeout(r, 500));
const mail = inbox[0]?.replace(/=\r\n/g, "").replaceAll("=3D", "=");
page = await thief.go(mail.match(/http:\/\/oak\.test\S+action-token\S+/)[0]);
const chosen = randomUUID();
await thief.submit(page, { "password-new": chosen, "password-confirm": chosen }, { form: "kc-passwd-update-form", stopAt: FAMILYID });
breaks('"forgot password" lets whoever reads Sam\'s old mail back into Sam\'s account', (await signIn({ username: "sam", password: chosen })).id, home.sam.id);
mailServer.close();

section("8. Someone else takes over Elm's address");
const { data: keys } = await elm.admin("/family/keys");
const elmKey = keys.keys.find((k) => k.algorithm === "RS256" && k.status === "ACTIVE");
await changeElmConnection({ useJwksUrl: "false", publicKeySignatureVerifier: elmKey.publicKey, publicKeySignatureVerifierKeyId: elmKey.kid });
holds("Oak remembers Elm's key, and Sam still signs in", (await signIn(people.samAtElm, { via: "elm" })).id, home.sam.id);
const { data: oldClients } = await elm.admin("/family/clients?clientId=oak");
await elm.admin("/family", { method: "DELETE" });
const squatter = { username: "sam", password: randomUUID() };
await elm.create("", {
  realm: "family", enabled: true, sslRequired: "none",
  clients: [{ ...oldClients[0], secret: elmSecret }],
  users: [{ id: people.samAtElm.id, username: "sam", enabled: true, email: "s@elm.test", emailVerified: true, firstName: "s", lastName: "s", credentials: [{ type: "password", value: squatter.password }] }],
});
// Keycloak waits 10 seconds before fetching changed keys. Any sooner and it refuses for that reason alone.
await new Promise((r) => setTimeout(r, 12_000));
const stopped = await signIn(squatter, { via: "elm" }).then((s) => s.id, (e) => (e instanceof Refused ? "refused" : Promise.reject(e)));
holds("a new server at the same address, claiming Sam's ID, is refused", stopped, "refused");
await changeElmConnection({ useJwksUrl: "true" });
breaks("if Oak just trusts the address, the new owner gets into Sam's account", (await signIn(squatter, { via: "elm" })).id, home.sam.id);

section("9. Oak lets Sam back in after Elm is lost");
await unlink(people.sam);
const fresh = { username: "sam", password: randomUUID() };
await oak.admin(`/family/users/${people.sam.id}/reset-password`, { method: "PUT", body: { type: "password", value: fresh.password, temporary: false } });
holds("Sam gets the same Jellyfin account back", (await signIn(fresh)).id, home.sam.id);
const elmBrowser = new Browser();
holds("the new Oak password opens nothing at Elm", textOf(await elmBrowser.submit(await elmBrowser.go(openElm()), fresh)).includes("Invalid username or password"));
const lateSquatter = await signIn(squatter, { via: "elm" }).then((s) => s.id, () => "refused");
holds("whoever runs Elm's address now doesn't get Sam's account", lateSquatter !== home.sam.id);

finish();
