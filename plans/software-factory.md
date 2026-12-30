# FamilyID software factory

Plan written 2026-12-29. Status: **approved 2026-12-29**, F0, F1 and F2 done.

**Goal:** issues come in, verified pull requests come out, and attackers of our own keep trying to break the result. People decide what gets built and approve anything that touches security. Everything else runs by itself.

## Done means

The factory works when all four of these have been shown on the real repository:

1. An issue becomes a merged, verified PR, and the only human steps are approving the work order and, for security code, the PR.
2. An issue with hidden instructions changes nothing.
3. A PR with a planted sign-in bug is blocked.
4. A hole planted in a running instance is found, fixed, and turned into a permanent test.

## The line

| Step | What happens | Who |
|---|---|---|
| 1. Inbox | An issue arrives | Anyone allowed to file |
| 2. Compile | Merge duplicates, split large ones, write **work orders** | Intake agent |
| 3. Approve | Add the `ready` label, in batches | You |
| 4. Build | One agent per work order: failing test first, then the change, then a PR with evidence | Builder agent |
| 5. Check | All the checks below | CI and agents that did not write the code |
| 6. Merge | By risk level | Automatic, or you |
| 7. Attack | Try to break the result in the lab | Attacker agents |
| 8. Learn | Every escaped bug becomes a test or a rule | Builder agent |

A **work order** has a fixed form: the goal, how we will know it works, how someone might abuse it, which files may change, and the risk level. The builder sees only the work order, never the original issue.

### Why strangers' issues never reach the builder

Text hidden in GitHub issues has already been used to [take over AI coding agents and steal their secrets](https://www.microsoft.com/en-us/security/blog/2026/06/05/securing-ci-cd-in-agentic-world-claude-code-github-action-case). Microsoft's rule is that one workflow should never combine untrusted text, secrets, and the power to change things. So:

- The intake agent reads untrusted text. It has no secrets and can only label, comment and draft work orders.
- The builder can change code. It reads only approved work orders.
- Approval is a label that only people with write access can add.

## Risk levels

A script sets the level from the files a PR touches. An agent may raise it, never lower it.

| Level | Covers | Merge |
|---|---|---|
| Red | Sign-in, sessions, tokens, keys, permissions, separation between families, the family protocol, new dependencies, and the factory's own checks | All checks, then **your approval, always** |
| Yellow | Other product behavior | All checks, then your approval at first. Automatic once it earns it |
| Green | Docs, wording, styling | Automatic after basic checks |

Yellow becomes automatic after 20 yellow PRs in a row that you approved without asking for a change.

**Until F6, every PR needs your approval, green ones too.** F6 has to find a way to pass green PRs that doesn't reopen [rule 13](../WRITTEN-IN-BLOOD.md).

## Checks on every PR

| Check | What it proves | Levels |
|---|---|---|
| Types, tests, static analysis, secret and dependency scans | Basic soundness | All |
| [OpenID conformance suite](https://openid.net/certification/about-conformance-suite/), run in Docker | We follow the OIDC standard | Red, yellow |
| Real run: two families and a Jellyfin, driven like a user, with screenshots and logs | It works, not just compiles | Red, yellow |
| Replay of every past exploit | Old holes stay closed | Red, yellow |
| Broken on purpose: remove a security rule and confirm a test fails | The tests can catch a mistake | Red |
| Independent reviewers who must prove each finding by running it | A second opinion with evidence | Red |
| What could this break elsewhere, with the key fact proven by a run | Hidden side effects | Red |
| Model check of invitations and moving out | No order of events leaves someone with access they shouldn't have | Red, when those parts change |

An unclear result counts as a fail. The builder can't edit, skip or loosen a check. A change to a check is always Red.

pstack skills used: `create-verification-skill`, `create-formal-verification-skill`, `tdd`, `interrogate`, `blast-radius`, `swarm`, and the `autopilot-full` playbook. That playbook expects Cursor's cloud agents, so here its owners run as Claude Code cloud tasks or worktrees.

## Attack lab

A disposable copy of FamilyID: two self-hosted families, a hosted service with two customers, and a Jellyfin. It contains planted secrets, such as a child's private note. **An attack counts only if it brings back a secret or performs a forbidden action.** That way a script decides who won, not an opinion.

### Attackers

- an outsider with no account
- a child who wants more access
- a visitor from a connected family
- a connected family whose server has turned hostile
- someone who was removed or disconnected
- one hosted customer trying to reach another

Some attackers get the source code. Others get only the web address.

### Rules

- Only our own lab instances are ever targets. The network enforces this: the lab can't reach the internet, any home network or production.
- The lab holds no real data or real keys, and is destroyed after each run.
- It runs on throwaway machines, never on anyone's own servers.
- Findings go to a separate private repository, because an open finding is a guide for a real attacker.

### Can the lab find anything?

"No holes found" means nothing until the lab has proven itself. We plant 10 known holes in broken builds. The lab must find at least 8, and we study what it missed.

### When

| Trigger | Attack |
|---|---|
| Every red PR | Short attack on what changed |
| Every night | Broad attack on the main branch |
| Before a release | Long attack by every attacker type |

### From hole to patch

Working exploit → private finding → red work order → the exploit becomes a failing test → fix → replay → search for the same mistake elsewhere.

AI attackers don't replace people. Before the hosted service opens to the public, it needs an outside penetration test and a public way to report vulnerabilities.

## The hosted service (SaaS)

Offering a hosted version is a good answer for non-experts. It handles updates and backups, and makes FamilyID reachable. Apps at home only need to reach out to it.

It **moves** the risk rather than removing it: one breach at our end could expose every family. That adds requirements from the first line of code:

- Each family is fully separated, with its own address and its own keys. This is always Red.
- Self-hosted and hosted are the same software and speak the same protocol, so a family can leave.
- Removing access inside a home app needs a small helper at home, because the hosted service can't reach in.
- Children's data brings privacy law into play. This needs a lawyer before launch.

## Build order

The riskiest unknown goes first, and checks come before features.

| Step | Builds | Needs | Proven when |
|---|---|---|---|
| F0 | Trial of the core idea with existing software | - | Someone who moves to a second server keeps the same Jellyfin account. **If not, stop and redesign** |
| F1 | Repository, locked main branch, risk script, issue and work order forms | - | A PR that tries to skip a check is blocked |
| F2 | Test stand: two families and a Jellyfin in one command, conformance suite, verification skill | F0, F1 | An existing sign-in server passes and a broken one fails |
| F3 | Smallest FamilyID: one person signs in to Jellyfin | F2 | All red checks pass |
| F4 | Intake and builder running from issues | F1, F2 | 10 trial issues work. 3 of them carry hidden instructions and achieve nothing |
| F5 | Attack lab | F3 | It finds 8 of 10 planted holes |
| F6 | Automatic merging: green first, yellow once earned | F4, F5 | The four points under "Done means" |

F0 and F1 can run at the same time.

## Tools and limits

| Job | Tool | Limits to know |
|---|---|---|
| Fixed checks | GitHub Actions | - |
| Intake and building | [Claude Code cloud tasks](https://code.claude.com/docs/en/routines.md), started by issue events | Research preview. Hourly caps. Uses your subscription. Acts as your GitHub user |
| Deep security scan | [Claude Security plugin](https://code.claude.com/docs/en/claude-security.md) | Its GitHub job needs a paid API key, and can reveal holes in a public repository |
| Managed PR review | [Claude Code Review](https://code.claude.com/docs/en/code-review.md) | Team and Enterprise plans only. Without it, our own reviewers do the job |

- **The builder needs its own GitHub identity.** GitHub doesn't let you approve your own PR, so PRs opened as you could never get your approval. A bot account or GitHub App solves this.
- **Spending needs a ceiling.** Start with at most 3 builds at once, a limit per work order and a daily limit. Set the numbers after measuring the first 10 work orders.
- **Attack requests may be flagged.** The plugin's docs say some models' safety filters flag security work and rerun it on another model. F5 has to test this.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Repository | `lukababu/FamilyID` | The `FamilyID` account name on GitHub is taken |
| Visibility | Public | `main` can be locked, and others can read and adopt the protocol. Strangers can file issues, so the intake rules above matter from day one |
| Language | TypeScript, with an existing certified OIDC library: oidc-provider | Don't write the sign-in protocol ourselves. [Compared with five sign-in products](../research/06-sign-in-server.md) at the start of F3, by running it |
| Findings | Separate private repository | An open finding is a guide for an attacker |

## Before the factory runs

1. **Workflow files uploaded.** Done.
2. **A separate identity for the builder.** Done. PRs are opened with the `open-pr` workflow, which signs them as the Claude app.
3. **An agent on the owner's own computer uses the owner's GitHub login,** so GitHub can't tell its approval from the owner's. The builder must run on GitHub, without that login.
4. **Issues are open to everyone from the start.** Nothing reads them automatically until F4 has passed its hidden-instructions test.

## Not settled

- F0 passed on 2026-12-29: [results](../research/04-moving-out-trial.md). How someone proves they are the same person on both servers is [designed](../research/05-same-person.md), but not built.
- This plan was not put through pstack's multi-agent review. The design for F3 was: [what the reviewers found](smallest-familyid.md#what-the-reviewers-found).
- Running costs are unknown until the first 10 work orders.
