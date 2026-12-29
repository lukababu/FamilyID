# 2. Can existing protocols connect families to each other?

Written 2026-12-29, then checked against current docs the same day. Points still marked **(memory)** were not confirmed. Nothing has been tried on a running system.

## What FamilyID has to do

The requirements:

1. Each family runs its own FamilyID instance.
2. Roles follow the family: head of household or parent (like a superadmin), adult child (like an admin), child (controlled user), and others.
3. A member can move out to their own instance, where they become the superadmin.
4. Instances can be connected, after a move or through an invitation.
5. Connected families can use each other's apps, such as a Plex library.
6. The instance that owns the app controls the permissions.

## Answer

**No single protocol is sufficient. OIDC covers the sign-in between families, and FamilyID has to add three things:**

- the family model and its roles
- the connection between two instances: invite, accept, change, disconnect
- the steps for moving out

## The model: an app only trusts its owner's FamilyID

Example: Nino has their own instance and opens an app that belongs to the parents.

1. The app sends Nino to the parents' FamilyID, the only one it knows.
2. The parents' FamilyID sends Nino to Nino's own FamilyID to sign in.
3. Nino's FamilyID confirms who they are.
4. The parents' FamilyID checks what Nino may use, then signs them in to the app.

This is one identity provider accepting sign-ins from another, using plain OIDC on both legs. Not every provider can do it:

| Provider | Accepts sign-ins from another OIDC provider |
|---|---|
| Zitadel | Yes. [Any OIDC provider](https://zitadel.com/docs/guides/integrate/identity-providers/generic-oidc), and it can [link one to an existing account](https://zitadel.com/docs/concepts/features/account-linking) |
| Keycloak, Authentik | Yes **(memory)**. The check was stopped before it finished |
| Authelia | No. Its [docs](https://www.authelia.com/configuration/identity-providers/openid-connect/provider/) say this isn't supported or planned |
| Pocket ID | No documentation found for it |

So at least one of the light providers is ruled out, and Pocket ID probably is too.

Why it fits:

- **The owner decides.** Every sign-in passes through the instance that owns the app.
- **Apps need nothing new.** Each app is set up with one ordinary OIDC provider.
- **Moving out doesn't break accounts.** See below.

## Moving out

OIDC identifies a person by the provider's address plus an ID at that provider. If apps trusted each person's own instance directly, moving would turn that person into a stranger everywhere.

In this model the apps only ever see the parents' FamilyID, so it can keep the same record and change only how the person proves who they are:

| | Before | After |
|---|---|---|
| Nino signs in at | Parents' instance | Nino's instance |
| The parents' apps see | Nino, ID 123 at the parents' instance | The same |
| Nino's role at the parents' | Adult child | Connected relative, with whatever the parents grant |
| Nino's role at their own | - | Head of household |

Linking is done by signing in to both instances in one sitting, and then someone in the family confirms it. See [the design](05-same-person.md).

What does not move by itself:

- **Permissions on the parents' apps.** They belong to the parents, who keep granting or removing them.
- **Data inside apps,** such as photos or health records. Each app needs its own export and import, or a transfer.

## Standards against the requirements

| Standard | Covers | Missing |
|---|---|---|
| OIDC | Sign-in across families | Family roles, invitations, moving |
| SCIM | Creating and removing accounts | Relationships. Few of our apps support it |
| OIDC Authority claims (draft) | Words for "parent of" | Anything between servers |
| Shared Signals, CAEP, RISC (final) | Telling the other instance that access ended | Invitations and grants |
| [OpenID Federation 1.0](https://openid.net/specs/openid-federation-1_0-final.html) (final, February 2026) | Trust between many organizations through a common authority | Aimed at large networks. Two families can simply exchange an invitation |
| [AT Protocol](https://atproto.com/guides/account-migration), used by Bluesky | A permanent ID that survives changing servers. Closest to moving out | Self-hosted apps don't accept it for sign-in (memory) |
| [Open Cloud Mesh](https://datatracker.ietf.org/doc/draft-ietf-ocm-open-cloud-mesh/) (IETF draft) | Sharing between servers, with an invitation both sides accept. Closest to connected families | It announces what is shared. Sign-in and access are left to other protocols |
| ActivityPub, Matrix (memory) | Messages between servers | Not sign-in for other apps |

## The connection between two instances

A small protocol of our own on top of the standards. Open Cloud Mesh already defines an invitation much like ours: a hard-to-guess token, sent outside the system, that the other side must accept. Follow its design rather than inventing one. Four messages are enough to start:

1. **Invite**: a one-time link carrying the instance's address and key.
2. **Accept**: both instances store each other's address and key.
3. **Update**: "this person left" or "this account is disabled".
4. **Disconnect**: either side, at any time, without the other's cooperation.

Rules worth fixing early:

- Being connected grants nothing. Each family then chooses what to share, separately in each direction.
- A person from another family never gets an admin role.
- Every person has one home instance, and can have ties to many.

## Test app: Jellyfin

Plex was only an example. Jellyfin is open source, so we can change what is missing.

### What exists today

- **Sign-in:** the original SSO plugin was archived in May 2026, but [K0lin's fork](https://github.com/K0lin/jellyfin-plugin-sso) continues it. It had commits in December 2026, and version 5.1 supports Jellyfin 12. It calls itself alpha software.
- **Library access:** the plugin can set folder access from roles at sign-in.
- **TVs and phones:** the plugin works on the web and in clients that support Quick Connect, where you approve a code on a device that is already signed in.
- **Control from outside:** Jellyfin's [API](https://api.jellyfin.org/) (12.4.0) can create and delete users, disable them, choose their libraries and set a maximum parental rating.

So a first version may need **no change to Jellyfin**: the plugin signs people in, and FamilyID uses the API for access.

### What is missing

- **Removing access straight away.** The plugin updates permissions only at sign-in. FamilyID has to call the API when access changes.
- **Safe usernames.** Signing in with the same username as an existing account overrides that account's permissions. Two families can both have an "Alex", so the owner's FamilyID must give every visitor a unique name.
- **Direct sign-in in the apps**, without Quick Connect.
- **Zitadel** isn't on the plugin's list of tested providers.

### Where to contribute

| Route | Outlook |
|---|---|
| The plugin | Best start. Small, accepts pull requests, and useful to everyone |
| Jellyfin itself | Slow. A [5,500-line sign-in rewrite](https://github.com/jellyfin/jellyfin/pull/14729) was closed in 2025. A team member said such work should build on ASP.NET Core Identity and be discussed with the team first |
| Our own Jellyfin fork | Avoid. We would have to maintain it, and every family would have to run it |

Jellyfin has [rules on AI-assisted work](https://jellyfin.org/docs/general/contributing/llm-policies/): issues, comments and pull request text must be in the contributor's own words, and the contributor must be able to explain the code.

**Principle for every app:** contribute support for open standards, not for FamilyID by name. Maintainers have more reason to accept it, and it works with any provider.

## Limits to accept

- **An offline home blocks its people.** If Nino's instance is down, Nino can't sign in to the parents' apps unless they kept a backup sign-in there.
- **FamilyID must be reachable from the internet.** Apps on a private VPN also need a network route for the other family.
- **A superadmin can take over accounts on their own instance.** An adult child is only independent of that after moving out, and the parents still control the record in their own apps.
- **A hacked family affects its connections.** The attacker gets whatever was shared with that family.

## What this changes

- FamilyID has to be easy for other people to install, because every person who moves out needs one. "Only for my family" no longer fits.
- That counts against needing a heavy identity provider in every home. The light ones we checked don't document sign-in from another provider, so building it in from an existing library deserves a look.

## Open questions

1. Who may move out? Suggested: adults at any time, children only with a guardian's approval.
2. Can a child have guardians on two instances, for example after a separation?
3. When two people from different families marry, do both move to a new shared instance?
4. What may an "adult child" administer, given they are "admin like"?
