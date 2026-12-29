# Written in blood

Every rule here exists because something really failed. FamilyID guards people's families, so we pay for each lesson once.

- **A rule needs three parts:** what failed, the rule, and the guard that catches it next time. Only failures someone has seen or reproduced count.
- **A rule is added in the same PR as its fix.**
- **Only the owner can remove or weaken a rule.** A guard that gets in the way is not a reason.
- **An open security hole doesn't go here.** Fix it first, then write it down.

## 1. A check can be swapped for a fake

- **What failed:** a trial PR ([#4](https://github.com/lukababu/FamilyID/pull/4)) broke the risk rules and replaced the test command with one that always passes. GitHub was ready to merge it.
- **Rule:** changes to `.github/` and `factory/` need the owner's approval, even when every check passes.
- **Guard:** `CODEOWNERS`. **Not enforced yet:** it needs a separate GitHub identity for the builder.

## 2. A passing test proves nothing until it has failed

- **What failed:** 14 tests passed, but when 10 protections were broken on purpose, 2 of the breaks went unnoticed.
- **Rule:** for every protection, break it and watch a test fail before trusting the test.
- **Guard:** the PR template asks for this proof. A person or reviewing agent checks it.

## 3. A username is not a person

- **What failed:** in the [moving-out trial](research/04-moving-out-trial.md), a renamed person lost their Jellyfin account, and the next person given the old name got it, with its history.
- **Rule:** apps recognize people by a permanent ID that is never changed or reused. Names are only for display.
- **Guard:** section 5 of `trials/f0-moving-out`. It is run by hand until the F2 test stand exists.

## 4. An app trusts one family only

- **What failed:** when Jellyfin trusted a second family's server directly, a visitor landed in a member's account and became an admin.
- **Rule:** an app trusts only the server of the family that owns it. Roles from another family's server are ignored.
- **Guard:** sections 2 and 4 of `trials/f0-moving-out`, run by hand for now.

## 5. Blocking someone doesn't sign them out

- **What failed:** a blocked visitor's open Jellyfin session kept working.
- **Rule:** removing access isn't done until the person's open sessions in every app have ended, and FamilyID has checked.
- **Guard:** section 6 of `trials/f0-moving-out`, run by hand for now.
