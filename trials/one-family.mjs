// Can one family run its own FamilyID and use it for a real app?
//
// FamilyID runs the way the README says: its start script, its commands, and HTTPS. So does everything in front of Jellyfin.
// Dana (parent) and Alex may open Jellyfin. Kim may only open another app, Books.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { DatabaseSync } from "node:sqlite";
import { Browser } from "./browser.mjs";
import { JELLYFIN, Refused, jellyfinSession, jf, jfMust, setUpJellyfin, waitFor } from "./jellyfin.mjs";
import { breaks, finish, holds, section } from "./results.mjs";

const { ADDRESS, DATA, CERT, KEY } = process.env;

// ---------- FamilyID ----------

let server;
let logged = "";
async function start() {
  server = spawn("node", ["/app/server/main.ts"], { stdio: ["ignore", "pipe", "pipe"] });
  server.stderr.on("data", (text) => (logged += text));
  const stopped = new Promise((_, fail) => server.once("exit", () => fail(new Error(`FamilyID stopped: ${logged}`))));
  stopped.catch(() => {});
  await Promise.race([stopped, new Promise((ready) => server.stdout.once("data", ready))]);
}
const kill = () => new Promise((done) => server.once("exit", done).kill("SIGKILL"));

const familyid = (command) =>
  execFileSync("node", ["/app/server/commands.ts", ...command.split(" ")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const says = (command) => {
  try {
    return familyid(command);
  } catch (error) {
    return error.stderr;
  }
};
const read = (label, text) => text.match(new RegExp(`^${label}: (\\S+)$`, "m"))[1];

function addPerson(name, role, app = "jellyfin") {
  const person = { name, password: read("Password", familyid(`person add ${name}`)) };
  familyid(`access give ${name} ${app} ${role}`);
  return person;
}

// There is no command for this yet.
function rename(person, name) {
  const db = new DatabaseSync(DATA);
  db.prepare("UPDATE person SET name = ? WHERE name = ?").run(name, person.name);
  db.close();
  person.name = name;
}

// ---------- Jellyfin ----------

// Jellyfin itself speaks plain HTTP. Families put something like this in front of it.
createServer({ cert: readFileSync(CERT), key: readFileSync(KEY) }, (req, res) => {
  const inside = request(`http://jellyfin.test:8096${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  inside.on("error", () => res.writeHead(502).end());
  req.pipe(inside);
}).listen(new URL(JELLYFIN).port);

// Without a person, it only works in a browser that is still signed in at FamilyID.
async function signIn(person, browser = new Browser()) {
  let page = await browser.go(`${JELLYFIN}/sso/OID/start/familyid`);
  if (page.html.includes('id="sign-in"')) {
    if (!person) throw new Refused("asked for a password");
    page = await browser.submit(page, person, { form: "sign-in" });
  }
  return jellyfinSession(page, "familyid");
}

// Which account someone gets, or why they get none. A crash can't pass for either.
const accountOf = (...who) =>
  signIn(...who).then(({ id }) => id, (error) => {
    if (!(error instanceof Refused)) throw error;
    return error.message.match(/Wrong name or password|You can&#39;t open Jellyfin/)?.[0] ?? error.message;
  });
const NO_ACCESS = "You can&#39;t open Jellyfin";

// ---------- setup ----------

console.log("Waiting for the servers");
await start();
await waitFor(`${JELLYFIN}/System/Info/Public`, 3); // It restarts itself once, the first time.
const root = await setUpJellyfin();

const app = familyid(`app add Jellyfin ${JELLYFIN}/sso/OID/redirect/familyid`);
const appSecret = read("Client secret", app);
await jfMust("/sso/OID/Add/familyid", {
  token: root, method: "POST",
  body: {
    oidEndpoint: ADDRESS, oidClientId: read("Client ID", app), oidSecret: appSecret, enabled: true,
    disableHttps: false, schemeOverride: "https", defaultUsernameClaim: "sub",
    enableAuthorization: true, enableAllFolders: true, enabledFolders: [],
    oidScopes: ["roles"], roleClaim: "roles", roles: ["admin", "viewer"], adminRoles: ["admin"],
  },
});

const dana = addPerson("dana", "admin");
const alex = addPerson("alex", "viewer");
familyid("app add Books https://books.test/callback");
const kim = addPerson("kim", "admin", "books");

// ---------- the trial ----------

section("1. Signing in");
const danasBrowser = new Browser();
const danaBefore = await signIn(dana, danasBrowser);
const atHome = new Browser();
const alexBefore = await signIn(alex, atHome);
holds("Dana and Alex get two accounts", danaBefore.id !== alexBefore.id);
holds("only Dana is a Jellyfin admin", [danaBefore.admin, alexBefore.admin], [true, false]);
holds("a wrong password is refused", await accountOf({ ...dana, password: "wrong" }), "Wrong name or password");
holds("Kim may open Books, but doesn't get as far as Jellyfin", await accountOf(kim), NO_ACCESS);

section("2. A smaller role");
holds("the command says what is left to do", /no longer as admin\.\nNOT FINISHED/.test(familyid("access give dana jellyfin viewer")));
const danaAfter = await signIn(undefined, danasBrowser);
holds("Dana opens Jellyfin again in the same browser: same account, no longer an admin", [danaAfter.id === danaBefore.id, danaAfter.admin], [true, false]);

section("3. FamilyID is killed and starts again");
await kill();
await start();
holds("Dana keeps the same account", await accountOf(dana), danaBefore.id);
holds("Alex's browser is still signed in", await accountOf(undefined, atHome), alexBefore.id);

section("4. Names that change or get reused");
rename(alex, "alexandra");
holds("a renamed person keeps their account", await accountOf(alex), alexBefore.id);
const nextAlex = addPerson("alex", "viewer");
const nextAccount = await signIn(nextAlex);
holds("the next person called alex gets a new account", ![danaBefore.id, alexBefore.id].includes(nextAccount.id));

section("5. Taking access away");
holds("taking what nobody had is an error", says("access take kim jellyfin").trim(), "kim had no access to Jellyfin");
const open = await signIn(alex);
const stillIn = async () => (await jf("/Users/Me", { token: open.token })).status === 200;
holds("the command says what is left to do", /NOT FINISHED/.test(familyid("access take alexandra jellyfin")));
holds("the next sign-in is refused", await accountOf(alex), NO_ACCESS);
holds("also in the browser that was still signed in", await accountOf(undefined, atHome), NO_ACCESS);
holds("the other alex isn't affected", await accountOf(nextAlex), nextAccount.id);
breaks("an open Jellyfin session keeps working after access was taken away", await stillIn());
const { data: account } = await jfMust(`/Users/${open.id}`, { token: root });
await jfMust(`/Users/${open.id}/Policy`, { token: root, method: "POST", body: { ...account.Policy, IsDisabled: true } });
holds("disabling the account in Jellyfin ends that session", await stillIn(), false);

section("6. What FamilyID leaves behind");
const files = ["", "-wal"].map((end) => DATA + end).filter(existsSync);
const stored = files.map((file) => readFileSync(file, "latin1")).join("");
assert(stored.includes("alexandra"), "This looked in the wrong files");
const secrets = [...[dana, alex, kim, nextAlex].map((p) => p.password), appSecret];
holds("no password or app secret is in its files", secrets.filter((secret) => stored.includes(secret)), []);
holds("it logged no errors", logged, "");

finish();
