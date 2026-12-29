# 1. Can we reuse an open authentication protocol?

Researched 2026-12-29.

## Answer

**Yes for sign-in: use OpenID Connect (OIDC).** It covers "who is this person?" and the apps we checked already accept it, apart from the exceptions below.

**No for the family part.** "Maria is Nino's mother and may manage Nino's health record until Nino takes over" is a relationship, not a login. No finished standard we found carries it from end to end, so that is what the hub would add.

The job splits into four parts:

| Part | Question | Reuse |
|---|---|---|
| Sign-in | Who is this? | OIDC, from an existing identity provider |
| Family | Who looks after whom? | Nothing finished. The hub's own data |
| Accounts | Does this person have an account in this app? | SCIM where an app supports it, otherwise the app's own API |
| Permissions in an app | What may they see there? | Token claims for simple roles, otherwise the app's own API |

## The three protocols you listed

| Protocol | Verdict | Why |
|---|---|---|
| OIDC | **Use** | Made for sign-in, and what the apps support. Use Authorization Code flow with PKCE. |
| OAuth 2.0 | **Comes with OIDC** | It grants API access and doesn't identify a person by itself. Useful when the hub calls an app's API. |
| SAML 2.0 | **Skip** | None of the apps we checked needs it. An identity provider that supports SAML can cover a SAML-only app later. |

[RFC 9700](https://www.rfc-editor.org/info/rfc9700), the current OAuth security guidance, requires PKCE for public clients and recommends it for confidential ones. [OAuth 2.1](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/) is still a draft (version 17, October 2026), so build to RFC 9700.

## Other standards that matter here

| Standard | What it does | Status | Use to us |
|---|---|---|---|
| SCIM 2.0 | Creates, changes and removes accounts | Finished (RFC 7643, RFC 7644) | Good fit, but no app page we read mentions it |
| [OIDC Authority claims](https://openid.bitbucket.io/ekyc/openid-authority.html) | States that one person has authority over another | Draft, 25 May 2026 | Closest match: has a parent and child example and mentions spouses. Borrow its terms, don't depend on it |
| [Provider Commands](https://openid.net/specs/openid-provider-commands-1_0.html) | Identity provider tells apps to activate, suspend or delete an account | Draft 02, September 2025 | Watch. We found no app support, but did not search app by app |
| [AuthZEN](https://openid.net/wg/authzen/specifications/) | An app asks a central service "may this person do this?" | Final, January 2026 | Only helps if apps ask. Possible for our own apps later |
| [Shared Signals, CAEP, RISC](https://openid.net/wg/sharedsignals/specifications/) | Broadcasts events such as "session revoked" | Final | Too much for a first version |
| [UMA 2.0](https://docs.kantarainitiative.org/uma/wg/uma-core-2.0-20.html) | One person shares their resources with another | Published by Kantara | Right idea, but every app would have to implement it |
| Token exchange (RFC 8693) | One user acts as another | Finished | Risky as the main parent-access route: the app may see the child, not the parent. Prefer real sharing |

## Family scenarios against the protocols

| Scenario | OIDC | SCIM | What is left for the hub |
|---|---|---|---|
| Parent signs in to every app with one account | Yes | - | Nothing |
| Spouse joins the family | Sign-in only | Creates accounts where supported | Invitation, role, and what they may manage |
| Baby has a health record but no login | No. OIDC only describes people who sign in | Could create an unused account | A managed profile that is not an account |
| Both parents manage one child | No | No | The relationship, and sharing in each app |
| Child may use photos but not cameras | Yes, if the provider or app checks access | Yes, by not creating the account | A simple screen that sets it |
| Child takes over their account | Gives them a login | Could create the account | The handover: consent, moving ownership, and what parents keep |
| Someone leaves the family | Blocks new sign-ins. Open sessions may last | Disables accounts where supported | Doing it in every app and showing what failed |

## What the apps support

| App | OIDC sign-in | Account on first sign-in | Takes roles from OIDC | API to manage users |
|---|---|---|---|---|
| MediKeep | Yes | Yes, if registration is on | No | Admin can create a user and transfer a patient. Only the owner can share a patient |
| [Immich](https://docs.immich.app/administration/oauth) | Yes | Yes | Role and quota | Yes: create, update, delete, restore, in its [API spec](https://github.com/immich-app/immich/blob/main/open-api/immich-openapi-specs.json) |
| Nextcloud | Yes, with [user_oidc](https://github.com/nextcloud/user_oidc) | Yes | Groups and quota | [Yes](https://docs.nextcloud.com/server/latest/admin_manual/configuration_user/instruction_set_for_users.html): create, disable, delete |
| [Papra](https://docs.papra.app/guides/setup-custom-oauth2-providers/) | Yes | Not stated | Not stated | [None listed](https://docs.papra.app/resources/api-endpoints/) |
| Jellyfin | Through a [plugin](https://github.com/K0lin/jellyfin-plugin-sso), a maintained fork of one archived in May 2026 | Not stated | Yes, including libraries | [Yes](https://api.jellyfin.org/): create, disable, delete, set libraries |
| Home Assistant | Not built in, [per Authentik's guide](https://integrations.goauthentik.io/miscellaneous/home-assistant/). Community add-ons exist | Not checked | Not checked | Not checked |

What this means:

- OIDC gives us sign-in, account creation and simple roles in Immich and Nextcloud with little work.
- Parent and child access inside an app needs a small connector for each app.
- Some apps will only ever be "can open it" or "can't open it". The hub should say so plainly.

### MediKeep in detail

Read from its source code, not tested:

- It matches a person by the provider's permanent ID first, then by email.
- An admin-created account with a password isn't linked on first SSO sign-in by default. The person is asked for that password. That is a confusing first step for a child taking over.
- Transferring a patient to a new user leaves the previous owner with edit access. That suits a young teenager, but an adult child may want it removed.

## Identity providers: first look

A full comparison is the next step. These points already matter:

| | [Zitadel](https://zitadel.com/docs/guides/manage/user/scim2) | [Authentik](https://docs.goauthentik.io/add-secure-apps/providers/scim/) | [Keycloak](https://www.keycloak.org/2026/10/keycloak-2680-released.html) 26.8 |
|---|---|---|---|
| Receives accounts by SCIM | Users only | Yes | Users and groups |
| Pushes accounts to apps by SCIM | Not documented. Webhooks can trigger our own code | Yes, in the free edition | Not documented |
| Groups | [API marked not ready](https://zitadel.com/docs/reference/api/group) | Yes | Yes |
| Parent manages only their own child | [Not documented](https://zitadel.com/docs/guides/manage/console/administrators): roles cover an organization or project | [Yes](https://docs.goauthentik.io/users-sources/access-control/permissions/), through a role on one user | [Yes](https://www.keycloak.org/docs/latest/server_admin/), with fine-grained permissions |

None of the pages we read describes families or guardianship. Even where a provider can express "may manage this one user", its admin screens aren't made for a parent. So the hub would be a family-friendly layer on top of a provider, not a replacement for one.

## Not verified

- Paperless-ngx: its docs could not be reached.
- Home Assistant: its own docs could not be reached. The entry above comes from Authentik's guide.
- Whether Zitadel allows a person without an email address, which matters for young children.
- Whether Keycloak's fine-grained permissions are final or a preview.
- Nothing here has been tried on a running system.
