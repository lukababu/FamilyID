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
