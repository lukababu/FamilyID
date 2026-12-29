# Can someone move out and keep their account?

**Yes.** Sam moved from one family's sign-in server to another and kept the same Jellyfin account and watch history. This used existing software and no FamilyID code.

It works only if FamilyID follows three rules, because the default settings are unsafe:

1. **Match people by permanent ID, never by username.** Jellyfin's sign-in plugin uses the username by default.
2. **An app trusts only its own family's server.** Visitors come through that server.
3. **Disconnecting must also end open sessions in each app.** Blocking the sign-in isn't enough.

Run on 2026-12-29 with two Keycloak 26.8.4 servers, Jellyfin 12.4 and [jellyfin-plugin-sso](https://github.com/K0lin/jellyfin-plugin-sso) 5.1.1. Repeat it with [`trials/f0-moving-out/run.sh`](../trials/f0-moving-out/run.sh). It needs Docker and takes under a minute once the images are downloaded.

## The setup

- **Oak** owns Jellyfin. Dana is the parent, and Alex and Sam are members.
- **Elm** is another family on its own server. Sam moves there. Elm also has a different Alex, who visits Oak.
- Jellyfin trusts only Oak. Oak passes visitors on to Elm to sign in.

## What held

| Question | Result |
|---|---|
| Sam moves to Elm | Same Jellyfin account and history. The old Oak password stops working |
| Oak limits Sam after the move | Sam sees only the shared library, in the same account |
| Sam changes their Elm username to `dana` | Still Sam's account, and nothing of Dana's |
| Two people called Alex | Two accounts. The visitor is shown as `alex.elm` |
| The visitor is an admin at Elm | No admin rights at Oak |
| Oak blocks one visitor | They can't sign in again. Sam still can |
| Oak disconnects Elm | Nobody gets in through Elm, even with a sign-in link saved earlier. Dana is unaffected |

## What goes wrong without the rules

| Mistake | What happened |
|---|---|
| Jellyfin trusts Elm directly | Elm's Alex landed in Oak's Alex's account, as a Jellyfin admin |
| Matching by username, and a person is renamed | They lost their account and got an empty one |
| Matching by username, and the old name is given to someone new | The new person got the old account and its history |
| Oak blocks a visitor who is already signed in | Their open Jellyfin session kept working until the account was disabled in Jellyfin too |

Matching by ID fixes the two username problems. Jellyfin then shows a long ID as the person's name, so FamilyID has to set a readable name through Jellyfin's API. That worked, and the account stayed matched.

## Can the trial be trusted?

- All 29 checks came out as expected in six full runs, each from scratch.
- 10 protections were then broken on purpose, one per run. The trial noticed all 10. For example, when Oak trusted the roles Elm sends, the visitor became an admin and the check failed.
- Two early runs stopped during setup because Jellyfin had missed a test film. Overlapping library scans were the likely cause. It hasn't happened in 14 runs since the script was changed to a single scan.

## What this doesn't show

- **How Sam proves they are the same person on both servers.** The script linked the two accounts as an administrator. In FamilyID this step is where an attacker would strike: linking the wrong person hands over the account. It is the most important thing to design next.
- **Jellyfin's phone and TV apps.** The plugin supports only the web interface.
- **Other apps, and other sign-in servers.** Both servers were Keycloak.
- **Existing accounts.** Changing a running Jellyfin from username matching to ID matching wasn't tried.
- **Oak being offline.** Sam needs both servers to reach Oak's Jellyfin.
- **HTTPS.** The sealed lab used plain HTTP.
