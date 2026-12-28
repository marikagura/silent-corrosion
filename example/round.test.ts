// Each test is a way this kind of check can report "fine" when it should not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runRound, summary, type Check, type Probe } from "./round.ts";

const aged = (ageHours: number | null): Probe => ({ kind: "measured", ageHours });

test("everything measured and fresh: all nominal", async () => {
  const round = await runRound([{ key: "mail", maxAgeHours: 3, probe: async () => aged(1) }]);
  assert.equal(summary(round), "all nominal");
});

test("the database is down: nothing was measured, so nothing is nominal", async () => {
  const down = async (): Promise<Probe> => { throw new Error("connection refused"); };
  const round = await runRound([
    { key: "mail", maxAgeHours: 3, probe: down },
    { key: "backup", maxAgeHours: 36, probe: down },
  ]);
  assert.equal(summary(round), "2 unchecked: mail, backup");
  assert.equal(round.pending.length, 2);
});

test("an empty list of checks is not a clean bill of health", async () => {
  assert.equal(summary(await runRound([])), "nothing was checked");
});

test("the rerun did not throw, but nothing changed: not a repair", async () => {
  const round = await runRound([{ key: "mail", maxAgeHours: 3, probe: async () => aged(9), rerun: async () => {} }]);
  assert.deepEqual(round.repaired, []);
  assert.equal(summary(round), "1 late: mail");
});

test("the rerun worked, and the second measurement says so: a repair", async () => {
  let age = 9;
  const round = await runRound([{ key: "mail", maxAgeHours: 3, probe: async () => aged(age), rerun: async () => { age = 0; } }]);
  assert.deepEqual(round.repaired, ["mail"]);
  assert.equal(summary(round), "all nominal");
});

test("after the rerun it could not be measured: unknown, not repaired", async () => {
  let looks = 0;
  const probe = async (): Promise<Probe> => (looks++ === 0 ? aged(9) : { kind: "unknown", why: "timed out" });
  const round = await runRound([{ key: "mail", maxAgeHours: 3, probe, rerun: async () => {} }]);
  assert.deepEqual(round.repaired, []);
  assert.equal(summary(round), "1 unchecked: mail");
});

test("late, but not safe to repeat: listed for a person, never touched", async () => {
  const backup: Check = { key: "backup", maxAgeHours: 36, probe: async () => aged(null) };
  const round = await runRound([backup]);
  assert.deepEqual(round.pending.map((r) => [r.key, r.status]), [["backup", "late"]]);
});
