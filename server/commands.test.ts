// FamilyID as a family runs it: the real start script and commands, killed and started again.
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Family } from "./family.ts";
import { ADDRESS, Client, codeIn, dir, files, inside, Tab, type TestApp } from "./testing.ts";

const script = (name: string) => new URL(name, import.meta.url).pathname;
const env = { PATH: process.env.PATH, ADDRESS, DATA: files.data, CERT: files.cert, KEY: files.key };
const client = new Client();
let running: ChildProcess | undefined;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const start = () =>
  new Promise<void>((ready, failed) => {
    running = spawn(process.execPath, [script("main.ts")], { env: { ...env, PORT: `${client.port}` }, stdio: ["ignore", "pipe", "inherit"] });
    running.stdout!.on("data", (said) => `${said}`.includes("FamilyID is ready") && ready());
    running.on("exit", (code) => failed(new Error(`main.ts stopped with ${code}`)));
  });

const kill = () =>
  new Promise<void>((gone) => {
    if (!running) return gone();
    running.removeAllListeners("exit").on("exit", () => gone());
    running.kill("SIGKILL");
  });

type Result = { ok: boolean; said: string };
const familyidWith = (settings: typeof env, ...words: string[]) =>
  new Promise<Result>((done) =>
    execFile(process.execPath, [script("commands.ts"), ...words], { env: settings }, (error, out, problem) => done({ ok: !error, said: out + problem })),
  );
const familyid = (...words: string[]) => familyidWith(env, ...words);
const find = ({ said }: Result, what: string) => said.match(new RegExp(`${what}: (\\S+)`))![1]!;

before(async () => {
  client.port = await freePort();
  await start();
});
after(kill);

test("commands work while FamilyID runs, and people and keys survive a crash", async () => {
  const password = find(await familyid("person", "add", "Dana"), "Password");
  const added = await familyid("app", "add", "Films", "https://films.test/back");
  const films: TestApp = { id: find(added, "ID"), secret: find(added, "secret"), callback: "https://films.test/back" };
  assert.equal((await familyid("access", "give", "dana", "films", "viewer")).said, "dana can open Films as viewer.\n");

  const tab = new Tab(client);
  const before = (await client.trade(tab, codeIn(await tab.signIn(films, "dana", password)), films)).id_token;
  await kill();
  await start();

  assert.equal(await tab.isSignedIn(films), true);
  const again = new Tab(client);
  const after = (await client.trade(again, codeIn(await again.signIn(films, "dana", password)), films)).id_token;
  assert.equal(inside(after).sub, inside(before).sub);
  // An app that kept a token from before the crash can still check it with the keys published now.
  const { keys } = JSON.parse((await client.ask("GET", "/jwks")).body);
  const [head, body, signature] = before.split(".") as [string, string, string];
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: keys[0], format: "jwk" }), Buffer.from(signature, "base64url")));
  assert.deepEqual(Object.keys(keys[0]).sort(), ["alg", "e", "kid", "kty", "n", "use"], "only the public half is published");

  const changed = await familyid("access", "give", "dana", "films", "admin");
  assert.match(changed.said, /as admin, no longer as viewer\.\nNOT FINISHED: Films /);
  const renewed = await familyid("person", "new-password", "dana");
  assert.match(renewed.said, /\nNOT FINISHED: Every app /);
  assert.equal(await tab.isSignedIn(films), false);
  assert.ok(codeIn(await tab.signIn(films, "dana", find(renewed, "password"))));
  assert.match((await familyid("access", "take", "dana", "films")).said, /\nNOT FINISHED: Films /);
  assert.equal(await tab.isSignedIn(films), false);
});

test("a command that did nothing says so and fails", async () => {
  await familyid("person", "add", "alex");
  await familyid("app", "add", "Photos", "https://photos.test/back");
  await familyid("app", "add", "Music", "https://music.test/back");
  await familyid("access", "give", "alex", "music", "viewer");
  const cases: [string[], RegExp][] = [
    [["access", "take", "alex", "photos"], /^alex had no access to Photos\n$/],
    [["access", "take", "alx", "photos"], /^There is nobody called alx\n$/],
    [["access", "give", "alex", "photo", "viewer"], /^There is no app called photo\n$/],
    [["person", "add", "alex", "smith"], /^Commands:/],
    [["access", "give", "alex", "music", "viewer"], /^alex can already open Music as viewer\n$/],
    [["person", "add", "ALEX"], /^There is already someone called alex\n$/],
    [["app", "add", "Plain", "http://plain.test"], /^An app's address must start with https/],
    [[], /^Commands:/],
  ];
  for (const [words, expected] of cases) {
    const result = await familyid(...words);
    assert.equal(result.ok, false, words.join(" "));
    assert.match(result.said, expected);
  }
});

test("a command in the wrong place doesn't start a second family", async () => {
  const elsewhere = join(dir, "elsewhere.db");
  const result = await familyidWith({ ...env, DATA: elsewhere }, "person", "add", "kim");
  assert.equal(result.ok, false);
  assert.match(result.said, /^There is no FamilyID in /);
  assert.equal(existsSync(elsewhere), false);
});

test("a new app secret works at once, and the old one doesn't", async () => {
  const old = find(await familyid("app", "add", "Books", "https://books.test/back"), "secret");
  const secret = find(await familyid("app", "new-secret", "books"), "secret");
  assert.notEqual(secret, old);
  const tab = new Tab(client);
  const status = async (using: string) => (await client.trade(tab, "x", { id: "books", secret: using, callback: "https://books.test/back" })).status;
  assert.deepEqual([await status(old), await status(secret)], [401, 400]);
});

test("a command waits while something else is writing", async () => {
  const other = new DatabaseSync(files.data);
  other.exec("BEGIN IMMEDIATE");
  const start = performance.now();
  // The other one never finishes here, so this can only end by giving up.
  const result = await familyid("person", "add", "guest");
  other.close();
  assert.deepEqual([result.said, performance.now() - start > 4_500], ["database is locked\n", true]);
  assert.equal((await familyid("person", "add", "guest")).ok, true);
});

// Opens the family when it is told to, and adds one person.
const OPENER = `
  import { Family } from ${JSON.stringify(script("family.ts"))};
  const [file, name] = process.argv.slice(1);
  console.log("ready");
  process.stdin.once("data", async () => {
    console.log("opening");
    const family = new Family(file, "${ADDRESS}");
    const keys = family.setting("keys", () => crypto.randomUUID());
    const { id } = await family.addPerson(name);
    console.log(JSON.stringify({ name, keys, id }));
    process.exit();
  });
`;

test("eight programs can open the same new or restored family at the same moment", async () => {
  for (const kind of ["new", "also-new", "restored"]) {
    const file = join(dir, `${kind}.db`);
    if (kind === "restored") new Family(file, ADDRESS).close();
    const programs = Array.from({ length: 8 }, (_, i) => {
      const program = spawn(process.execPath, ["--input-type=module", "-e", OPENER, file, `person-${i}`]);
      const problem = program.stderr.toArray().then((parts) => parts.join("").match(/^Error: .*/m)?.[0]);
      return { program, problem, lines: createInterface(program.stdout)[Symbol.asyncIterator]() };
    });
    const next = () => Promise.all(programs.map(async ({ lines }) => (await lines.next()).value as string));

    await next();
    // Someone else is busy with the file, so all eight have to wait, also on a machine that runs them one by one.
    // Like a copy made with SQLite's own tools, the file isn't in WAL mode yet.
    const other = new DatabaseSync(file);
    other.exec("PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE");
    for (const { program } of programs) program.stdin.write("go");
    await next();
    // They are about to open it. A shorter time can't make this test fail, only less strict.
    await sleep(300);
    other.close();

    const answers = await next();
    assert.deepEqual((await Promise.all(programs.map(({ problem }) => problem))).filter(Boolean), []);
    const added = answers.map((line) => JSON.parse(line) as { name: string; keys: string; id: string });
    assert.equal(new Set(added.map(({ keys }) => keys)).size, 1, "they share one set of keys");
    const family = new Family(file, ADDRESS);
    for (const { name, id } of added) assert.equal(family.personNamed(name)?.id, id);
    family.close();
  }
});

test("waiting for a new family ends, and only a lock is worth waiting for", async () => {
  const locked = join(dir, "locked.db");
  const other = new DatabaseSync(locked);
  other.exec("BEGIN IMMEDIATE");
  const broken = join(dir, "broken.db");
  writeFileSync(broken, "This is no database. ".repeat(100));
  const timed = async (file: string) => {
    const start = performance.now();
    const { said } = await familyidWith({ ...env, DATA: file }, "person", "add", "kim");
    return [said, performance.now() - start > 4_500];
  };
  const results = [await timed(locked), await timed(broken)];
  other.close();
  assert.deepEqual(results, [["database is locked\n", true], ["file is not a database\n", false]]);
});
