// What the tests share: a throwaway certificate and a small browser that also plays the app.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

export const ADDRESS = "https://id.test:8443";
export const dir = mkdtempSync(join(tmpdir(), "familyid-"));
export const files = { data: join(dir, "family.db"), cert: join(dir, "cert.pem"), key: join(dir, "key.pem") };
after(() => rmSync(dir, { recursive: true, force: true }));

export const makeCertificate = () =>
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=id.test",
    "-addext", "subjectAltName=DNS:id.test", "-keyout", files.key, "-out", files.cert,
  ], { stdio: "ignore" });
makeCertificate();
const ca = readFileSync(files.cert);

export type TestApp = { id: string; secret: string; callback: string };
export type Answer = { status: number; headers: IncomingHttpHeaders; to: string; cookies: string[]; body: string; path: string };
type Fields = Record<string, string | undefined>;

export const form = (fields: Fields) =>
  new URLSearchParams(Object.entries(fields).filter((field): field is [string, string] => field[1] !== undefined)).toString();

export class Client {
  port = 0;

  ask(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
    return new Promise<Answer>((resolve, reject) => {
      const type = body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded", "content-length": `${Buffer.byteLength(body)}` };
      const options = { host: "127.0.0.1", port: this.port, servername: "id.test", ca, method, path, headers: { host: "id.test:8443", ...type, ...headers } };
      const sent = request(options, async (res) => {
        const chunks = await res.toArray();
        resolve({
          status: res.statusCode!, headers: res.headers, to: res.headers.location ?? "", path,
          cookies: res.headers["set-cookie"] ?? [], body: Buffer.concat(chunks).toString(),
        });
      });
      sent.on("error", reject);
      sent.end(body);
    });
  }

  // What the app does with a code.
  async trade(tab: Tab, code: string, app: TestApp, changes: Fields = {}) {
    const answer = await this.ask("POST", "/token", { authorization: `Basic ${btoa(`${app.id}:${app.secret}`)}` }, form({
      grant_type: "authorization_code", redirect_uri: app.callback, code, code_verifier: tab.proof, ...changes,
    }));
    return { status: answer.status, ...JSON.parse(answer.body) } as {
      status: number; error?: string; id_token: string; access_token: string;
    };
  }

  whoIs(token: string) {
    return this.ask("GET", "/me", { authorization: `Bearer ${token}` });
  }
}

export class Tab {
  readonly cookies = new Map<string, string>();
  readonly received: string[] = [];
  readonly proof = randomUUID() + randomUUID();
  private readonly client: Client;

  constructor(client: Client) {
    this.client = client;
  }

  // One request, without following where it leads.
  async step(method: string, path: string, body?: string) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const answer = await this.client.ask(method, path, { accept: "text/html", cookie }, body);
    for (const line of answer.cookies) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/) as unknown as [string, string, string];
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
      if (value) this.received.push(line);
    }
    return answer;
  }

  // Like a browser: follows redirects, and stops where FamilyID sends it to an app.
  async go(method: string, path: string, body?: string) {
    let answer = await this.step(method, path, body);
    while (answer.to) {
      const next = new URL(answer.to, ADDRESS);
      if (next.origin !== ADDRESS) break;
      answer = await this.step("GET", next.pathname + next.search);
    }
    return answer;
  }

  open(app: TestApp, changes: Fields = {}) {
    return this.go("GET", `/auth?${form({
      client_id: app.id, redirect_uri: app.callback, response_type: "code", scope: "openid profile roles", state: "s",
      code_challenge: createHash("sha256").update(this.proof).digest("base64url"), code_challenge_method: "S256", ...changes,
    })}`);
  }

  async signIn(app: TestApp, name: string, password: string) {
    const { path } = await this.open(app);
    return this.go("POST", path, form({ name, password }));
  }

  // Whether an app gets a code without this person typing anything.
  async isSignedIn(app: TestApp) {
    return codeIn(await this.open(app, { prompt: "none" })) !== "";
  }
}

export const inApp = (answer: Answer, field: string) => (answer.to && new URL(answer.to, ADDRESS).searchParams.get(field)) || "";
export const codeIn = (answer: Answer) => inApp(answer, "code");
export const inside = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
