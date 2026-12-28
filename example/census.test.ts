// Each test is a way this kind of check can report "fine" when it should not.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { census } from "./census.ts";

const job = (key: string, clock: string | number, file = "mail.ts") =>
  typeof clock === "string" ? { key, file, cron: clock } : { key, file, everyMs: clock };
const dots = { file: "mail.ts", everyMs: 1000, why: "progress dots" };
const check = (text: string, ...jobs: object[]) => census([{ file: "mail.ts", text }], { jobs });
const said = (report: { problems: string[] }) => report.problems.join("\n");

test("code and registry agree, lookalikes aside: ok", () => {
  const mail = `import cron from "node-cron";
    let timer: ReturnType<typeof setInterval>;
    if (typeof setInterval !== "function") throw new Error("no timers");
    timer = setInterval(spin, 1000);
    cron.schedule("*/5 * * * *", poll);`;
  const report = census(
    [
      { file: "mail.ts", text: mail },
      { file: "ops/backup.ts", text: "const HOUR = 60 * 60 * 1000;\nsetInterval(copy, 24 * HOUR);" },
      { file: "report.ts", text: 'import { schedule } from "node-cron";\nconst AT = 7;\nschedule(`0 ${AT}  * * 1`, send);' },
      { file: "label.ts", text: 'import { schedule } from "node-cron";\nconst label = (schedule: string) => ({ schedule });' },
    ],
    {
      jobs: [job("poll", "*/5 * * * *"), job("backup", 86_400_000, "ops/backup.ts"), job("weekly", "0 7 * * 1", "report.ts")],
      ignore: [dots],
    },
  );
  assert.deepEqual(report, { status: "ok", clocks: 4, problems: [], unchecked: [] });
});

test("a job nobody registered is found, however the scheduler was imported", () => {
  const forms = [
    'import timer from "node-cron"; timer.schedule("0 1 * * *", f);',
    'import * as nc from "node-cron"; nc.schedule("0 1 * * *", f);',
    'import { schedule } from "node-cron"; schedule("0 1 * * *", f);',
    'import { schedule as every } from "node-cron"; every("0 1 * * *", f);',
    'import { default as c } from "node-cron"; c.schedule("0 1 * * *", f);',
    "setInterval(f, 500);",
    "globalThis.setInterval(f, 500);",
    'window["setInterval"](f, 500);',
    'import { setInterval as every } from "node:timers"; every(f, 500);',
    'import * as timers from "node:timers"; timers.setInterval(f, 500);',
  ];
  for (const form of forms) {
    assert.match(said(check(form)), /^mail\.ts: not in the registry: code has (cron "0 1 \* \* \*"|every 500 ms) at line 1$/, form);
  }
});

test("the job is gone and only comments and strings still mention it", () => {
  const text = [
    'import cron from "node-cron";',
    '// cron.schedule("0 3 * * *", backup);',
    "/* setInterval(spin, 1000); */",
    `const help = 'cron.schedule("0 3 * * *", backup)';`,
    "const more = `setInterval(spin, 1000)`;",
  ].join("\n");
  const report = check(text, job("backup", "0 3 * * *"), job("spin", 1000));
  assert.equal(report.clocks, 0);
  assert.match(said(report), /not in the code: registry has cron "0 3 \* \* \*" as "backup"/);
  assert.match(said(report), /not in the code: registry has every 1000 ms as "spin"/);
});

test("the clock was changed: one mismatch, not two problems", () => {
  const report = check('import cron from "node-cron";\ncron.schedule("0 4 * * *", f);', job("backup", "0 3 * * *"));
  assert.deepEqual(report.problems, [
    'mail.ts: clock differs: code has cron "0 4 * * *" at line 2; registry has cron "0 3 * * *" as "backup"',
  ]);
});

test("two jobs on one clock and one entry: the second is not covered", () => {
  const text = "setInterval(poll, 1000);\nsetInterval(flush, 1000);";
  assert.deepEqual(check(text, job("poll", 1000)).problems, ["mail.ts: not in the registry: code has every 1000 ms at line 2"]);
  assert.equal(check(text, job("poll", 1000), job("flush", 1000)).status, "ok");
  assert.equal(census([{ file: "mail.ts", text }], { jobs: [], ignore: [dots] }).status, "mismatch");
});

test("the right clock in another file does not count", () => {
  assert.equal(check("setInterval(f, 1000);", job("poll", 1000, "backup.ts")).problems.length, 2);
});

test("an ignore rule that matches nothing is reported, before it swallows a new interval", () => {
  const report = census([{ file: "mail.ts", text: "" }], { jobs: [], ignore: [dots] });
  assert.deepEqual(report.problems, ['mail.ts: not in the code: registry has every 1000 ms ignored as "progress dots"']);
});

test("a clock that cannot be worked out is a problem with file and line, never skipped", () => {
  const unreadable = [
    "setInterval(f, config.ms);",
    "setInterval(f, delay());",
    "setInterval(f);",
    "let ms = 5; ms = 10; setInterval(f, ms);",
    'import { MS } from "./timing.ts"; setInterval(f, MS);',
    "const start = (ms: number) => setInterval(f, ms);",
    'import cron from "node-cron"; cron.schedule(process.env.CRON!, f);',
  ];
  for (const line of unreadable) assert.match(said(check(`\n${line}`)), /^mail\.ts:2: cannot read this clock: /, line);
});

test("a parameter hides a constant of the same name: the outer value is not borrowed", () => {
  const report = check("const MS = 1000;\nfunction start(MS: number) { setInterval(f, MS); }", job("poll", 1000));
  assert.match(said(report), /mail\.ts:2: cannot read this clock: MS/);
  assert.match(said(report), /not in the code: registry has every 1000 ms as "poll"/);
});

test("a scheduler passed on by another route is reported, since its calls cannot be seen", () => {
  const routes = [
    "const every = setInterval; every(f, 5);",
    "register(setInterval);",
    "run({ setInterval });",
    'import { schedule } from "node-cron"; run({ schedule });',
    "const { setInterval: every } = globalThis;",
    'import cron from "node-cron"; const { schedule } = cron; schedule("0 1 * * *", f);',
    'import cron from "node-cron"; const run = cron.schedule.bind(cron);',
    'import cron from "node-cron"; register(cron);',
    'import cron from "node-cron"; cron.createTask("0 1 * * *", f).start();',
    'import { createTask } from "node-cron"; createTask("0 1 * * *", f).start();',
    'import { schedule } from "node-cron"; export { schedule };',
    'import cron from "node-cron"; export default cron;',
    'const cron = require("node-cron"); cron.schedule("0 1 * * *", f);',
    'export {}; const cron = await import("node-cron");',
    'export * from "node-cron";',
    'import cron = require("node-cron");',
    'const cron = createRequire(import.meta.url)("node-cron"); cron.schedule("0 1 * * *", f);',
  ];
  for (const route of routes) assert.match(said(check(route)), /cannot follow this use of a scheduler/, route);
});

test("a malformed registry entry is a problem", () => {
  const good = job("poll", 1000);
  const bad = [
    [good, good], // duplicate key
    [{ ...good, cron: "0 1 * * *" }], // both clocks
    [{ key: "poll", file: "mail.ts" }], // neither
    [{ ...good, everyMs: "1000" }],
    [{ file: "mail.ts", everyMs: 1000 }], // no key
    [null],
  ];
  const text = "setInterval(f, 1000);\nsetInterval(g, 1000);".split("\n");
  for (const jobs of bad) {
    const report = check(text.slice(0, jobs.length).join("\n"), ...(jobs as object[]));
    assert.match(said(report), /registry: (duplicate key "poll"|bad entry)/, JSON.stringify(jobs));
  }
  const unexplained = census([{ file: "mail.ts", text: text[0] }], { jobs: [], ignore: [{ file: "mail.ts", everyMs: 1000 }] });
  assert.match(said(unexplained), /registry: bad entry \{"file":"mail.ts","everyMs":1000\}/);
});

test("a registry of the wrong shape was never compared: could not check", () => {
  for (const registry of [null, {}, [], { job: [] }, { jobs: {} }, { jobs: [], ignore: {} }]) {
    assert.equal(census([{ file: "mail.ts", text: "" }], registry).status, "unchecked", JSON.stringify(registry));
  }
});

test("no source file at all is not a clean result", () => {
  assert.equal(census([], { jobs: [] }).status, "unchecked");
});

test("an unreadable or unparsable file: could not check, and its jobs are not called missing", () => {
  const sources = [
    { file: "mail.ts", error: "EACCES: permission denied" },
    { file: "ops", error: "EACCES: permission denied" }, // a whole folder
    { file: "copy.ts", text: "setInterval(copy, 1000" },
    { file: "poll.ts", text: "setInterval(f, 7);\nsetInterval(g, 8);" },
  ];
  const entries = [job("a", 1000), job("b", 1000, "ops/backup.ts"), job("c", 1000, "copy.ts"), job("d", 7, "poll.ts")];
  const report = census(sources, { jobs: entries });
  assert.equal(report.status, "unchecked"); // even though there is a mismatch as well
  assert.deepEqual(report.problems, ["poll.ts: not in the registry: code has every 8 ms at line 2"]);
  assert.equal(report.unchecked.length, 3);
  assert.match(report.unchecked.join("\n"), /copy\.ts: syntax error at line 1/);
});

/** A real folder whose name has a space and a non-ASCII letter, removed after the test. */
function project(t: TestContext, files: Record<string, string>, jobs: object[]): string {
  const root = mkdtempSync(join(tmpdir(), "census tést "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, "src", file)), { recursive: true });
    writeFileSync(join(root, "src", file), text);
  }
  writeFileSync(join(root, "registry.json"), JSON.stringify({ jobs }));
  return root;
}
const script = join(import.meta.dirname, "census.ts");
const run = (...args: string[]) => spawnSync(process.execPath, args, { encoding: "utf8" });
const cli = (root: string, src = "src") => run(script, join(root, src), join(root, "registry.json"));

test("exit code: 0 match, 1 mismatch, 2 could not check", (t) => {
  // the file name is stored decomposed and listed composed, as macOS tools may produce
  const file = "bäckup.ts";
  const root = project(t, { [file.normalize("NFD")]: "setInterval(f, 1000);" }, [job("b", 1000, file.normalize("NFC"))]);
  const write = (text: string) => writeFileSync(join(root, "src", file.normalize("NFD")), text);
  assert.equal(cli(root).status, 0, cli(root).stdout);
  write("setInterval(f, 2000);");
  assert.equal(cli(root).status, 1);
  write("setInterval(f, ");
  assert.equal(cli(root).status, 2);
  assert.equal(cli(root, "no-such-folder").status, 2);
  mkdirSync(join(root, "empty"));
  assert.equal(cli(root, "empty").status, 2);
  writeFileSync(join(root, "registry.json"), "{ not json");
  assert.equal(cli(root).status, 2);
  assert.equal(run(script).status, 2);
});

test("started through a symlink, the command still checks instead of exiting 0 in silence", (t) => {
  const root = project(t, { "mail.ts": "setInterval(f, 1000);" }, []);
  symlinkSync(script, join(root, "census.ts"));
  assert.equal(run(join(root, "census.ts"), join(root, "src"), join(root, "registry.json")).status, 1);
});

test("jobs anywhere under the folder count: nested, other extensions, behind a link", (t) => {
  const every = (ms: number) => `setInterval(f, ${ms});`;
  const files = {
    "a.js": every(1), "b.mjs": every(2), "c.cjs": every(3), "d.tsx": every(4), "deep/er/e.mts": every(5),
    "node_modules/x.ts": every(6), ".cache/y.ts": every(7), "z.test.ts": every(8), "z.d.ts": "declare const z: 1;",
  };
  const root = project(t, files, []);
  mkdirSync(join(root, "shared"));
  writeFileSync(join(root, "shared", "f.ts"), every(9));
  symlinkSync(join(root, "shared"), join(root, "src", "linked"));
  symlinkSync(join(root, "src"), join(root, "src", "deep", "loop"));
  const { status, stdout } = cli(root);
  assert.equal(status, 1);
  assert.deepEqual([...stdout.matchAll(/every (\d+) ms/g)].map((m) => m[1]).sort(), ["1", "2", "3", "4", "5", "9"]);
});

test("a link that leads nowhere: could not check", (t) => {
  const root = project(t, { "mail.ts": "setInterval(f, 1000);" }, [job("poll", 1000)]);
  symlinkSync(join(root, "gone"), join(root, "src", "lib"));
  assert.equal(cli(root).status, 2);
});

test("a file that may not be opened: could not check", { skip: process.getuid?.() === 0 && "root opens anything" }, (t) => {
  const root = project(t, { "mail.ts": "setInterval(f, 1000);", "secret.ts": "" }, [job("poll", 1000)]);
  chmodSync(join(root, "src", "secret.ts"), 0);
  assert.equal(cli(root).status, 2);
});
