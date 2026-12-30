// The commands of whoever runs the server. Anyone who can run these can already read all the family's data.
import { existsSync } from "node:fs";
import { Family } from "./family.ts";

const { ADDRESS = "", DATA = "family.db" } = process.env;

const notFinished = (app: string) =>
  `NOT FINISHED: ${app} may still have an open session with the old access. End it in the app itself.`;

const COMMANDS: Record<string, { needs: string[]; run: (family: Family, ...words: string[]) => string | Promise<string> }> = {
  "person add": {
    needs: ["name"],
    async run(family, name) {
      const person = await family.addPerson(name!);
      return `Added ${person.name}.\nPassword: ${person.password}\nIt isn't shown again.`;
    },
  },
  "person new-password": {
    needs: ["name"],
    async run(family, name) {
      const password = await family.newPassword(personIn(family, name!));
      return `New password: ${password}\nIt isn't shown again. Every FamilyID session of ${name} has ended.\n${notFinished("Every app")}`;
    },
  },
  "app add": {
    needs: ["name", "https address"],
    run(family, name, address) {
      const app = family.addApp(name!, address!);
      return `Client ID: ${app.id}\nClient secret: ${app.secret}\nIt isn't shown again.`;
    },
  },
  "app new-secret": {
    needs: ["app"],
    run(family, name) {
      return `Client secret: ${family.newSecret(appIn(family, name!))}\nIt isn't shown again. The old one no longer works.`;
    },
  },
  "access give": {
    needs: ["person", "app", "role"],
    run(family, name, appName, role) {
      const person = personIn(family, name!);
      const app = appIn(family, appName!);
      const before = family.role(person.id, app.id);
      if (before === role) throw new Error(`${person.name} can already open ${app.name} as ${role}`);
      family.give(person, app, role!);
      const done = `${person.name} can open ${app.name} as ${role}`;
      return before ? `${done}, no longer as ${before}.\n${notFinished(app.name)}` : `${done}.`;
    },
  },
  "access take": {
    needs: ["person", "app"],
    run(family, name, appName) {
      const person = personIn(family, name!);
      const app = appIn(family, appName!);
      if (!family.take(person, app)) throw new Error(`${person.name} had no access to ${app.name}`);
      return `${person.name} can't open ${app.name} through FamilyID any more.\n${notFinished(app.name)}`;
    },
  },
};

function personIn(family: Family, name: string) {
  const person = family.personNamed(name);
  if (!person) throw new Error(`There is nobody called ${name}`);
  return person;
}

function appIn(family: Family, name: string) {
  const app = family.app(name.toLowerCase());
  if (!app) throw new Error(`There is no app called ${name}`);
  return app;
}

const usage = () =>
  Object.entries(COMMANDS).map(([name, { needs }]) => `  ${name} ${needs.map((need) => `<${need}>`).join(" ")}`).join("\n");

const [first, second, ...words] = process.argv.slice(2);
const command = COMMANDS[`${first} ${second}`];
try {
  if (!command || words.length !== command.needs.length) throw new Error(`Commands:\n${usage()}`);
  if (!existsSync(DATA)) throw new Error(`There is no FamilyID in ${DATA}. Set DATA to its file. Starting FamilyID creates it.`);
  console.log(await command.run(new Family(DATA, ADDRESS), ...words));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
