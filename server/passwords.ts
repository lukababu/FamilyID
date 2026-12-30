import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

// ---------- made by us, so nobody can guess them ----------

const LETTERS = "0123456789abcdefghjkmnpqrstvwxyz";

// 20 letters of 5 bits each: 100 bits. People don't choose their own yet, so there is no limit on guesses yet.
export const newPassword = () =>
  [...randomBytes(20)].map((byte) => LETTERS[byte % 32]).join("").replace(/.{5}(?=.)/g, "$&-");

export const newSecret = () => randomBytes(32).toString("base64url");

// Enough for long random values, such as an app's secret. Passwords need `hash`.
export const fingerprint = (value: string) => createHash("sha256").update(value).digest("base64url");

// ---------- storing and checking ----------

const MEMORY_KB = 19456;
const PASSES = 2;
const AT_ONCE = 2;
const MAX_WAITING = 50;

export class Busy extends Error {}

// Node signs tokens in the same queue as this slow work. Two at a time leaves room for people who are signed in.
let free = AT_ONCE;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>) {
  if (free > 0) free--;
  else if (waiting.length >= MAX_WAITING) throw new Busy("Too many passwords to check");
  else await new Promise<void>((start) => waiting.push(start));
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}

const slowHash = promisify(argon2);

// The cost is stored with the result, so it can go up later without locking anyone out.
export async function hash(password: string, salt = randomBytes(16), memory = MEMORY_KB, passes = PASSES) {
  const result = await inTurn(() =>
    slowHash("argon2id", { message: password, nonce: salt, parallelism: 1, tagLength: 32, memory, passes }),
  );
  return [memory, passes, salt.toString("base64url"), result.toString("base64url")].join(".");
}

const NOBODY = [MEMORY_KB, PASSES, randomBytes(16).toString("base64url"), randomBytes(32).toString("base64url")].join(".");

// `stored` is missing when nobody has the name. That takes as long as a wrong password, so it doesn't show who exists.
export async function passwordFits(stored: string | undefined, password: string) {
  const [memory, passes, salt] = (stored ?? NOBODY).split(".") as [string, string, string];
  const given = await hash(password, Buffer.from(salt, "base64url"), Number(memory), Number(passes));
  return timingSafeEqual(Buffer.from(given), Buffer.from(stored ?? NOBODY)) && stored !== undefined;
}
