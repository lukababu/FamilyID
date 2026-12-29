// Can someone move to another family's sign-in server and keep their Jellyfin account?
import {
  OAK, JELLYFIN, Browser, oak, elm, jf, jfMust, elmButton, signIn, refusal, filmsSeenBy, names, played, holds, breaks, section, people, markPlayed, root, finish,
} from "./lab.mjs";

section("1. Ordinary sign-in at Oak");
const dana = await signIn(people.dana);
const alex = await signIn(people.alex);
const sam = await signIn(people.sam);
holds("Dana, Alex and Sam get three accounts", new Set([dana.id, alex.id, sam.id]).size, 3);
holds("Dana is a Jellyfin admin, Alex and Sam aren't", [dana.admin, alex.admin, sam.admin], [true, false, false]);
holds("a wrong password is refused", await refusal({ ...people.sam, password: "wrong" }), "Invalid username or password");
await markPlayed(sam, "private");
await markPlayed(alex, "shared");
holds("Sam's history shows the private film as watched", played(await filmsSeenBy(sam)), "private");

section("2. A visitor from Elm with the same name as someone at Oak");
const visitor = await signIn(people.alexAtElm, { via: "elm" });
holds("Elm's Alex gets a separate account", visitor.id !== alex.id);
holds("the account is called alex.elm", visitor.name, "alex.elm");
holds("being an admin at Elm means nothing at Oak", visitor.admin, false);
holds("the visitor sees only the shared film", names(await filmsSeenBy(visitor)), "shared");
holds("the visitor has none of Alex's history", played(await filmsSeenBy(visitor)), "nothing");

section("3. Sam moves out to Elm");
await oak.admin(`/family/users/${people.sam.id}/federated-identity/elm`, {
  method: "POST", body: { identityProvider: "elm", userId: people.samAtElm.id, userName: "sam" },
});
const { data: credentials } = await oak.admin(`/family/users/${people.sam.id}/credentials`);
for (const c of credentials) await oak.admin(`/family/users/${people.sam.id}/credentials/${c.id}`, { method: "DELETE" });
const moved = await signIn(people.samAtElm, { via: "elm" });
holds("Sam signs in at Elm and lands in the same Jellyfin account", moved.id, sam.id);
holds("Sam's history is still there", played(await filmsSeenBy(moved)), "private");
holds("Sam's old Oak password no longer works", await refusal(people.sam), "Invalid username or password");
await oak.changeRole(people.sam.id, "family", "DELETE");
await oak.changeRole(people.sam.id, "visitor", "POST");
const limited = await signIn(people.samAtElm, { via: "elm" });
holds("Oak can cut Sam down to the shared film, same account", [limited.id === sam.id, names(await filmsSeenBy(limited))], [true, "shared"]);
await elm.admin("/family", { method: "PUT", body: { editUsernameAllowed: true } });
await elm.edit(people.samAtElm.id, { username: "dana", email: "new@elm.test" });
people.samAtElm.username = "dana";
const disguised = await signIn(people.samAtElm, { via: "elm" });
holds("renaming to \"dana\" at Elm gives Sam nothing of Dana's", [disguised.id, disguised.admin], [sam.id, false]);

section("4. Control: the same people without FamilyID's rules");
const direct = await signIn(people.alexAtElm, { provider: "elm-direct" });
breaks("if Jellyfin trusts Elm directly, Elm's Alex gets into Oak's Alex's account", direct.id, alex.id);
breaks("and becomes a Jellyfin admin there", direct.admin, true);

section("5. Usernames that change or get reused");
await oak.admin("/family", { method: "PUT", body: { editUsernameAllowed: true } });
await signIn(people.alex);
await oak.edit(people.alex.id, { username: "alexandra" });
const renamed = await signIn({ ...people.alex, username: "alexandra" });
breaks("matching by username: a renamed person loses their account", renamed.id !== alex.id);
const newcomer = await oak.addPerson("alex2", ["family"]);
await oak.edit(newcomer.id, { username: "alex" });
const recycled = await signIn({ ...newcomer, username: "alex" });
breaks("matching by username: the next person called alex gets the old alex's account", recycled.id, alex.id);
breaks("including the history", played(await filmsSeenBy(recycled)), "shared");

const pat = await oak.addPerson("pat", ["family"]);
const byId = { provider: "oak-by-id" };
const patBefore = await signIn(pat, byId);
await markPlayed(patBefore, "private");
await oak.edit(pat.id, { username: "patricia" });
const patAfter = await signIn({ ...pat, username: "patricia" }, byId);
holds("matching by ID: a renamed person keeps their account and history", [patAfter.id === patBefore.id, played(await filmsSeenBy(patAfter))], [true, "private"]);
const nextPat = await oak.addPerson("pat", ["family"]);
holds("matching by ID: the next person called pat gets a new account", (await signIn(nextPat, byId)).id !== patBefore.id);
console.log(`             [note] Jellyfin shows the by-ID account as "${patBefore.name}"`);
const { data: patUser } = await jfMust(`/Users/${patBefore.id}`, { token: root });
await jfMust(`/Users?userId=${patBefore.id}`, { token: root, method: "POST", body: { ...patUser, Name: "Pat" } });
const patNamed = await signIn({ ...pat, username: "patricia" }, byId);
holds("matching by ID: Jellyfin can show a friendly name and the account stays matched", [patNamed.id === patBefore.id, patNamed.name], [true, "Pat"]);

section("6. Disconnecting");
const stillIn = async (session) => (await jf("/Users/Me", { token: session.token })).status === 200;
const openSession = await signIn(people.alexAtElm, { via: "elm" });
const visitorAtOak = await oak.find("alex.elm");
await oak.edit(visitorAtOak.id, { enabled: false });
holds("blocking one visitor stops their next sign-in", await refusal(people.alexAtElm, { via: "elm" }), "Account is disabled");
holds("and leaves Sam alone", (await signIn(people.samAtElm, { via: "elm" })).id, sam.id);
breaks("but the visitor's open Jellyfin session keeps working", await stillIn(openSession));
const { data: account } = await jfMust(`/Users/${openSession.id}`, { token: root });
await jfMust(`/Users/${openSession.id}/Policy`, { token: root, method: "POST", body: { ...account.Policy, IsDisabled: true } });
holds("disabling the account in Jellyfin ends the open session", await stillIn(openSession), false);

const halfway = new Browser();
const savedLink = elmButton(await halfway.go(`${JELLYFIN}/sso/OID/start/oak`));
const { data: link } = await oak.admin("/family/identity-provider/instances/elm");
await oak.admin("/family/identity-provider/instances/elm", { method: "PUT", body: { ...link, enabled: false } });
holds("disconnecting Elm removes its button", await refusal(people.samAtElm, { via: "elm" }), "no Elm button");
const afterCut = await halfway.go(savedLink);
holds("a link saved before the disconnect stays on Oak and fails", [afterCut.url.startsWith(OAK), afterCut.status >= 400], [true, true]);
holds("Dana still signs in as before", (await signIn(people.dana)).id, dana.id);

finish();
