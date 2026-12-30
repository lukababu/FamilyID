// Starts FamilyID. See README.md for the settings.
import { Family } from "./family.ts";
import { httpsServer } from "./https.ts";
import { familyServer } from "./server.ts";

const { ADDRESS = "", DATA = "family.db", CERT = "cert.pem", KEY = "key.pem", PORT = "8443" } = process.env;

const { handle } = familyServer(new Family(DATA, ADDRESS));
httpsServer({ cert: CERT, key: KEY }, handle).listen(Number(PORT), () => console.log(`FamilyID is ready at ${ADDRESS}`));
