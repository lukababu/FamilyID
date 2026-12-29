import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const folder = new URL("../.github/workflows/", import.meta.url);

// Without this flag the action uses auto mode, where Claude can also run commands that aren't on its list.
test("every Claude step refuses commands that aren't on its list", () => {
  const steps = readdirSync(folder).flatMap((file) =>
    readFileSync(new URL(file, folder), "utf8")
      .split(/^ *- /m)
      .filter((step) => step.includes("anthropics/claude-code-action@"))
      .map((step) => ({ file, args: step.match(/^ *claude_args: (.*)$/m)?.[1] ?? "" })),
  );
  assert.ok(steps.length > 0, "found no Claude steps, so this test checks nothing");
  for (const { file, args } of steps) {
    assert.deepEqual(args.match(/--permission-mode[ =]\S+/g), ["--permission-mode dontAsk"], file);
  }
});
