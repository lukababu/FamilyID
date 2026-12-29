---
name: verify-sign-in
description: Prove a FamilyID change by running it against real servers in a sealed lab. Use before opening a PR that touches sign-in, sessions, tokens, permissions, moving out, or the trials and conformance tests themselves.
---

# Verify a sign-in change

"The tests pass" is not enough. Show that the change works on real servers, and that a test fails without it.

## 1. Run the stand

Docker must be running. Each command builds its own lab, takes 1 to 2 minutes and cleans up after itself.

| Command | What it proves |
|---|---|
| `trials/run.sh moving-out` | Someone who moves keeps their accounts, and nobody else gets them |
| `trials/run.sh same-person` | Known ways to take over an account during a move are blocked, or shown as open dangers |
| `conformance/run.sh` | The sign-in server follows the OpenID standard, and 12 faults are noticed |

Each must end with `0 unexpected`. The same runs are the `trials` and `openid` checks on every PR.

## 2. Break your change

1. Remove or reverse the protection you added.
2. Run the stand again. A check must fail, and its reason must be about your protection. A crash or a timeout elsewhere doesn't count.
3. Put the protection back and run once more.

For a sign-in rule, add the fault to `FAULTS` in `conformance/run.mjs`, so it is tried on every run. For anything else, add a check to a trial.

## 3. Report

Put in the PR: the commands you ran, their last lines, what you broke, and the line that caught it. Say what you didn't test.

## Traps we fell into

- **A warning can be a hole.** The OpenID suite only warns when a one-time code works twice. Never add to `ACCEPTED_WARNINGS` just to get a pass.
- **The OpenID suite misses things.** It passes a server that ignores PKCE, ignores the client secret, or returns another person's details. `ownChecks` covers those three.
- **One fault can hide the next.** Undo each fault and confirm the server works before trying another.
- **Refused too early.** A check may pass because something else said no first. Read the reason.
- **To look around**, run with `KEEP=1`. Remove the lab afterwards with `docker compose -p familyid-lab down -v` or `docker compose -p familyid-conformance down -v`.

The lab holds no real people, passwords or keys, and has no way out to the internet. Keep it that way, and never point it at a server someone uses.
