// One inspection round: measure, rerun the few jobs that are safe to repeat, measure again.
//
// Three rules:
//   1. "Not measured" is its own result. It is never folded into "ok".
//   2. A rerun that did not throw is not a repair. A second measurement that says "ok" is.
//   3. Only checks that carry a `rerun` are ever rerun. Everything else is listed for a person.

export type Probe =
  /** ageHours: how long ago the job last produced its result. null: looked, and it never has. */
  | { kind: "measured"; ageHours: number | null }
  /** Could not look: query failed, credential expired, file unreadable. */
  | { kind: "unknown"; why: string };

export type Check = {
  key: string;
  maxAgeHours: number;
  /** Look at what the job produced (newest row, newest file), not at whether its process is up. */
  probe: () => Promise<Probe>;
  /** Present only if running the job twice is harmless. Never put deletes or sends here. */
  rerun?: () => Promise<unknown>;
};

export type Reading = { key: string; status: "ok" | "late" | "unknown"; note: string };

export type Round = {
  readings: Reading[];
  /** Late, rerun, and measured "ok" afterwards. */
  repaired: string[];
  /** Everything that is not "ok" at the end of the round, including what could not be measured. */
  pending: Reading[];
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function measure(check: Check): Promise<Reading> {
  const { key, maxAgeHours } = check;
  let probe: Probe;
  try {
    probe = await check.probe();
  } catch (e) {
    return { key, status: "unknown", note: message(e) };
  }
  if (probe.kind === "unknown") return { key, status: "unknown", note: probe.why };
  if (probe.ageHours === null) return { key, status: "late", note: "has never succeeded" };
  if (!Number.isFinite(probe.ageHours)) return { key, status: "unknown", note: "age is not a number" };
  const note = `${probe.ageHours}h old, limit ${maxAgeHours}h`;
  return { key, status: probe.ageHours > maxAgeHours ? "late" : "ok", note };
}

export async function runRound(checks: Check[]): Promise<Round> {
  const readings: Reading[] = [];
  const repaired: string[] = [];

  for (const check of checks) {
    const before = await measure(check);
    if (before.status !== "late" || !check.rerun) {
      readings.push(before);
      continue;
    }

    let error = "";
    try {
      await check.rerun();
    } catch (e) {
      error = `, rerun failed: ${message(e)}`;
    }

    const after = await measure(check);
    if (after.status === "ok") repaired.push(check.key);
    readings.push({ ...after, note: `${after.note} (rerun once${error})` });
  }

  return { readings, repaired, pending: readings.filter((r) => r.status !== "ok") };
}

/** "all nominal" only when every single check was measured and was ok. */
export function summary(round: Round): string {
  if (round.readings.length === 0) return "nothing was checked";
  const keys = (status: Reading["status"]) => round.readings.filter((r) => r.status === status).map((r) => r.key);
  const late = keys("late");
  const unknown = keys("unknown");
  if (!late.length && !unknown.length) return "all nominal";
  return [
    late.length ? `${late.length} late: ${late.join(", ")}` : "",
    unknown.length ? `${unknown.length} unchecked: ${unknown.join(", ")}` : "",
  ].filter(Boolean).join(" · ");
}
