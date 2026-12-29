# When someone moves out, how do we know it's the same person?

**They sign in at both servers in one sitting, and then someone in the family confirms it's really them.** The first half is ordinary OIDC. The second half is ours to build.

If this step is wrong, an attacker "moves out" as someone else and keeps their account for good. So we attacked it first, with existing software, before designing it.

## What the attacks showed

Same lab as [the moving-out trial](04-moving-out-trial.md): two Keycloak 26.8.4 servers and a Jellyfin. Run it with [`trials/run.sh same-person`](../trials/run.sh).

| Attack | Without protection | With protection |
|---|---|---|
| Someone uses Alex's unlocked computer to link their own account | **Took over Alex's account.** This is Keycloak's default for 5 minutes after signing in | Oak asks for Alex's password first |
| A shared family computer where another person is still signed in at Elm | **Kim was linked to the wrong person** without seeing a sign-in page. Also the default | Elm asks who it is |
| Another member sends Sam a prepared link | - | Refused: it works only in the browser that started it |
| The attacker's Elm account has Dana's email address | **Became Dana, a Jellyfin admin,** when Oak was set to match by email | Stopped by default |
| "Forgot password" at Oak, using Sam's old mailbox | **Got back into Sam's account** after the move | Not solved by settings. FamilyID must close it |
| Someone else gets Elm's web address and claims Sam's ID | **Got into Sam's account** when Oak trusted the address alone | Refused when Oak remembers Elm's key |
| One Elm account is linked to two people at Oak | - | Refused |

## The design

Sam moves from Oak to Elm.

1. **Sam asks to move.** Sam opens Oak, types Elm's address and signs in again, even if already signed in.
2. **The servers meet.** Oak stores Elm's address and key. From now on the key is what counts, not the address.
3. **Sam signs in at Elm.** Oak sends Sam there with a normal OIDC sign-in, and Elm always asks who it is.
4. **Sam confirms.** Back in the same browser, Oak shows both accounts and one sentence: "Whoever controls this account at Elm will be you in this family's apps."
5. **A head of household approves.** Sam's screen shows a short code. Sam reads it out, and the approver signs in again and picks the matching one. This stops an approver from accepting an attacker's request by mistake. The request ends after 24 hours.
6. **Oak switches over.** Sam's record keeps its ID, so every app account stays. All of Sam's open sessions end, in Oak and in every app. Everyone affected is told.
7. **The old way in closes.** Sam's old password, passkeys and "forgot password" open nothing from this moment. For 7 days they can do one thing: report "this wasn't me". Then they are deleted.

**"This wasn't me"** freezes the account: neither the old nor the new way in works until a head of household has talked to Sam. An attacker could use this to lock Sam out for a while. Under P1 that is better than guessing who is telling the truth.

### Who approves

| Who moves | Who must say yes | Who is told |
|---|---|---|
| An adult | A head of household | The person and all heads of household |
| A child | Any one guardian | The child, every other guardian and all heads of household |
| A head of household | Another head of household | All heads of household |

**Nobody approves their own move.** The only head of household has to make someone else head first.

### If Elm is lost for good

A head of household can let Sam back in at Oak after checking in person that it's Sam. Oak first cuts the link to Elm, then gives Sam a new sign-in, and everyone affected is told. In the lab, Sam got the same Jellyfin account back, the new password opened nothing at Elm, and whoever ran Elm's address by then got nothing.

### What Oak stores

| Field | Rule |
|---|---|
| Permanent ID | Never changes and is never reused. Apps know only this |
| Where the person signs in | Here, or at one other server: its address, its key, and the person's ID there |
| Move status | none, waiting for approval, moved, frozen |

One account elsewhere belongs to at most one person here.

## How the principles shaped it

| Principle | What it decided |
|---|---|
| [P1](../PRINCIPLES.md) Locked out beats broken into | A disputed move freezes both ways in, instead of giving the account back to whoever holds the old password |
| P3 Trust goes one way | The approval and the way back in work only at Oak. Nothing gives Oak a way into Elm |
| P7 Standards for sign-in | No moving ticket of our own |

**One conflict:** P6 says to keep the old way in until the new one has proved itself. P1 says a spare way in is a risk. P1 ranks higher, so the old way in can only raise the alarm.

## What this can't stop

- **Someone with Sam's password who also fools the approver.** The code read aloud is there to make that hard.
- **The people who run a server.** Elm's operator can sign in as Sam at Oak, because that is what moving means. Oak's operator can always open Sam's account in Oak's own apps.
- **One guardian moving a child against the other's wishes.** The other guardian is told and can't block it. This follows from the choice that one guardian is enough.
- **An adult whose head of household refuses.** They can still start their own FamilyID from scratch, but without their accounts in the family's apps.

## Can the trial be trusted?

- All 24 checks came out as expected in three full runs of the final version, each from scratch.
- 7 protections were then broken on purpose, one per run. The trial noticed all 7, but only after a fix. At first it missed the one about Elm's key: Keycloak waits 10 seconds before fetching changed keys, so the attacker was refused either way. The check now waits longer than that.
- Keycloak has no switch to turn off its protection against prepared links, so that one couldn't be broken. Instead, the trial shows the link was live: it worked in the browser that started it.

**Not tested, because it doesn't exist yet:** the approval and its code, the notices, the freeze, and closing "forgot password". Each needs a test that fails first when FamilyID is built.

## Still open

1. Does the other guardian stay a guardian on the child's new server?
2. How does Elm replace its key without looking like an attacker? The new key could be signed by the old one.
3. How do we reach Sam with a notice if the only address we have is one an attacker controls?
