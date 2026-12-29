# FamilyID

One place where a head of household creates a family, connects its members, and manages everyone's access to the apps the family self-hosts. A spouse can manage the children too, and a child can take over their own account when old enough.

Each family has its own instance, self-hosted or on a hosted service. A member can move out to an instance of their own, and connected families can use each other's apps. The family that owns an app controls who may use it.

**Stage:** research. There is no app to run yet, and the architecture is undecided.

## Plans

- [Software factory](plans/software-factory.md): how issues become verified pull requests, and how we attack our own instances. Approved, being built.

## Research notes

| # | Question | Answer so far |
|---|---|---|
| 1 | [Can we reuse an open authentication protocol?](research/01-protocols.md) | Yes for sign-in: OIDC. No protocol covers the family part on its own. |
| 2 | [Can existing protocols connect families to each other?](research/02-federation.md) | Partly. OIDC covers sign-in between families. Roles, connections and moving out are ours to build. |
| 3 | [Reuse, extend, or write our own protocol?](research/03-feasibility.md) | Feasible. Keep OIDC for authentication and add a small family protocol between FamilyID servers. |
| 4 | [Can someone move out and keep their account?](research/04-moving-out-trial.md) | Yes, tested with Jellyfin. Apps must match people by permanent ID, not by username. |

## Decisions

Made:

- The project is called FamilyID.
- A hosted version will be offered, so non-experts don't have to run a server.

Where the research points:

- Use OIDC for sign-in, and don't invent a login protocol.
- Use an existing identity provider for passwords, passkeys and sessions. Which one is open.
- FamilyID owns the family model: who is in the family, who looks after whom, and who may use what.
- Each app trusts only the FamilyID of the family that owns it. Visitors sign in through their own. [Tested](research/04-moving-out-trial.md).
- Apps recognize people by a permanent ID, never by username.
- Jellyfin is the test app, used as it is. Contributing to it is not a goal yet.

## Open questions

1. When someone moves out, how do they prove they are the same person on both servers?
2. What exactly happens when a child takes over their account, app by app?
3. Which identity provider fits: Zitadel, Authentik, Keycloak, Pocket ID, or any of them through a common layer?
4. Can the head of household see a spouse's or an older child's data, or only manage their access?
5. What happens on separation, death, or when the head of household loses access?
6. Who may move out to their own instance, and who has to approve it?
7. Can a child have guardians on two instances?
