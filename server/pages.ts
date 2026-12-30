export const text = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

// `body` is HTML. Anything in it that we didn't write goes through `text` first.
export const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${text(title)}</title>
<h1>${text(title)}</h1>
${body}
</html>`;

export const signInPage = (uid: string, app: string, problem = "") =>
  page(
    `Sign in to ${app}`,
    `${problem && `<p role="alert">${text(problem)}</p>`}
<form id="sign-in" method="post" action="/sign-in/${text(uid)}">
<p><label>Name <input id="name" name="name" autocomplete="username" autocapitalize="none" required autofocus></label></p>
<p><label>Password <input id="password" name="password" type="password" autocomplete="current-password" required></label></p>
<p><button id="go">Sign in</button></p>
</form>`,
  );

export const signOutLink = `<p><a href="/session/end">Sign out of FamilyID</a></p>`;
