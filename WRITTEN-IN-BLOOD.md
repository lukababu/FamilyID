# Written in blood

Every rule here exists because something really failed. FamilyID guards people's families, so we pay for each lesson once.

- **A rule needs three parts:** what failed, the rule, and the guard that catches it next time. Only failures someone has seen or reproduced count.
- **A rule is added in the same PR as its fix.**
- **Only the owner can remove or weaken a rule.** A guard that gets in the way is not a reason.
- **An open security hole doesn't go here.** Fix it first, then write it down.

## 1. A check can be swapped for a fake

- **What failed:** a trial PR ([#4](https://github.com/lukababu/FamilyID/pull/4)) broke the risk rules and replaced the test command with one that always passes. GitHub was ready to merge it.
- **Rule:** changes to `.github/` and `factory/` need the owner's approval, even when every check passes.
- **Guard:** `CODEOWNERS` and `factory/main-ruleset.json`, enforced by GitHub since 2026-12-29 with no bypass for anyone. The same attack, repeated in [#14](https://github.com/lukababu/FamilyID/pull/14) and [#15](https://github.com/lukababu/FamilyID/pull/15), was blocked even though the fake checks passed.

## 2. A passing test proves nothing until it has failed

- **What failed:** 14 tests passed, but when 10 protections were broken on purpose, 2 of the breaks went unnoticed. It happened again in the [same-person trial](research/05-same-person.md): a check still passed with its protection removed, because a 10-second delay gave the same result.
- **Rule:** for every protection, break it and watch a test fail before trusting the test.
- **Guard:** the PR template asks for this proof. A person or reviewing agent checks it.

## 3. A username is not a person

- **What failed:** in the [moving-out trial](research/04-moving-out-trial.md), a renamed person lost their Jellyfin account, and the next person given the old name got it, with its history.
- **Rule:** apps recognize people by a permanent ID that is never changed or reused. Names are only for display.
- **Guard:** section 5 of `trials/moving-out.mjs`. The `trials` check runs it on every PR.

## 4. An app trusts one family only

- **What failed:** when Jellyfin trusted a second family's server directly, a visitor landed in a member's account and became an admin.
- **Rule:** an app trusts only the server of the family that owns it. Roles from another family's server are ignored.
- **Guard:** sections 2 and 4 of `trials/moving-out.mjs`, run on every PR by the `trials` check.

## 5. Blocking someone doesn't sign them out

- **What failed:** a blocked visitor's open Jellyfin session kept working.
- **Rule:** removing access isn't done until the person's open sessions in every app have ended, and FamilyID has checked.
- **Guard:** section 6 of `trials/moving-out.mjs`, run on every PR by the `trials` check.

## 6. Being signed in is not a yes

- **What failed:** in the [same-person trial](research/05-same-person.md), someone at an unlocked computer linked their own account to Alex's and kept access for good. On a shared computer, Kim was linked to the wrong person without seeing a sign-in page.
- **Rule:** changing how someone signs in needs a fresh sign-in at every server involved, enforced by the server.
- **Guard:** sections 1 and 2 of `trials/same-person.mjs`, run on every PR by the `trials` check.

## 7. An email address is not proof

- **What failed:** when accounts were matched by email, an outsider using a parent's address became that parent, with admin rights.
- **Rule:** accounts are never linked by email address, even one marked as verified.
- **Guard:** section 6 of `trials/same-person.mjs`, run on every PR by the `trials` check.

## 8. A web address is not a server

- **What failed:** after Elm's address passed to someone else, the new owner signed in as Sam.
- **Rule:** a connected server is recognized by the key stored when the families connected. An unknown key is refused.
- **Guard:** section 8 of `trials/same-person.mjs`, run on every PR by the `trials` check.

## 9. Close every old way in

- **What failed:** after Sam moved and the old password was deleted, "forgot password" still let someone with Sam's old mailbox back in.
- **Rule:** once someone has moved, nothing at the old server signs them in. That includes every kind of reset and recovery.
- **Guard:** section 7 of `trials/same-person.mjs` shows the danger. **There is no protection yet:** FamilyID has to build it.

## 10. A check that has never run is not a check

- **What failed:** the risk check was merged without ever having run on GitHub. It failed on first use, because GitHub blocks its trigger on public repositories by default.
- **Rule:** before anything relies on a check, watch it run on GitHub: once on a PR it should accept and once on a PR it should stop.
- **Guard:** trial PRs, opened and closed by hand. For the risk check: [#7](https://github.com/lukababu/FamilyID/pull/7), [#8](https://github.com/lukababu/FamilyID/pull/8) and [#9](https://github.com/lukababu/FamilyID/pull/9).

## 11. "Done" from an AI is not proof

- **What failed:** the workflow that opens PRs reported success, but no PR existed. The model had stopped without running its one command.
- **Rule:** every step an AI does is followed by a plain script that checks the result and fails if it isn't there.
- **Guard:** the last step of `open-pr.yml`. Since 2026-12-30 a fixed command opens the PR, and Claude is only the backup.

## 12. Passing the official tests is not enough

- **What failed:** a sign-in server that returned another person's details, ignored PKCE or accepted any app secret passed every OpenID Foundation test we ran. For a one-time code that worked twice, the tests gave only a warning.
- **Rule:** every warning counts as a failure unless `ACCEPTED_WARNINGS` lists it with a reason. What the official tests miss gets a check of our own.
- **Guard:** `ownChecks` and `FAULTS` in `conformance/run.mjs`, run on every PR by the `openid` check.

## 13. The owner's login is not the owner

- **What failed:** `main` needed the owner's approval, but GitHub doesn't ask for it when the PR was opened under the owner's own login. Agents on the owner's computer use that login, so one could have merged its own work. We saw it on [#18](https://github.com/lukababu/FamilyID/pull/18), which GitHub listed as mergeable.
- **Rule:** every PR needs one approval, whatever it changes, and nobody can approve their own. Changes go through the app, then the owner.
- **Exception, asked for by the owner on 2026-12-30:** after the owner says yes to one exact PR in chat, the agent they are talking to may submit that approval and merge. GitHub can't tell this from an agent acting alone, so the approval must say who submitted it and when the owner said yes.
- **Guard:** `required_approving_review_count` in `factory/main-ruleset.json`, live since 2026-12-30. [#19](https://github.com/lukababu/FamilyID/pull/19), opened under the owner's login with every check passing, was blocked.

## 14. A list of allowed commands is not a limit

- **What failed:** `open-pr.yml` listed one allowed command, and we believed Claude could run nothing else. The action starts Claude in auto mode, where other commands are reviewed instead of refused. In our test, Claude ran a different command 10 times out of 10. Only the owner could start this workflow, and it read no outside text.
- **Rule:** every Claude step in a workflow sets `--permission-mode dontAsk`. Before relying on a limit, try to break it.
- **Guard:** `factory/workflows.test.mjs`, run on every PR by the `tests` check. With `dontAsk`, the different command was refused 10 times out of 10.
