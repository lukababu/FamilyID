# The smallest FamilyID

Design written 2026-12-30 for step F3 of the [factory plan](software-factory.md). Status: **proposed**. Merging this file accepts it.

**Goal:** one family runs its own FamilyID, and one person uses it to sign in to Jellyfin.

It is the first real code, and everything later stands on it. So it does little, and each protection has a test that fails without it.

**It is not for real families yet.** [What is missing](#what-is-missing) lists why.

## What it does

| In | Not yet |
|---|---|
| People with a name, a password and a permanent ID | Passkeys, choosing your own password, getting back in alone |
| Apps, and who may open which app in which role | Heads of household, guardians, children, a page to manage any of it |
| Signing in to apps that speak OpenID Connect, and signing out of FamilyID | Other families: visitors, moving out |
| Commands typed on the server | Hosting many families |

## How someone signs in

1. Dana opens Jellyfin, which sends her browser to FamilyID.
2. FamilyID asks for her name and password, unless she signed in with this browser in the last 24 hours.
3. FamilyID looks up whether Dana may open Jellyfin. If not, she sees "You can't open Jellyfin", and Jellyfin isn't told who she is.
4. The browser goes back to Jellyfin with a code that works once, for one minute.
5. Jellyfin trades the code for Dana's permanent ID, her name and her role in Jellyfin. FamilyID looks up her access again before it answers.

## Decisions

| Choice | Why | Principle |
|---|---|---|
| [oidc-provider](../research/06-sign-in-server.md) does the protocol, in TypeScript that Node runs directly, without a build step | Certified. Our own part stays small: about 270 lines in the prototype | P7 |
| **HTTPS only**, for FamilyID and for every app. No setting turns this off | On a plain connection, anyone on the same network can take a password or a code | P1 |
| FamilyID handles HTTPS itself, from certificate files | Nothing between the browser and FamilyID can read a password. A proxy in front must pass the connection through, or use HTTPS to FamilyID as well | P1 |
| **FamilyID gets a host name that nothing else uses**, such as `id.example.org`, and keeps it | Browsers send cookies to every port of a name, so an app on another port would receive FamilyID's. Apps remember the address, and passkeys will be tied to it | P1 |
| FamilyID's address comes from its settings, never from a request | In our first trial server, a forged header changed the address that apps are told to use | P1 |
| A session remembers which password made it. If that isn't the current one, it is no session | Deleting sessions isn't enough: [a request already on its way writes them back](#what-the-reviewers-found) | P1 |
| A session ends 24 hours after signing in, however often it is used | The library's own way renews it at every visit, so it might never end | P1 |
| FamilyID makes the passwords, 100 random bits each | Nobody can guess one, so a limit on guesses can wait until people choose their own | P1 |
| Passwords are stored with Argon2id, from Node itself, together with its cost | No extra package. One check takes about 28 ms and 19 MB. The cost can go up later without locking anyone out | P7 |
| At most 2 password checks at once, 50 waiting, then "busy" | Password checks and token signing wait in the same queue inside Node. Without a limit, [people typing passwords slow down everyone else](../research/07-elixir-and-speed.md) | - |
| App secrets are stored as a fingerprint only, and can be replaced | Someone who reads the stored value can't use it to pose as an app | P1 |
| No "do you allow this app?" page | The family chose the app, and the family decides who may open it | P2 |
| Each app hears only a person's role in that app | An app has no use for the rest | P2 |
| No long-lived keys for apps (refresh tokens) | Taking access away would have to hunt them down | P1 |
| All data in one SQLite database, behind one source file | One place answers "may this person come in?", so taking access away counts from the next request | P1 |
| One address, one set of keys and one database per family | The hosted service can later run the same software for each family | P2 |

Library parts we don't need are switched off by name: its developer pages, pushed requests, resource indicators and DPoP.

## Rules and their tests

Every protection here was removed from the prototype, one at a time, and the test for it failed.

| Must be impossible | Protection |
|---|---|
| Opening an app without access | Access is looked up before a code is made |
| Using a code or token after access was taken away | Access is looked up again at every step |
| Using the old password, or anything it opened, after a password change | A session is compared with the current password at every use. Codes and tokens end with their session |
| Using a code twice | Marking it used and checking it is one step in the database |
| Using a stolen code | It works for one app, with that app's secret and the proof from whoever started (PKCE) |
| Finishing a sign-in page that another browser or app started | The page needs a cookie that no other site or app can plant (`__Host-`), and it must belong to that page |
| Planting a session in someone's browser | The session cookie has the same protection |
| An app receiving FamilyID's cookies | An app on FamilyID's own host name is refused |
| Changing FamilyID's address with a forged request | The host is replaced before the library sees it. Forwarding headers are ignored |
| An app or FamilyID on plain HTTP | Refused in the code, and for apps also by the database |
| Reading cookies from a script or over plain HTTP, or getting them sent along with another site's forms | `HttpOnly`, `Secure`, `SameSite=Lax` |
| Learning who has an account | Same answer and same work for an unknown name |
| Using a stored fingerprint as an app secret | The given secret is fingerprinted before comparing |
| Two people whose names look the same because of how an accent was typed | Names are brought to one form first |
| Other users of the server reading the data | Only FamilyID's own user can |
| Framing the pages or running scripts in them | Response headers forbid it |

[Written in blood](../WRITTEN-IN-BLOOD.md) rule 3 was shown with a real Jellyfin: a renamed person keeps their account, and the next person with the old name gets a new one. There is no rename command yet, so the test changed the name in the database.

## Commands

Whoever can run these on the server already owns the family's data, so they ask for no password.

```
person add <name>                     prints a password once
person new-password <name>            also ends every FamilyID session of that person
app add <name> <https address>        prints the app's ID and secret once
app new-secret <app>                  the old secret stops working
access give <person> <app> <role>
access take <person> <app>
```

FamilyID can't yet end a session inside an app. So `access take`, `person new-password` and a changed role all print **NOT FINISHED** and what to do in the app.

## What is missing

Everything here must be settled before a real family uses FamilyID.

| Gap | What happens today | Closed by |
|---|---|---|
| **Open sessions inside an app** ([rule 5](../WRITTEN-IN-BLOOD.md)) | Someone who lost access, or lost an admin role, keeps what they had in Jellyfin until they are signed out there | A helper that ends the session in the app and checks that it ended |
| **The Jellyfin plugin** | It isn't ours, and signing in to Jellyfin depends on it | Its own security review |
| **Flooding** | An outsider who sends enough requests can keep the password queue full, so nobody can sign in, or fill the disk. Requests are limited in size and expired ones are removed every minute, but that isn't enough | A limit per address, together with the limit on password guesses |
| **Backups** | Copying the database file while FamilyID runs can miss the newest changes. Restoring a backup brings back access and passwords that were taken away since | A backup command, and a restore that shows what came back |
| **Signing keys are in the database** | Whoever copies it can sign in as anyone | A way to replace the keys, and advice on where to keep backups |
| **No record** of who signed in and who changed what | Nobody is told | Needed for P5, before a second person can manage the family |
| Renaming or removing a person or an app | Not possible | More commands |

Node calls its built-in SQLite a "release candidate". It worked in every test, and all use of it sits in one file.

## What the reviewers found

Three AI reviewers attacked the first version of this design. Each had their own copy of the prototype and had to prove every finding by running it. All three found the first hole below. We repeated the attacks before fixing anything, and again afterwards.

| Hole in the first version | Now |
|---|---|
| Someone with the old password could stay signed in after a password change, by holding back the last step or by being busy at that moment | A session is tied to its password |
| An app at a neighbouring address, such as `films.example.org`, could plant a cookie and take over the next sign-in | `__Host-` cookies |
| An app on another port of the same host name received the session cookie | A host name of its own |
| "24 hours" was really "forever, if used daily" | Counted from the sign-in |
| "Backup is one file" was false | Listed as missing |
| Taking away access that nobody had reported success. A changed role gave no warning | An error, and NOT FINISHED |
| Several protections had no test | Added |

The cookie attacks were run with curl, which follows the browser's cookie rules, not in a real browser.

## Proof so far

A throwaway prototype of this design, 2026-12-30:

- Tests of our own rules: 30 of 30. All 37 protections that we removed one at a time were noticed.
- A real Jellyfin, HTTPS on both sides, using FamilyID's start script and commands: 15 of 15. This includes killing the server and starting it again.
- Official OpenID tests, our own checks and planted faults: 53 of 53. We accept three warnings, all about optional answers that FamilyID doesn't give. The official tests don't send the PKCE proof, so it wasn't demanded there. They skipped 7 tests for things we don't offer, such as email addresses and refresh tokens.

The prototype isn't in this repository. The real code has to pass all of this again.

## Building it

Two work orders, both red:

1. **The server.** `server/`, its tests, and a script that removes each protection and expects its test to fail. All of it joins the `tests` check. The holes above become rules in Written in blood.
2. **The stand.** The official tests, the planted faults and the Jellyfin trial run against FamilyID on every PR. Keycloak stays, as the other family and to show that the tests still work on a second server.

**Done when** both are merged and `tests`, `trials` and `openid` pass on FamilyID itself.
