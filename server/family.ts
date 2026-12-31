// Everything FamilyID stores: people, apps, who may open what, and open sign-ins. All SQL is in this file.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, openSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fingerprint, hash, newPassword, newSecret } from "./passwords.ts";

export type Person = { id: string; name: string; password: string };
export type App = { id: string; name: string; secret: string; callback: string };
export type Entry = { payload: string; consumed: number | null };

const TABLES = `
  CREATE TABLE IF NOT EXISTS setting (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS person (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS app (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    secret TEXT NOT NULL,
    callback TEXT NOT NULL CHECK (callback LIKE 'https://%')
  ) STRICT;
  CREATE TABLE IF NOT EXISTS access (
    person TEXT NOT NULL REFERENCES person,
    app TEXT NOT NULL REFERENCES app,
    role TEXT NOT NULL,
    PRIMARY KEY (person, app)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS record (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    payload TEXT NOT NULL,
    expires INTEGER NOT NULL,
    consumed INTEGER,
    uid TEXT,
    person TEXT,
    PRIMARY KEY (kind, id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS record_expires ON record (expires);
  CREATE INDEX IF NOT EXISTS record_uid ON record (uid);
  CREATE INDEX IF NOT EXISTS record_person ON record (person);
`;

// The same name can be typed in two ways that look alike. This makes them one.
const plain = (name: string) => name.normalize("NFKC").trim().toLowerCase();

// A sign-in stores a few records. Without a limit, anyone could fill the disk just by visiting.
const MAX_RECORDS = 5_000;

// How long a program waits while another one is writing.
const WAIT_MS = 5_000;
const SQLITE_BUSY = 5;

// SQLite's own waiting (busy_timeout) doesn't cover this step: while a file switches to WAL, it gives up at once.
function switchToWal(db: DatabaseSync) {
  const end = performance.now() + WAIT_MS;
  while (true) {
    try {
      return db.exec("PRAGMA journal_mode = WAL");
    } catch (error) {
      const locked = ((error as { errcode?: number }).errcode! & 0xff) === SQLITE_BUSY;
      if (!locked || performance.now() > end) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

// SQLite's helper files come and go. Another program that closes may remove one at this very moment.
function protect(file: string) {
  try {
    chmodSync(file, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

export class Family {
  readonly home: URL;
  private readonly db: DatabaseSync;

  constructor(file: string, address: string) {
    this.home = URL.parse(address) ?? new URL("none:");
    if (this.home.protocol !== "https:" || this.home.href !== `${this.home.origin}/`)
      throw new Error("ADDRESS must be FamilyID's own https address, such as https://id.example.org");
    // Only this user may read the data, also when it is a copy that was put back. SQLite gives new helper files the same rights.
    closeSync(openSync(file, "a", 0o600));
    for (const end of ["", "-wal", "-shm"]) protect(file + end);
    this.db = new DatabaseSync(file);
    switchToWal(this.db);
    this.db.exec(`PRAGMA busy_timeout = ${WAIT_MS}`);
    this.db.exec(TABLES);
    for (const { callback } of this.all<App>("SELECT * FROM app")) this.checkCallback(callback);
  }

  private one<T>(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).get(...values) as T | undefined;
  }
  private all<T>(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).all(...values) as T[];
  }
  private run(sql: string, ...values: SQLInputValue[]) {
    return Number(this.db.prepare(sql).run(...values).changes);
  }

  close() {
    this.db.close();
  }

  // Made once and then kept, such as the signing keys.
  setting<T>(name: string, make: () => T): T {
    const kept = () => this.one<{ value: string }>("SELECT value FROM setting WHERE name = ?", name)?.value;
    if (!kept()) this.run("INSERT INTO setting VALUES (?, ?) ON CONFLICT DO NOTHING", name, JSON.stringify(make()));
    return JSON.parse(kept()!);
  }

  // ---------- people ----------

  person(id: string) {
    return this.one<Person>("SELECT * FROM person WHERE id = ?", id);
  }

  personNamed(name: string) {
    return this.one<Person>("SELECT * FROM person WHERE name = ?", plain(name));
  }

  // The ID is never changed or reused. Names are only for display and for signing in.
  async addPerson(name: string) {
    if (!plain(name)) throw new Error("A person needs a name");
    if (this.personNamed(name)) throw new Error(`There is already someone called ${plain(name)}`);
    const person = { id: randomUUID(), name: plain(name), password: newPassword() };
    this.run("INSERT INTO person VALUES (?, ?, ?)", person.id, person.name, await hash(person.password));
    return person;
  }

  async newPassword(person: Person) {
    const password = newPassword();
    this.run("UPDATE person SET password = ? WHERE id = ?", await hash(password), person.id);
    return password;
  }

  // Changes with every new password. A session keeps the mark it was made with, and is worthless once they differ.
  passwordMark(personId: string) {
    const person = this.person(personId);
    return person && fingerprint(person.password);
  }

  // ---------- apps ----------

  app(id: string) {
    return this.one<App>("SELECT * FROM app WHERE id = ?", id);
  }

  addApp(name: string, address: string) {
    const callback = this.checkCallback(address);
    if (!/^[a-z0-9-]+$/i.test(name)) throw new Error("An app's name can have the letters a to z, numbers and -");
    const app = { id: name.toLowerCase(), secret: newSecret() };
    if (this.app(app.id)) throw new Error(`There is already an app called ${name}`);
    this.run("INSERT INTO app VALUES (?, ?, ?, ?)", app.id, name, fingerprint(app.secret), callback);
    return app;
  }

  newSecret(app: App) {
    const secret = newSecret();
    this.run("UPDATE app SET secret = ? WHERE id = ?", fingerprint(secret), app.id);
    return secret;
  }

  private checkCallback(address: string) {
    const url = URL.parse(address);
    if (url?.protocol !== "https:") throw new Error("An app's address must start with https://");
    if (url.hash) throw new Error("An app's address can't have a #");
    // Browsers send cookies to every port of a name, so an app there would receive FamilyID's.
    if (url.hostname === this.home.hostname)
      throw new Error(`FamilyID needs a name that nothing else uses, but ${url.origin} is on ${this.home.hostname} too`);
    return url.href;
  }

  // ---------- access ----------

  role(personId: string, appId: string) {
    return this.one<{ role: string }>("SELECT role FROM access WHERE person = ? AND app = ?", personId, appId)?.role;
  }

  give(person: Person, app: App, role: string) {
    if (!/^[\w-]+$/.test(role)) throw new Error("A role can have letters, numbers, - and _");
    this.run("INSERT INTO access VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", person.id, app.id, role);
  }

  // Says whether there was anything to take.
  take(person: Person, app: App) {
    return this.run("DELETE FROM access WHERE person = ? AND app = ?", person.id, app.id) > 0;
  }

  // ---------- open sign-ins, sessions, codes and tokens ----------

  // The library refuses records that have expired.
  record(kind: string, id: string) {
    return this.one<Entry>("SELECT payload, consumed FROM record WHERE kind = ? AND id = ?", kind, id);
  }

  recordWithUid(kind: string, uid: string) {
    return this.one<Entry>("SELECT payload, consumed FROM record WHERE kind = ? AND uid = ?", kind, uid);
  }

  saveRecord(kind: string, id: string, payload: { uid?: string; accountId?: string }, seconds: number) {
    const person = payload.accountId ?? null;
    this.run(
      `INSERT INTO record (kind, id, payload, expires, uid, person) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET payload = excluded.payload, expires = excluded.expires, uid = excluded.uid, person = excluded.person`,
      kind, id, JSON.stringify(payload), now() + seconds, payload.uid ?? null, person,
    );
    // The oldest go first. Everyone who isn't signed in shares one limit, so they can't push out anyone who is.
    this.run(
      `DELETE FROM record WHERE person IS ?1 AND rowid <=
         (SELECT rowid FROM record WHERE person IS ?1 ORDER BY rowid DESC LIMIT 1 OFFSET ?2)`,
      person, MAX_RECORDS,
    );
  }

  // Checking and marking is one step, so of two that come together only one succeeds.
  useRecord(kind: string, id: string) {
    return this.run("UPDATE record SET consumed = ? WHERE kind = ? AND id = ? AND consumed IS NULL", now(), kind, id) > 0;
  }

  deleteRecord(kind: string, id: string) {
    this.run("DELETE FROM record WHERE kind = ? AND id = ?", kind, id);
  }

  deleteExpired() {
    this.run("DELETE FROM record WHERE expires <= ?", now());
  }
}
