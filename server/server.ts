// FamilyID's sign-in server. oidc-provider does the protocol. This file connects it to the family.
import { generateKeyPairSync, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, RequestListener } from "node:http";
import Provider, { type Configuration, type JWKS } from "oidc-provider";
import { now, type Family } from "./family.ts";
import { page, signInPage, signOutLink, text } from "./pages.ts";
import { Busy, fingerprint, passwordFits } from "./passwords.ts";
import { passwordUnchanged, storeFor } from "./store.ts";

type Context = Parameters<Parameters<Provider["use"]>[0]>[0];

const DAY = 86_400;
const SIGN_IN_SECONDS = 600;
const MAX_URL = 4_000;
const MAX_FORM = 10_000;

// Two of the library's pages send themselves on with a script. It adds the script's fingerprint, but only to a `script-src`.
const HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'none'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
};

// Browsers don't let another site or app set a cookie whose name starts with __Host-.
const SESSION_COOKIE = "__Host-session";
const startCookie = (uid: string) => `__Host-start-${uid}`;
const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", signed: true } as const;

const newKeys = (): JWKS => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { keys: [{ ...privateKey.export({ format: "jwk" }), alg: "RS256", use: "sig", kid: randomUUID() }] } as JWKS;
};

function settings(family: Family): Configuration {
  return {
    adapter: storeFor(family),
    jwks: family.setting("keys", newKeys),
    cookies: {
      names: { session: SESSION_COOKIE },
      keys: family.setting("cookies", () => [randomBytes(32).toString("base64url")]),
      long: COOKIE,
      short: COOKIE,
    },
    features: {
      devInteractions: { enabled: false },
      dPoP: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      resourceIndicators: { enabled: false },
      rpInitiatedLogout: {
        logoutSource(ctx, form) {
          const button = `<button form="op.logoutForm" name="logout" value="yes">Sign out of FamilyID</button>`;
          ctx.body = page("Sign out?", `${form}<p>${button}</p><p>Apps you opened may stay signed in. Sign out there too.</p>`);
        },
        postLogoutSuccessSource(ctx) {
          ctx.body = page("You're signed out", "<p>Apps you opened may still be signed in.</p>");
        },
      },
    },
    responseTypes: ["code"],
    clientAuthMethods: ["client_secret_basic", "client_secret_post"],
    pkce: { required: () => true },
    scopes: ["openid", "profile", "roles"],
    claims: { openid: ["sub"], profile: ["name", "preferred_username"], roles: ["roles"] },
    // Only FamilyID's own clock counts, so nothing gets extra time.
    clockTolerance: 0,
    ttl: {
      // Counted from the moment of signing in. The library's own way starts again at every visit.
      Session: (_ctx, { loginTs }) => (loginTs ? Math.max(1, loginTs + DAY - now()) : SIGN_IN_SECONDS),
      Grant: DAY,
      Interaction: SIGN_IN_SECONDS,
      AccessToken: 600,
      IdToken: 600,
      AuthorizationCode: 60,
    },
    interactions: {
      url(ctx, { uid }) {
        ctx.cookies.set(startCookie(uid), "1", { ...COOKIE, path: "/", maxAge: SIGN_IN_SECONDS * 1000 });
        return `/sign-in/${uid}`;
      },
    },
    // Nobody is asked whether an app may know them, because the family chose the app.
    // Without access there is no grant, and without a grant nothing is given out.
    async loadExistingGrant(ctx) {
      const { client, provider, session, params } = ctx.oidc;
      if (!client || !session?.accountId) return undefined;
      if (!passwordUnchanged(family, session)) return undefined;
      if (!family.role(session.accountId, client.clientId)) return undefined;
      const grant = new provider.Grant({ clientId: client.clientId, accountId: session.accountId });
      grant.addOIDCScope(String(params?.scope));
      await grant.save();
      return grant;
    },
    // `source` is the code or token an app came with. Access is looked up again each time.
    async findAccount(_ctx, id, source) {
      const person = family.person(id);
      const role = source?.clientId && family.role(id, source.clientId);
      if (!person || (source && !role)) return undefined;
      const claims = { sub: id, name: person.name, preferred_username: person.name, roles: role ? [role] : [] };
      return { accountId: id, claims: () => claims };
    },
    renderError(ctx, out) {
      ctx.type = "html";
      ctx.body = page("That didn't work", `<p>${text(out.error)}: ${text(out.error_description)}</p>`);
    },
  };
}

// `changes` is for the test stand. The real start script never passes any.
export function familyServer(family: Family, changes: Partial<Configuration> = {}) {
  const provider = new Provider(family.home.origin, { ...settings(family), ...changes });

  // Only a fingerprint of an app's secret is stored, so what the app sends is fingerprinted before comparing.
  provider.Client.prototype.compareClientSecret = function (given: string) {
    return timingSafeEqual(Buffer.from(fingerprint(given)), Buffer.from(this.clientSecret!));
  };
  provider.on("server_error", (_ctx, error) => console.error("Something went wrong in FamilyID.", error));
  provider.use(async (ctx, next) => {
    ctx.set(HEADERS);
    const uid = ctx.path.match(/^\/sign-in\/([\w-]+)$/)?.[1];
    if (uid) return signIn(family, provider, ctx, uid);
    // The last step of a sign-in. The library goes by its own cookie, which another app could have planted.
    const finishing = /^\/auth\/./i.test(ctx.path) && ctx.cookies.get(provider.cookieName("resume"));
    if (finishing && !ctx.cookies.get(startCookie(finishing))) return show(ctx, 400, startAgain);
    return next();
  });

  setInterval(() => {
    try {
      family.deleteExpired();
    } catch (error) {
      console.error("Couldn't delete expired records. Trying again in a minute.", error);
    }
  }, 60_000).unref();
  return { provider, handle: guard(family, provider.callback()) };
}

const show = (ctx: Context, status: number, body: string) => {
  ctx.status = status;
  ctx.type = "html";
  ctx.body = body;
};

const startAgain = page(
  "Start again",
  "<p>This sign-in has expired or was started in another browser. Go back to the app and try again.</p>",
);

// The page where people type their name and password.
async function signIn(family: Family, provider: Provider, ctx: Context, uid: string) {
  // Both cookies must belong to this page. Another app could have planted the library's own cookie, but not ours.
  const asked = await provider.interactionDetails(ctx.req, ctx.res).catch(() => undefined);
  const app = asked && family.app(String(asked.params.client_id));
  if (asked?.uid !== uid || !ctx.cookies.get(startCookie(uid)) || !app) return show(ctx, 400, startAgain);

  const signedIn = asked.session?.accountId;
  if (asked.prompt.name !== "login") {
    if (signedIn && family.role(signedIn, app.id))
      return show(ctx, 400, page("That didn't work", `<p>${text(app.name)} asked for something FamilyID doesn't offer.</p>`));
    return show(ctx, 403, page(`You can't open ${app.name}`, `<p>Ask a head of household to give you access.</p>${signOutLink}`));
  }
  if (ctx.method !== "POST") return show(ctx, 200, signInPage(uid, app.name));

  const fields = await readForm(ctx.req).catch(() => undefined);
  if (!fields) return show(ctx, 413, signInPage(uid, app.name, "That was too long"));
  const person = family.personNamed(fields.get("name") ?? "");
  try {
    if (!(await passwordFits(person?.password, fields.get("password") ?? "")) || !person)
      return show(ctx, 200, signInPage(uid, app.name, "Wrong name or password"));
  } catch (error) {
    if (error instanceof Busy) return show(ctx, 503, signInPage(uid, app.name, "FamilyID is busy. Try again in a moment."));
    throw error;
  }
  if (signedIn && signedIn !== person.id)
    return show(ctx, 409, page("Someone else is signed in here", `<p>Sign out first, then open ${text(app.name)} again.</p>${signOutLink}`));

  // The mark is of the password that was just checked, which may have been changed since.
  const login = { accountId: person.id, amr: [fingerprint(person.password)], remember: false };
  await provider.interactionFinished(ctx.req, ctx.res, { login });
  ctx.respond = false;
}

// Runs before the library sees a request.
const guard = (family: Family, answer: RequestListener): RequestListener => (req, res) => {
  const refuse = (status: number) => void res.writeHead(status, HEADERS).end();
  // FamilyID's address comes from its settings. Nothing in a request may change it.
  req.headers.host = family.home.host;
  if (!req.url?.startsWith("/") || req.url.startsWith("//")) return refuse(400);
  // Every visit to /auth is stored for a while, so it can't be long.
  if (req.url.length > MAX_URL) return refuse(414);
  if (req.method !== "POST" || req.url.split("?")[0] !== "/auth") return answer(req, res);
  // Apps may also send people here with a form. As a plain visit it brings our cookies, which a form from elsewhere doesn't.
  readForm(req).then(
    (fields) => res.writeHead(303, { ...HEADERS, location: `/auth?${fields}` }).end(),
    () => refuse(413),
  );
};

async function readForm(req: IncomingMessage) {
  let body = "";
  for await (const part of req.setEncoding("utf8")) {
    body += part;
    if (body.length > MAX_FORM) throw new Error("Too long");
  }
  return new URLSearchParams(body);
}
