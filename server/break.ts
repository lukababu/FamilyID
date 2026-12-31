// Removes one protection at a time, in a copy, and expects the test meant for it to fail.
// A protection that nothing notices is not protected: see rule 2 in WRITTEN-IN-BLOOD.md.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

type Break = { what: string; file: string; find: string; put: string; test: string };
const inFile = (file: string, breaks: [what: string, find: string, put: string, test: string][]): Break[] =>
  breaks.map(([what, find, put, test]) => ({ what, file, find, put, test }));

const NO_ACCESS = "someone without access to an app is refused";
const NEW_PASSWORD = "a new password ends every session, code and token";
const HELD_BACK = "a sign-in with the old password that was held back until after the change is worthless";
const WAITING = "the old password is worthless when its check was still waiting during the change";
const PASSWORDS = "passwords are long, random and stored with their cost, which can go up later";
const LIFETIMES = "sessions, sign-in pages, codes and tokens end in time";
const PLANTED = "a sign-in that another app planted in this browser is refused";
const FINISHED = "a finished sign-in that another app planted in this browser is refused";
const ALTERED = "closing the browser ends the session, and an altered cookie is worthless";
const OFFERS = "FamilyID offers nothing more than it needs";
const DISK = "many visits can't fill the disk or sign anyone out";
const EXPIRED = "expired records are deleted every minute, and a failing database doesn't stop FamilyID";
const CERTIFICATE = "a renewed certificate is used within a minute, and a broken one doesn't stop FamilyID";
const PREFIX = "the session and start cookies can't be planted";
const COOKIES = "cookies are for https only, hidden from scripts, and not sent with other sites' forms";
const PAGES = "pages can't be framed or run scripts, and show what they're given as text";
const HTTPS = "only https, for FamilyID and for every app";
const OWN_NAME = "no app may share FamilyID's name, also after its address changed";
const FORGED = "a forged address changes nothing";
const LITTLE = "one visit can't store much";
const NAMES = "names that look the same are the same, and empty or odd ones are refused";
const SECRET = "an app's secret isn't kept, and its fingerprint doesn't work as one";
const READABLE = "only the server's own user can read the data";
const NOTHING = "a command that did nothing says so and fails";
const TOGETHER = "eight programs can open the same new or restored family at the same moment";
const WAITS = "waiting for a new family ends, and only a lock is worth waiting for";
const COMMANDS = "commands work while FamilyID runs, and people and keys survive a crash";

const BREAKS: Break[] = [
  ...inFile("server.ts", [
    ["new signing keys at every start", 'family.setting("keys", newKeys)', "newKeys()", COMMANDS],
    ["cookies are easy to forge", "randomBytes(32)", "randomBytes(2)", SECRET],
    ["asking for a token for another server fails", "resourceIndicators: { enabled: false }", "resourceIndicators: { enabled: true }", OFFERS],
    ["the sign-out button does nothing", 'name="logout" value="yes"', 'name="x" value="yes"', "someone else at the same computer has to sign out first, and can"],
    ["access isn't checked before a code is made", "if (!family.role(session.accountId, client.clientId)) return undefined;", "", NO_ACCESS],
    ["access isn't checked again for codes and tokens", "(source && !role)", "false", "taking access away stops a waiting code and an open token at once"],
    ["an app hears the person's role in another app", "roles: role ? [role] : []", 'roles: [family.role(id, "films")]', "each app hears only its own role"],
    ["a held-back sign-in survives a password change", "if (!passwordUnchanged(family, session)) return undefined;", "", HELD_BACK],
    ["a sign-in gets the mark of the newest password, not of the one that was checked", "amr: [fingerprint(person.password)]", "amr: [family.passwordMark(person.id)!]", WAITING],
    ["a session renews itself at every visit", "loginTs + DAY - now()", "DAY", LIFETIMES],
    ["a code lives an hour", "AuthorizationCode: 60", "AuthorizationCode: 3600", LIFETIMES],
    ["an access token lives a day", "AccessToken: 600", "AccessToken: DAY", LIFETIMES],
    ["an ID token lives a day", "IdToken: 600", "IdToken: DAY", LIFETIMES],
    ["a sign-in page lives a day", "Interaction: SIGN_IN_SECONDS", "Interaction: DAY", LIFETIMES],
    ["everything gets 15 extra seconds", "clockTolerance: 0,", "", LIFETIMES],
    ["the session survives closing the browser", "remember: false", "remember: true", ALTERED],
    ["cookies aren't signed", "signed: true", "signed: false", ALTERED],
    ["the proof (PKCE) isn't required", "required: () => true", "required: () => false", "a code belongs to one app and needs its proof"],
    ["the stored fingerprint works as a secret", "Buffer.from(fingerprint(given))", "Buffer.from(given.length === 43 ? given : fingerprint(given))", SECRET],
    ["planted sign-ins are accepted", " || !ctx.cookies.get(startCookie(uid))", "", PLANTED],
    ["a planted cookie sends this sign-in to someone else", "asked?.uid !== uid ||", "!asked ||", PLANTED],
    ["planted finished sign-ins are accepted", "if (finishing && !ctx.cookies.get(startCookie(finishing))) return show(ctx, 400, startAgain);", "", FINISHED],
    ["planted finished sign-ins are accepted at another spelling of the address", "/^\\/auth\\/./i", "/^\\/auth\\/./", FINISHED],
    ["the session cookie can be planted", '"__Host-session"', '"session"', PREFIX],
    ["the start cookie can be planted", "`__Host-start-${uid}`", "`start-${uid}`", PREFIX],
    ["scripts can read cookies", "httpOnly: true", "httpOnly: false", COOKIES],
    ["cookies go out over plain http", "secure: true", "secure: false", COOKIES],
    ["cookies go along with other sites' forms", 'sameSite: "lax"', 'sameSite: "none"', COOKIES],
    ["pages can be framed", " frame-ancestors 'none';", "", PAGES],
    ["pages can run scripts", "script-src 'none'", "script-src 'self'", PAGES],
    ["pages can load things", "default-src 'none'", "default-src 'self'", PAGES],
    ["a planted form can send a password elsewhere over plain http", " form-action 'self' https:;", "", PAGES],
    ["a page's links can be pointed elsewhere", "; base-uri 'none'", "", PAGES],
    ["the library's own pages can't run their script", " script-src 'none';", "", "the library's own pages may run their one script, and no other"],
    ["error pages show what they're given as HTML", "text(out.error_description)", "out.error_description", PAGES],
    ["refusals lack the security headers", "res.writeHead(status, HEADERS)", "res.writeHead(status)", LITTLE],
    ["the library's practice pages are open", "devInteractions: { enabled: false }", "devInteractions: { enabled: true }", OFFERS],
    ["apps can send their requests ahead", "pushedAuthorizationRequests: { enabled: false }", "pushedAuthorizationRequests: { enabled: true }", OFFERS],
    ["apps can bind tokens in a way we don't test", "dPoP: { enabled: false }", "dPoP: { enabled: true }", OFFERS],
    ["apps can get tokens without a code", 'responseTypes: ["code"]', 'responseTypes: ["code", "id_token"]', OFFERS],
    ["expired records stay", "family.deleteExpired();", "", EXPIRED],
    ["a failing database stops FamilyID", 'console.error("Couldn\'t delete expired records. Trying again in a minute.", error);', "throw error;", EXPIRED],
    ["visitors leave records for a day", ": SIGN_IN_SECONDS),", ": DAY),", "what a visitor without a session leaves behind is gone in ten minutes"],
    ["people can't be sent here with a form", 'if (req.method !== "POST" || req.url.split("?")[0] !== "/auth") return answer(req, res);', "return answer(req, res);", "an app may send its secret in the form, and people here with a form"],
    ["browsers may come back over plain http", '"strict-transport-security"', '"x-nothing"', PAGES],
    ["the Host header is believed", "req.headers.host = family.home.host;", "", FORGED],
    ["forwarding headers are believed", "const provider = new Provider(family.home.origin, { ...settings(family), ...changes });", "const provider = new Provider(family.home.origin, { ...settings(family), ...changes }); provider.proxy = true;", FORGED],
    ["an address in the request line is believed", 'if (!req.url?.startsWith("/") || req.url.startsWith("//")) return refuse(400);', "if (!req.url) return refuse(400);", FORGED],
    ["a visit can store a lot", "req.url.length > MAX_URL", "false", LITTLE],
    ["a form can be endless", "body.length > MAX_FORM", "false", LITTLE],
    ["a second person can sign in over the first", "if (signedIn && signedIn !== person.id)", "if (false)", "someone else at the same computer has to sign out first, and can"],
    ["the answer shows who exists", 'signInPage(uid, app.name, "Wrong name or password")', 'signInPage(uid, app.name, person ? "Wrong name or password" : "Wrong name")', "a wrong password and a name nobody has get the same answer"],
  ]),
  ...inFile("store.ts", [
    ["old sessions survive a password change", 'if (this.kind === "Session" && payload.accountId && !passwordUnchanged(family, payload)) return undefined;', "", NEW_PASSWORD],
    ["a session made while the clock was ahead lasts longer", "payload.loginTs > now()", "false", LIFETIMES],
    ["a stolen code's tokens keep working after the theft shows", "family.deleteRecord(this.kind, id);", "", "a code that is handed in twice ends what the first one gave"],
    ["a code can be marked as used twice", 'if (!family.useRecord(this.kind, id)) throw new errors.InvalidGrant("already used");', "family.useRecord(this.kind, id);", "marking a code as used fails the second time"],
  ]),
  ...inFile("family.ts", [
    ["the ID is made from the name", "id: randomUUID(), name", "id: fingerprint(plain(name)), name", "a renamed person keeps their ID, and the next person with the old name gets a new one"],
    ["checking and marking a code is not one step", " AND consumed IS NULL", "", "marking a code as used fails the second time"],
    ["the password mark never changes", "return person && fingerprint(person.password);", "return person && fingerprint(person.id);", NEW_PASSWORD],
    ["visits can fill the disk", "person, MAX_RECORDS,", "person, 1e9,", DISK],
    ["visitors can sign people out", "const person = payload.accountId ?? null;", "const person = null;", DISK],
    ["FamilyID's address may have a path", " || this.home.href !== `${this.home.origin}/`", "", HTTPS],
    ["FamilyID may use plain http", 'this.home.protocol !== "https:" || ', "", HTTPS],
    ["an app may use plain http (our check)", 'if (url?.protocol !== "https:")', "if (!url)", HTTPS],
    ["an app may use plain http (the database's check)", " CHECK (callback LIKE 'https://%')", "", HTTPS],
    ["an app may use FamilyID's name on another port", "if (url.hostname === this.home.hostname)", "if (false)", OWN_NAME],
    ["a shared name isn't noticed at start", 'for (const { callback } of this.all<App>("SELECT * FROM app")) this.checkCallback(callback);', "", OWN_NAME],
    ["others on the server can read the data", 'openSync(file, "a", 0o600));\n    for (const end of ["", "-wal", "-shm"]) protect(file + end);', 'openSync(file, "a", 0o644));', READABLE],
    ["others on the server can read a copy that was put back", 'for (const end of ["", "-wal", "-shm"]) protect(file + end);', "", READABLE],
    ["an app's address may have a #", "if (url.hash)", "if (false)", HTTPS],
    ["names that look alike are two people", 'name.normalize("NFKC")', "name", NAMES],
    ["an app's secret is stored as it is", "app.id, name, fingerprint(app.secret)", "app.id, name, app.secret", SECRET],
    ["the old app secret keeps working", "UPDATE app SET secret = ? WHERE id = ?", "UPDATE app SET secret = coalesce(secret, ?) WHERE id = ?", "a leaked app secret can be replaced"],
    ["taking nothing away looks like success", "person.id, app.id) > 0;\n  }\n\n  // ---------- open", "person.id, app.id) >= 0;\n  }\n\n  // ---------- open", NOTHING],
    ["a command fails while something else is writing", "PRAGMA busy_timeout = ${WAIT_MS}", "PRAGMA busy_timeout = 0", "a command waits while something else is writing"],
    ["two programs can't create one family together", "if (!locked || performance.now() > end) throw error;", "throw error;", TOGETHER],
    ["setting up the tables first is taken for enough", "switchToWal(this.db);\n    this.db.exec(`PRAGMA busy_timeout = ${WAIT_MS}`);\n    this.db.exec(TABLES);", "this.db.exec(`PRAGMA busy_timeout = ${WAIT_MS}`);\n    this.db.exec(TABLES);\n    this.db.exec(\"PRAGMA journal_mode = WAL\");", TOGETHER],
    ["a new family that stays locked isn't waited for", "performance.now() + WAIT_MS", "performance.now() + 1_000", WAITS],
    ["every error is waited for", "!locked || ", "", WAITS],
  ]),
  ...inFile("passwords.ts", [
    ["app secrets are short", "newSecret = () => randomBytes(32)", "newSecret = () => randomBytes(2)", SECRET],
    ["passwords are short", "randomBytes(20)", "randomBytes(5)", PASSWORDS],
    ["passwords are cheap to guess from a stolen copy", "MEMORY_KB = 19456", "MEMORY_KB = 8", PASSWORDS],
    ["the password isn't compared", "timingSafeEqual(Buffer.from(given), Buffer.from(stored ?? NOBODY)) && ", "", "a wrong password and a name nobody has get the same answer"],
    ["an unknown name costs no work", "export async function passwordFits(stored: string | undefined, password: string) {", "export async function passwordFits(stored: string | undefined, password: string) {\n  if (!stored) return false;", "a name nobody has costs as much work as a real one"],
    ["password checks keep signed-in people waiting", "AT_ONCE = 2", "AT_ONCE = 50", "people who are signed in don't wait for a queue of password checks"],
    ["the queue has no end", "waiting.length >= MAX_WAITING", "false", "the queue of password checks has an end"],
  ]),
  ...inFile("https.ts", [
    ["a new certificate isn't used", "server.setSecureContext(read());", "", CERTIFICATE],
    ["a broken certificate stops FamilyID", 'console.error("Couldn\'t read the new certificate. Trying again in a minute.", error);', "throw error;", CERTIFICATE],
  ]),
  ...inFile("pages.ts", [["pages show what they're given as HTML", "`&#${letter.charCodeAt(0)};`", "letter", PAGES]]),
  ...inFile("commands.ts", [
    ["giving the same role again looks like success", "if (before === role)", "if (false)", NOTHING],
    ["a command in the wrong place starts a second family", "if (!existsSync(DATA))", "if (false)", "a command in the wrong place doesn't start a second family"],
    ["a changed role looks finished", "`${done}, no longer as ${before}.\\n${notFinished(app.name)}`", "`${done}.`", COMMANDS],
    ["a new password looks finished", '\\n${notFinished("Every app")}', "", COMMANDS],
    ["taking access away looks finished", "any more.\\n${notFinished(app.name)}", "any more.", COMMANDS],
    ["extra words are ignored", " || words.length !== command.needs.length", "", NOTHING],
  ]),
];

function run(file: string, find: string, put: string, test?: string) {
  const copy = mkdtempSync(join(tmpdir(), "familyid-break-"));
  try {
    for (const name of ["server", "package.json"]) cpSync(join(root, name), join(copy, name), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
    const path = join(copy, "server", file);
    const before = readFileSync(path, "utf8");
    if (before.split(find).length !== 2) return `the text to replace is there ${before.split(find).length - 1} times, not once`;
    writeFileSync(path, before.replace(find, () => put));
    const only = test ? [`--test-name-pattern=^${test.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`] : [];
    const { stdout } = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...only, "server/*.test.ts"], {
      cwd: copy, encoding: "utf8", timeout: 120_000,
    });
    const failed = Number(stdout.match(/^# fail (\d+)$/m)?.[1] ?? -1);
    if (failed === 0) return "no test failed";
    // A crash, also one inside the server, says nothing about the protection. Only a failed expectation counts.
    if (failed < 0 || !stdout.includes("ERR_ASSERTION") || stdout.includes("Something went wrong in FamilyID")) return `it crashed instead: ${stdout.match(/error: .*/)?.[0] ?? "no result"}`;
    return "noticed";
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

let wrong = 0;
const report = (ok: boolean, what: string, result: string) => {
  if (!ok) wrong++;
  console.log(ok ? `noticed      ${what}` : `NOT NOTICED  ${what}\n             ${result}`);
};
for (const { what, file, find, put, test } of BREAKS) {
  const result = run(file, find, put, test);
  report(result === "noticed", what, result);
}
// If this script called everything "noticed", it would do so here too.
const harmless = run("server.ts", "const MAX_URL = 4_000;", "const MAX_URL = 4_001;");
console.log(harmless === "no test failed" ? "as expected  a harmless change fails no test" : `UNEXPECTED   a harmless change: ${harmless}`);
if (harmless !== "no test failed") wrong++;

console.log(`\n${BREAKS.length} protections removed, ${wrong} unexpected`);
process.exitCode = wrong ? 1 : 0;
