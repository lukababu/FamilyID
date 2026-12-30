# Should FamilyID be written in Elixir instead?

Written 2026-12-30. **Decided by the owner: stay with TypeScript.** Elixir passed every test. It wasn't faster where it matters, needs more memory and more of our own code, and its sign-in library is only months old.

We built the same throwaway server twice and gave both the same tests: once in TypeScript on [oidc-provider](06-sign-in-server.md), once in Elixir on [Attesto](https://hex.pm/packages/attesto) with Phoenix.

## Side by side

| | TypeScript, oidc-provider 9.16 | Elixir, Attesto 2.44 |
|---|---|---|
| Official OpenID tests, our own checks, planted faults | 53 of 53 | 53 of 53 |
| The same on the first try, before we adapted anything | 41 of 53 | **51 of 53** |
| Moving out, with a real Jellyfin | 29 of 29 | 29 of 29 |
| Known attacks | 11 of 11 | 12 of 12, one check added |
| One code used 40 times at once, 10 rounds | One got in each time | One got in each time |
| A forged address in a request | Changed our published address. Needs our own guard | **Ignored** |
| Plain HTTP apps and servers | Allowed. Needs our own rule | **Refused** |
| Memory when idle, with its database | **36 MB** | 242 MB |
| Lines of our own code | **223** | 408 |
| Releases since May 2026 | 26 | About 250, with the major version going from 1 to 6 |
| Releases withdrawn for security | None marked | 32 |

Attesto is the stricter library, and that is worth copying: both of its better defaults are now rules in [the design](../plans/smallest-familyid.md). But each of its new versions would be a red change to review, and there would be two or three every week.

Memory counts because everyone who moves out runs their own FamilyID.

## Speed

Measured on one Mac, in Docker, without errors. "4 cores" and "1 core" are limits we set for the server and its database together.

| | TypeScript | Elixir |
|---|---|---|
| Opening an app while signed in, 4 cores | **2.2 ms** | 7.4 ms |
| 64 people at once, 4 cores | 590 a second | 567 a second |
| 64 people at once, 1 core | **461 a second** | 152 a second |
| Signing in with a password | **64 ms** | 86 ms |
| Signed-in people served while 16 others type passwords, 4 cores | 36 a second. **251** with a limit on password checks | 167 a second |
| The same, 1 core | 10 a second. **288** with the limit | 74 a second |

- **Almost all of a password sign-in is the password check**, which is slow on purpose. The language hardly matters.
- **TypeScript has one weak spot.** Password checks and token signing wait in the same queue. FamilyID therefore limits how many checks run at once. We didn't try the same limit on Elixir.
- **Elixir uses more cores by itself.** Four copies of the TypeScript server sharing one database file were no faster than one. This would matter for one very busy family, which doesn't exist: each family has its own server and data.

## HTTPS only

The owner made this a rule on 2026-12-30: FamilyID, every app and every other family's server must use HTTPS. On a plain connection, someone on the same network can take a password or a code.

oidc-provider doesn't enforce this, so it is our own code, with a test that fails without it. The older trials in this repository still use plain HTTP inside their sealed network.

## What this doesn't show

- The numbers are for one computer. A small home server will be slower, in both languages.
- Both servers used the password check that Elixir and Node share, PBKDF2. FamilyID will use Argon2id.
- Neither was tested with passkeys, or with many families on one server.
