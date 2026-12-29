// Each test is a way this kind of check can report "fine" when it should not.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Probe } from "./round.ts";
import { auditProbe } from "./sabotage.ts";

type Reader = () => Promise<number[]>;

test("healthy fixture passes and every induced fault triggers the right bucket: ok", async () => {
  const result = await auditProbe<Reader>({
    key: "feeds",
    maxAgeHours: 3,
    healthy: async () => [1, 2, 1.5],
    faults: {
      empty: { input: async () => [], expect: "late" },
      oneStale: { input: async () => [1, 8, 2], expect: "late" },
      expiredToken: { throw: new Error("401 unauthorized"), expect: "unknown" },
    },
    probe: async (read): Promise<Probe> => {
      const ages = await read();
      if (ages.length === 0) return { kind: "measured", ageHours: null };
      return { kind: "measured", ageHours: Math.max(...ages) };
    },
  });
  assert.deepEqual(result, { key: "feeds", status: "ok", tested: 3, blindSpots: [] });
});

test("vacuous .every() treats an empty result set as fresh: blind", async () => {
  const result = await auditProbe<number[]>({
    key: "mail",
    maxAgeHours: 3,
    healthy: [1, 2],
    faults: {
      noRowsReturned: { input: [], expect: "late" },
      staleRow: { input: [9], expect: "late" },
    },
    // `[].every(...)` is true, so an empty response slips through as 0h old.
    probe: async (ages): Promise<Probe> => ({
      kind: "measured",
      ageHours: ages.every((a) => a <= 3) ? 0 : Math.max(...ages),
    }),
  });
  assert.equal(result.status, "blind");
  assert.equal(result.tested, 2);
  assert.equal(result.blindSpots.length, 1);
  assert.match(result.blindSpots[0], /^noRowsReturned: expected late, got ok/);
});

test("aggregate .some() hides one dead sub-feed behind two healthy ones: blind", async () => {
  const result = await auditProbe<number[]>({
    key: "ingest",
    maxAgeHours: 4,
    healthy: [1, 2, 1],
    faults: {
      allThreeDown: { input: [12, 14, 19], expect: "late" },
      oneSubFeedStuck: { input: [1, 26, 2], expect: "late" },
    },
    // Passing as soon as *any* sub-feed is fresh masks partial rot.
    probe: async (ages): Promise<Probe> => ({
      kind: "measured",
      ageHours: ages.some((a) => a <= 4) ? Math.min(...ages) : Math.max(...ages),
    }),
  });
  assert.equal(result.status, "blind");
  assert.equal(result.blindSpots.length, 1);
  assert.match(result.blindSpots[0], /^oneSubFeedStuck: expected late, got ok/);
});

test("catch block swallows a thrown error into ok, or folds it into late instead of unknown: blind", async () => {
  const swallowed = await auditProbe<Reader>({
    key: "queue",
    maxAgeHours: 2,
    healthy: async () => [0.5],
    faults: {
      credentialExpired: { throw: new Error("token expired"), expect: "unknown" },
    },
    probe: async (read): Promise<Probe> => {
      try {
        const ages = await read();
        return { kind: "measured", ageHours: ages[0] ?? null };
      } catch {
        return { kind: "measured", ageHours: 0 };
      }
    },
  });
  assert.equal(swallowed.status, "blind");
  assert.match(swallowed.blindSpots[0], /^credentialExpired: expected unknown, got ok/);

  const misclassified = await auditProbe<Reader>({
    key: "queue",
    maxAgeHours: 2,
    healthy: async () => [0.5],
    faults: {
      credentialExpired: { throw: new Error("token expired"), expect: "unknown" },
    },
    probe: async (read): Promise<Probe> => {
      try {
        const ages = await read();
        return { kind: "measured", ageHours: ages[0] ?? null };
      } catch {
        return { kind: "measured", ageHours: null }; // looks "late" rather than "unknown"
      }
    },
  });
  assert.equal(misclassified.status, "blind");
  assert.match(misclassified.blindSpots[0], /^credentialExpired: expected unknown, got late/);
});

test("zero faults provided: unchecked, never ok", async () => {
  const result = await auditProbe<number>({
    key: "backup",
    maxAgeHours: 24,
    healthy: 2,
    faults: {},
    probe: async (age) => ({ kind: "measured", ageHours: age }),
  });
  assert.deepEqual(result, {
    key: "backup",
    status: "unchecked",
    tested: 0,
    blindSpots: ["no faults were tested"],
  });
});

test("broken healthy fixture: blind even when every fault fails", async () => {
  const result = await auditProbe<number | null>({
    key: "backup",
    maxAgeHours: 24,
    healthy: 30, // already past the 24h limit
    faults: { neverRan: { input: null, expect: "late" } },
    probe: async (age) => ({ kind: "measured", ageHours: age }),
  });
  assert.equal(result.status, "blind");
  assert.equal(result.tested, 1);
  assert.match(result.blindSpots[0], /^healthy fixture did not pass/);
});
