// canon 3.2 (experimental): `interface.md` — the interface definition. Two rules read
// it: ENUM-INVALID (a feature's importance is one of four values; integrity) and
// INTERFACE-INCOMPLETE (a block lacks what the canon requires; advisory). Both run
// only where an interface.md exists, and never in drafts/.

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../src/engine/run.ts";
import { REGISTRY_BY_ID } from "../src/engine/rules.ts";
import { fx } from "./support.ts";

const SPEC = (slug: string): string =>
  `---\nslug: ${slug}\ntype: feature\ndecider: jane\n---\n\n## Intent\nx\n\n## Goal\nx\n\n## Acceptance checks\n- x\n`;

const VALID = `## packing
platforms: phone
who: a runner packing orders indoors, gloves on
came_for: what goes in the next order
how_often: every two or three minutes
features:
- mark-packed | primary | pack an order, step 3
- order-number | frequent | always
- help | rare | always
states:
- an order to pack
- nothing waiting

### pack an order
trigger: the runner is free and an order is waiting
steps:
- reads the order number
- marks the order packed
done_when: the order shows as packed
how_often: every two or three minutes
`;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "specline-interface-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const spec = (slug: string, dir = "specs"): void => {
    put(`docs/${dir}/${slug}/spec.md`, SPEC(slug));
    put(`docs/${dir}/${slug}/relations.md`, "depends_on: none\n");
  };
  const check = (changed: string[] = []) => run(root, { changed, now: "2026-06-14" });
  return { put, spec, check };
}
const only = (r: ReturnType<typeof run>, id: string) => r.findings.filter((f) => f.rule_id === id);

test("a complete valid interface.md gives no findings", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID);
  const r = f.check();
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 2));
});

test("an importance outside the four is ENUM-INVALID: an error on the feature's line, in specs/", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID.replace("order-number | frequent", "order-number | sometimes"));
  const r = f.check(["docs/specs/packing-screen/interface.md"]);
  const found = only(r, "ENUM-INVALID");
  assert.equal(found.length, 1, JSON.stringify(r.findings, null, 2));
  assert.equal(found[0]!.severity, "error");
  assert.equal(found[0]!.file, "docs/specs/packing-screen/interface.md");
  assert.equal(found[0]!.line, 8);
  assert.equal(found[0]!.location, "spec");
  assert.equal(only(r, "INTERFACE-INCOMPLETE").length, 0, "present-but-invalid is ENUM-INVALID only");
  assert.equal(r.summary.errors, 1);
});

test("ENUM-INVALID is quarantined like any spec-scoped error: a warning unless the spec is in --changed", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID.replace("| rare |", "| trivial |"));
  const r = f.check();
  assert.equal(only(r, "ENUM-INVALID")[0]!.severity, "warning");
  assert.equal(r.summary.errors, 0);
});

test("an invalid importance in knowledge/ is ENUM-INVALID", (t) => {
  const f = fixture(t);
  f.spec("packing-screen", "knowledge");
  f.put("docs/knowledge/packing-screen/interface.md", VALID.replace("| primary |", "| main |"));
  const found = only(f.check(), "ENUM-INVALID");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.file, "docs/knowledge/packing-screen/interface.md");
  assert.equal(found[0]!.line, 7);
  assert.equal(found[0]!.location, "knowledge");
});

test("a new surface without `who` is INTERFACE-INCOMPLETE (warning)", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID.replace(/^who:.*\n/m, ""));
  const found = only(f.check(), "INTERFACE-INCOMPLETE");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "warning");
  assert.equal(found[0]!.line, 1);
  assert.ok(found[0]!.message.includes("who"));
});

test("a block for a surface already in a knowledge/*/interface.md may omit who, came_for and features", (t) => {
  const f = fixture(t);
  f.spec("packing-v1", "knowledge");
  f.put("docs/knowledge/packing-v1/interface.md", VALID);
  f.spec("packing-v2");
  f.put("docs/specs/packing-v2/interface.md", "## packing\nplatforms: phone\n");
  const r = f.check();
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 2));
});

test("a feature line with no `when` is INTERFACE-INCOMPLETE; with no importance, INTERFACE-INCOMPLETE only", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md",
    VALID.replace("- order-number | frequent | always", "- order-number | frequent").replace("- help | rare | always", "- help |  | always"));
  const r = f.check();
  const found = only(r, "INTERFACE-INCOMPLETE");
  assert.deepEqual(found.map((x) => x.line), [8, 9]);
  assert.ok(found[0]!.message.includes("when"));
  assert.ok(found[1]!.message.includes("importance"));
  assert.equal(only(r, "ENUM-INVALID").length, 0);
});

test("a feature id twice in one block is INTERFACE-INCOMPLETE on the second line", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID.replace("- help | rare | always", "- help | rare | always\n- order-number | rare | always"));
  const found = only(f.check(), "INTERFACE-INCOMPLETE");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.line, 10);
  assert.ok(found[0]!.message.includes("twice"));
});

test("a workflow with no trigger is INTERFACE-INCOMPLETE", (t) => {
  const f = fixture(t);
  f.spec("packing-screen");
  f.put("docs/specs/packing-screen/interface.md", VALID.replace(/^trigger:.*\n/m, ""));
  const found = only(f.check(), "INTERFACE-INCOMPLETE");
  assert.equal(found.length, 1);
  assert.ok(found[0]!.message.includes("trigger"));
  assert.equal(found[0]!.line, 14);
});

test("a broken interface.md in drafts/ gives nothing", (t) => {
  const f = fixture(t);
  f.put("docs/drafts/packing-screen/spec.md", SPEC("packing-screen"));
  f.put("docs/drafts/packing-screen/interface.md", "## packing\nfeatures:\n- a | bogus\n- a | rare | always\n\n### flow\n");
  const r = f.check();
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 2));
});

test("a repo with no interface.md produces no interface findings", () => {
  const r = run(fx("clean"), { changed: [], now: "2026-06-14" });
  assert.equal(r.findings.filter((x) => x.rule_id === "INTERFACE-INCOMPLETE").length, 0);
  assert.equal(r.summary.errors, 0);
});

test("the registry lists INTERFACE-INCOMPLETE as a Part 1 advisory warning, scoped to the spec", () => {
  assert.deepEqual(REGISTRY_BY_ID.get("INTERFACE-INCOMPLETE"),
    { rule_id: "INTERFACE-INCOMPLETE", severity: "warning", scope: "spec", part: 1 });
});
