# FamilyID

One place where a head of household creates a family, connects its members, and manages everyone's access to the apps the family self-hosts. A spouse can manage the children too, and a child can take over their own account when old enough.

Each family has its own instance, self-hosted or on a hosted service. A member can move out to an instance of their own, and connected families can use each other's apps. The family that owns an app controls who may use it.

**Stage:** first code. One family can run a FamilyID and sign in to its apps. **It isn't safe for a real family yet:** [what is missing](plans/smallest-familyid.md#what-is-missing).

## Plans

- [Software factory](plans/software-factory.md): how issues become verified pull requests, and how we attack our own instances. Approved, being built.
- [The smallest FamilyID](plans/smallest-familyid.md): the first real code. One person signs in to Jellyfin.

## Run it

You need Node 26, a host name that nothing else uses, and a certificate for it.

```
npm ci --ignore-scripts --omit=dev
export ADDRESS=https://id.example.org DATA=/path/to/family.db
CERT=/path/to/cert.pem KEY=/path/to/key.pem PORT=443 node server/main.ts
```

`ADDRESS` is what people see in their browser, and it can't change later. In a second terminal with the same `ADDRESS` and `DATA`:

```
node server/commands.ts person add dana
node server/commands.ts app add Films https://films.example.org/callback
node server/commands.ts access give dana films viewer
```

`node server/commands.ts` lists all commands. In the app, enter `ADDRESS` as the OpenID Connect address, with the client ID and secret that `app add` printed. The app has to support PKCE, and should tell people apart by the `sub` claim, never by name.

## Rules

- [Design principles](PRINCIPLES.md): how we settle tradeoffs.
- [Written in blood](WRITTEN-IN-BLOOD.md): what must never happen again.

## Tests

`npm test` runs the server's tests. `npm run break` removes each of its protections, one at a time, and expects a test to fail. Both run on every PR.

## Test stand

Real servers in a sealed Docker network, with made-up people. All of it runs on every PR.

- `trials/run.sh one-family`: a family runs FamilyID the way [Run it](#run-it) says, and signs in to a real Jellyfin.
- `trials/run.sh moving-out` and `trials/run.sh same-person`: two families and a Jellyfin, including the attacks we know. Keycloak plays the sign-in servers until FamilyID can connect families.
- `conformance/run.sh`: the OpenID Foundation's sign-in tests, our own checks for what they miss, and faults that must be noticed. It tests FamilyID, and Keycloak to show that the tests work on more than our own server.

Most of the official tests don't send the proof (PKCE) that FamilyID demands from every app. Only for them it isn't demanded, and the same run shows that the real server still demands it.

## Research notes

| # | Question | Answer so far |
|---|---|---|
| 1 | [Can we reuse an open authentication protocol?](research/01-protocols.md) | Yes for sign-in: OIDC. No protocol covers the family part on its own. |
| 2 | [Can existing protocols connect families to each other?](research/02-federation.md) | Partly. OIDC covers sign-in between families. Roles, connections and moving out are ours to build. |
| 3 | [Reuse, extend, or write our own protocol?](research/03-feasibility.md) | Feasible. Keep OIDC for authentication and add a small family protocol between FamilyID servers. |
| 4 | [Can someone move out and keep their account?](research/04-moving-out-trial.md) | Yes, tested with Jellyfin. Apps must match people by permanent ID, not by username. |
| 5 | [When someone moves out, how do we know it's the same person?](research/05-same-person.md) | They sign in at both servers in one sitting, then someone in the family confirms it. |
| 6 | [What should FamilyID's sign-in run on?](research/06-sign-in-server.md) | A certified OpenID Connect library inside our own server. Keycloak is the runner-up. |
| 7 | [Should it be written in Elixir?](research/07-elixir-and-speed.md) | No, TypeScript. Both passed every test. |

## Decisions

Made:

- The project is called FamilyID.
- A hosted version will be offered, so non-experts don't have to run a server.
- A head of household approves an adult's move to another server. Any one guardian approves a child's.
- If someone's own server is lost, the old family can let them back in to its apps.
- HTTPS only, for FamilyID, every app and every connected family's server.
- FamilyID is written in TypeScript.

Where the research points:

- Use OIDC for sign-in, and don't invent a login protocol.
- Build the sign-in server on a certified library, oidc-provider. Passwords, passkeys, recovery and sessions are then our code, and always red. [Compared](research/06-sign-in-server.md).
- FamilyID owns the family model: who is in the family, who looks after whom, and who may use what.
- Each app trusts only the FamilyID of the family that owns it. Visitors sign in through their own. [Tested](research/04-moving-out-trial.md).
- Apps recognize people by a permanent ID, never by username.
- Jellyfin is the test app, used as it is. Contributing to it is not a goal yet.

## Open questions

1. What exactly happens when a child takes over their account, app by app?
2. Can the head of household see a spouse's or an older child's data, or only manage their access?
3. What happens on separation, death, or when the head of household loses access?
4. Can a child have guardians on two instances?
