// FamilyID with three things that only tests may have: a control port, rules that can be broken,
// and no demand for the app's proof (PKCE), because most official tests don't send it.
// They are all in this file and none in server/, so no setting of the real server can turn them on.
import { createServer } from "node:http";
import { Family } from "../server/family.ts";
import { httpsServer } from "../server/https.ts";
import { familyServer } from "../server/server.ts";

const { ADDRESS, DATA, CERT, KEY, LAB_PASSWORD } = process.env;
const family = new Family(DATA, ADDRESS);
const { provider, handle } = familyServer(family, { pkce: { required: () => false } });
httpsServer({ cert: CERT, key: KEY }, handle).listen(8443);

const app = provider.Client.prototype;
const { redirectUriAllowed, compareClientSecret } = app;
const repair = () => void Object.assign(app, { redirectUriAllowed, compareClientSecret });
const faults = {
  "any address": () => (app.redirectUriAllowed = () => true),
  "any secret": () => (app.compareClientSecret = () => true),
};

const orders = {
  person: ({ name }) => family.addPerson(name),
  app({ name, callback, person }) {
    const added = family.addApp(name, callback);
    family.give(family.personNamed(person), family.app(added.id), "family");
    return added;
  },
  break: ({ name }) => void faults[name](),
  repair,
};

createServer(async (req, res) => {
  if (req.headers.authorization !== LAB_PASSWORD) return res.writeHead(401).end();
  try {
    const order = JSON.parse(Buffer.concat(await req.toArray()).toString());
    res.end(JSON.stringify((await orders[req.url.slice(1)](order)) ?? {}));
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
}).listen(9000);
