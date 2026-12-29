# Design principles

**Approved by the owner on 2026-12-29.** Agents may propose changes. Only the owner approves them.

They settle a tradeoff when nothing else does. The earlier one wins. Read them before proposing options, name the one to three that matter, and say what each changed.

[WRITTEN-IN-BLOOD.md](WRITTEN-IN-BLOOD.md) is different: it lists what must never happen again. Those rules hold even where a principle would allow more.

## P1 — Locked out beats broken into

**Rule:** When we can't tell whether someone is who they say, we refuse, even if that locks out the right person.
**Because:** a family can fix a lockout by talking to each other. A stolen account can't be undone.
**Example:** an account with the same email address is never linked automatically, even when the other server says the address is verified.

## P2 — The family that owns the app decides

**Rule:** When two families' servers disagree about what someone may do, the one that owns the app wins.
**Because:** it is their photos and their films. Nobody else's server should be able to open them.
**Example:** a visitor who is an admin at home gets no admin rights here.

## P3 — Trust goes one way

**Rule:** When it would be handier for two servers to trust each other, we still grant each direction separately.
**Because:** moving out must not leave a way back into the new home.
**Example:** after a move, the new server can sign the person in at the old family. The old family can never sign anyone in at the new server.

## P4 — A responsible adult says yes before someone leaves

**Rule:** When a member's independence conflicts with the family's say, the family's say wins. A head of household approves an adult's move, and any one guardian approves a child's.
**Because:** the owner decided this on 2026-12-29. It also stops a stolen account from leaving with the family's access.
**Example:** "adults can leave without asking" was rejected.

## P5 — Everyone affected is told

**Rule:** When a change of access could be quiet or visible, we make it visible, even if that is awkward.
**Because:** with one approval being enough, a notice is the only protection the others have.
**Example:** when one guardian approves a child's move, every other guardian is told at once.

## P6 — Nothing old goes until the new works

**Rule:** When a fast change conflicts with one that can be stopped, we choose the one that can be stopped.
**Because:** people lose accounts halfway through a move.
**Example:** the old way in is deleted 7 days after a move, not at the moment of the move.

## P7 — Standards for sign-in, our own code only for the family

**Rule:** When our own format would fit better than a standard, we use the standard for anything that proves who someone is.
**Because:** sign-in mistakes are easy to make and hard to see, and apps already understand OIDC.
**Example:** a "moving ticket" signed in our own format was rejected. Two ordinary OIDC sign-ins do the job.

## Changelog

- 2026-12-29: approved by the owner without changes.
- 2026-12-29: first draft, taken from the research, the two lab trials and the owner's answers on moving out. Structure follows the [design-principles skill](https://github.com/frankchu91/elemental-agent-skills).
