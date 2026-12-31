// What a trial found. "Must hold" is a promise. "Known danger" is something we want to keep seeing until it is solved.
const results = [];
function check(kind, name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ kind, ok });
  console.log(`${ok ? "as expected" : "UNEXPECTED "}  [${kind}] ${name}${ok ? "" : `\n    got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}
export const holds = (name, actual, expected = true) => check("must hold", name, actual, expected);
export const breaks = (name, actual, expected = true) => check("known danger", name, actual, expected);
export const section = (title) => console.log(`\n${title}`);

export function finish() {
  const odd = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length} checks, ${odd} unexpected`);
  process.exit(odd ? 1 : 0);
}
