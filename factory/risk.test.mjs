import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { assess, changedFiles, codeowners, loadRules } from "./risk.mjs";

const rules = loadRules();

// Runs a change through real git, the way CI does.
function riskOf(t, before, change) {
  const cwd = mkdtempSync(join(tmpdir(), "risk-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  const write = (path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const commit = (message) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", message);
  };
  git("init", "-qb", "main");
  for (const [path, text] of Object.entries(before)) write(path, text);
  commit("before");
  git("switch", "-qc", "change");
  change({ cwd, git, write });
  commit("change");
  return assess(changedFiles("main", "change", cwd), rules).level;
}

const start = { "README.md": "hi", "docs/a.md": "a", "src/session.ts": "code", "factory/risk.json": "{}" };

test("a wording change is green", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("docs/a.md", "b")), "green");
});

test("a plan change is yellow", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("plans/x.md", "b")), "yellow");
});

test("code that no rule names is red", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("src/new.ts", "x")), "red");
});

test("one red file makes the whole change red", (t) => {
  const change = ({ write }) => {
    write("docs/a.md", "b");
    write("src/session.ts", "changed");
  };
  assert.equal(riskOf(t, start, change), "red");
});

test("changing the factory's own rules is red", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("factory/risk.json", '{"red":[]}')), "red");
});

test("changing a workflow is red", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write(".github/workflows/x.yml", "x")), "red");
});

test("deleting code is red", (t) => {
  assert.equal(riskOf(t, start, ({ git }) => git("rm", "-q", "src/session.ts")), "red");
});

test("moving code into docs is red", (t) => {
  assert.equal(riskOf(t, start, ({ git }) => git("mv", "src/session.ts", "docs/session.md")), "red");
});

test("agent instructions hidden in docs are red, whatever their case", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("docs/CLAUDE.md", "x")), "red");
  assert.equal(riskOf(t, start, ({ write }) => write("docs/claude.md", "x")), "red");
});

test("a script in docs is red", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("docs/build.js", "x")), "red");
});

test("a link with a harmless name is red", (t) => {
  assert.equal(riskOf(t, start, ({ cwd }) => symlinkSync("../src/session.ts", join(cwd, "docs/b.md"))), "red");
});

test("a file name with a line break can't disguise code", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("src/x.ts\ndocs/a.md", "x")), "red");
});

test("moving a page within docs is green", (t) => {
  assert.equal(riskOf(t, start, ({ git }) => git("mv", "docs/a.md", "docs/b.md")), "green");
});

test("a page with a non-English name is green", (t) => {
  assert.equal(riskOf(t, start, ({ write }) => write("docs/ოჯახი.md", "x")), "green");
});

test("an empty change is red", () => {
  assert.equal(assess([], rules).level, "red");
});

test("CODEOWNERS matches the rules", () => {
  const file = readFileSync(new URL("../.github/CODEOWNERS", import.meta.url), "utf8");
  assert.equal(file, codeowners(rules));
});
