# What should FamilyID's sign-in run on?

Written 2026-12-30. **Proposed: build FamilyID's server on a certified sign-in library, [oidc-provider](https://github.com/panva/node-oidc-provider), instead of running a separate sign-in product under it.** Merging this note accepts the proposal.

The library does the part that is easy to get wrong: the OpenID Connect protocol. FamilyID does the part no product has: families, moving out and approvals.

**This reverses our earlier direction.** Until now the README said to use an existing identity provider for passwords, passkeys and sessions. With a library, those become our code. [What that costs](#what-this-costs-us) is below.

## Who was ruled out, and why

| Candidate | Result |
|---|---|
| Pocket ID | **Out.** It can't sign people in through another family's server |
| Zitadel | **Out.** Every person needs an email address, which young children don't have. Several of its critical holes in 2026 were in linking outside accounts and adding passkeys, the parts FamilyID leans on most |
| Rauthy | **Out.** Also needs an email address for everyone. Signing in through another server is "in beta state", in its own words |
| Authentik | Not chosen. Can do the job, but is about as heavy as Keycloak and had more serious holes this year |
| Keycloak | **Runner-up.** Passes all our tests |
| oidc-provider | **Proposed** |

## Side by side

| | Keycloak 26.8 | Authentik 2026.11 | Zitadel 4.23 | Rauthy 0.38 | oidc-provider 9.16 |
|---|---|---|---|---|---|
| Memory when idle, with its database | 629 MB | 557 MB | 183 MB without its login page | 58 MB | 36 MB (throwaway server) |
| Programs to run | 2 | 3 | 3 | 1 | 1, FamilyID itself |
| Critical / high holes published in 2026 | 1 / 12 | 6 / 24 | 8 / 36 | 0 / 4 | 0 / 0 |
| License | Apache 2.0 | MIT, with paid parts | AGPL 3.0 | Apache 2.0 | MIT |
| On the [certification list](https://openid.net/developers/certified-openid-connect-implementations/) | Yes, older version | Yes | Not found | Not found | Yes |

Memory matters because everyone who moves out needs their own FamilyID.

Few published holes can also mean that fewer people looked, or that fixes came without a notice. Version 9.16.0 of the library tightened several permission checks and published no warning about them. The library's count leaves out Koa, the web framework it uses, which had one high hole in 2026. The products do much more than we need, and several of their holes were in parts we would never use, such as SAML.

## What we tried

We wrote a throwaway server of about 210 lines on the library and gave it the same tests as Keycloak.

| Test | Keycloak | The library |
|---|---|---|
| Official OpenID tests, our own checks and planted faults | 53 of 53, accepting 5 warnings | 53 of 53, accepting 1 warning |
| Moving out, with a real Jellyfin | 29 of 29 | 29 of 29, with Keycloak as the other family |
| A prepared link, a copied email address, someone else taking over the other family's address | Safe with the right settings | Safe |
| Names and email addresses kept out of the sign-in token | No, by default | Yes |
| Sam's old password, open sessions and new home change in one step | No, several separate calls | Yes |

- We adapted the tests to the server's own pages and error messages, not what they demand.
- 4 of the official tests were skipped by the suite, because the throwaway server doesn't offer addresses, phone numbers or signed requests.
- When we removed the rule that remembers the other family's key, the attacker got in. So that test can fail.

## Why not Keycloak

Keycloak would work. But some rules in [the moving-out design](05-same-person.md) aren't settings it has, such as closing "forgot password" for someone who moved. We would write those as Java add-ons. And FamilyID and Keycloak would each keep their own list of who may come in, which must never disagree.

With the library there is one program, one database and one answer.

## What this costs us

We become responsible for everything around the protocol, and all of it is red-level code:

| Part | How |
|---|---|
| Passwords | Node's built-in hashing, a limit on guesses |
| Passkeys | [SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn), MIT, 3 published holes, none above medium |
| Getting back in after losing everything | Ours. The family helps, not an email link |
| Sessions, changing keys, storage | Ours, with the library's hooks |

**The biggest risk is one person.** 96% of the library's commits come from its author, who also wrote the two libraries we would use to talk to other families' servers. If that person stops, we need a way out:

- Apps know only FamilyID's address, its keys, their own secret and each person's permanent ID. We hold all of these, so another server should be able to take over without anyone losing an account. Not tried.
- Our tests can be pointed at another server with small changes, as we did here. Keycloak stays in the test stand as the other family, so we would notice if we started to depend on the library's habits.

## How the principles decided it

| Principle | What it decided |
|---|---|
| [P1](../PRINCIPLES.md) Locked out beats broken into | A freeze must work at once. One database makes that simple |
| P7 Standards for sign-in, our own code only for the family | A certified library, not our own protocol code. Passwords and recovery become ours, which stretches this principle. The owner should weigh that |

## What this doesn't show

- **Authentik, Zitadel and Rauthy weren't put through the official tests.** They were judged on their code, documentation, published holes and weight.
- **Passkeys, guess limits and recovery** weren't in the throwaway server.
- **Many families on one hosted server.** Each needs its own keys and address. Not tried.
- The throwaway server isn't in this repository. The real one has to pass all of this again.
