# 3. Scope and feasibility: reuse, extend, or write our own protocol?

Written 2026-12-29. Based on published specs. Nothing has been tried on a running system.

## Verdict

**It is feasible. Don't write a new authentication protocol. Write a small family protocol on top of OIDC.**

- **Apps** see ordinary OIDC and never need to know FamilyID exists.
- **FamilyID servers** speak the new part, only to each other.

Adoption then depends on OIDC, which many self-hosted apps already support, and not on us persuading each app to add something new.

## Why not our own authentication protocol

| Evidence | What it tells us |
|---|---|
| Matrix, also a network of independent servers, built its own sign-in and then [moved to OpenID Connect](https://matrix.org/blog/2023/09/better-auth/). matrix.org [switched in April 2025](https://matrix.org/blog/2025/04/morg-now-running-mas/) | A project with our shape tried this and turned back |
| Jellyfin users have [long asked for OIDC](https://github.com/orgs/jellyfin/discussions/16470), and it still isn't built in | If a well-known standard is this hard to get accepted, an unknown one has little chance |
| [Open Cloud Mesh](https://datatracker.ietf.org/doc/draft-ietf-ocm-open-cloud-mesh/) dates from 2015 and is still a draft | Even a narrow protocol between servers takes years to settle |
| [IndieAuth](https://indieauth.spec.indieweb.org/) is built on OAuth 2.0 | Adding a layer to an existing protocol is a normal route |

OIDC also leaves room for us. It [explicitly allows extra claims](https://openid.net/specs/openid-connect-core-1_0.html) (pieces of information about a person) beyond the standard ones.

## Scope

### Reused as is

| Need | Standard |
|---|---|
| Sign in to an app | OIDC with PKCE |
| Sign in through another family's server | OIDC again |
| Find the other server's settings | OIDC Discovery |
| Connect two servers without copying keys by hand | [OIDC Dynamic Client Registration](https://openid.net/specs/openid-connect-registration-1_0.html) |
| Prove a message came from the other server | HTTP Message Signatures (RFC 9421), as Open Cloud Mesh does |

### New: the FamilyID protocol

| Piece | Contents |
|---|---|
| Discovery file | One public file per server: address, keys, protocol version |
| Four messages | Invite, accept, update, disconnect |
| Family terms | Role, guardian of, home server. Borrow wording from the OIDC Authority draft |
| Move-out procedure | Sign in to both servers, link them, change where the person signs in, end guardianship |
| Rules | IDs never change, visitor names are unique, visitors are never admins, a child needs a guardian's approval to move out |

That is small enough for a short specification. Apps get no family details by default, because children's relationships are private.

### New: the product

This is most of the work, and none of it is protocol:

- the family app: people, roles, invitations, approvals
- a sign-in server that a non-expert can install, update and recover
- a connector for each app that needs more than sign-in

## Feasibility by requirement

| Requirement | Feasible? | Why |
|---|---|---|
| One sign-in for a family's apps | Yes | Ordinary OIDC |
| Family roles | Yes | Our own data |
| Visitors from a connected family | Yes | OIDC between two servers |
| The owner's server controls access | Yes | Every sign-in passes through it |
| Move out and keep access | Yes, [tested](04-moving-out-trial.md) | The owner's server keeps the same ID for that person |
| Remove access immediately | Depends on the app | Needs an API. Otherwise it applies at the next sign-in |
| Different permissions inside an app | Depends on the app | Needs role claims or an API |
| Parent acts for a child inside an app | Hard | The app itself must understand it, as MediKeep's patient sharing does |
| Move data between families' apps | Out of scope | Every app stores data differently |
| Non-experts run it safely | Hardest | Backups, updates, lost passkeys, and being reachable from the internet |

The biggest risk is not the protocol. It is that every family runs the server that guards all their sign-ins.

## When our own authentication protocol would make sense

Only if one of these becomes a firm requirement:

1. **An identity must not depend on any server,** including the person's own. AT Protocol is then a better start than a blank page.
2. **Apps must understand families directly,** for example "signed in as Maria, acting for Nino". Even then, add claims to OIDC first.

## How to prove it before building

Two identity servers and one Jellyfin, set up with existing software and no code of ours. It passes if:

1. a person from family B signs in to family A's Jellyfin
2. a person who moves from A to B keeps the same Jellyfin account
3. two people called Alex don't collide
4. after the families disconnect, the visitor can't sign in again

If the second test fails, the design has to change. That is the claim to test first.

**Result:** all four passed. See [the trial](04-moving-out-trial.md).
