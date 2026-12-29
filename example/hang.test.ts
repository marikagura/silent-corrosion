// Each test is a way this kind of check can report "fine" when it should not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileHangs, type HangItem } from "./hang.ts";

test("an unread host with zero prior items is unchecked, never nominal; empty sources are unchecked too", () => {
  const asleep = reconcileHangs([], { laptop: { kind: "unread", why: "host asleep" } }, "2026-12-01T00:00Z");
  assert.equal(asleep.status, "unchecked");
  assert.deepEqual(asleep.unchecked, ["laptop: host asleep"]);

  const none = reconcileHangs([], {}, "2026-12-01T00:00Z");
  assert.equal(none.status, "unchecked");
});

test("sleep across multiple rounds preserves staleFrom without repairing, then reconciles on wake", () => {
  // Round 1: laptop is read with task A open.
  const r1 = reconcileHangs(
    [],
    { laptop: { kind: "read", open: [{ id: "A", since: "2026-12-01T01:00Z", what: "verify schema" }], closedIds: [] } },
    "2026-12-01T02:00Z",
  );
  assert.equal(r1.status, "open");
  assert.deepEqual(r1.open, [{ host: "laptop", id: "A", since: "2026-12-01T01:00Z", what: "verify schema" }]);

  // Round 2: laptop goes to sleep; A stays open with staleFrom recorded, repaired stays empty.
  const r2 = reconcileHangs(r1.open, { laptop: { kind: "unread", why: "ssh timed out" } }, "2026-12-02T02:00Z");
  assert.equal(r2.status, "unchecked");
  assert.deepEqual(r2.repaired, []);
  assert.deepEqual(r2.open, [
    { host: "laptop", id: "A", since: "2026-12-01T01:00Z", what: "verify schema", staleFrom: "2026-12-02T02:00Z" },
  ]);

  // Round 2b: still asleep on the next check; original staleFrom timestamp is preserved, not overwritten.
  const r2b = reconcileHangs(r2.open, { laptop: { kind: "unread", why: "ssh timed out" } }, "2026-12-02T08:00Z");
  assert.equal(r2b.open[0].staleFrom, "2026-12-02T02:00Z");
  assert.deepEqual(r2b.repaired, []);

  // Round 3: laptop wakes up; if A is still open its staleFrom clears, and once closed with receipt it enters repaired.
  const r3Open = reconcileHangs(
    r2b.open,
    { laptop: { kind: "read", open: [{ id: "A", since: "2026-12-01T01:00Z", what: "verify schema" }], closedIds: [] } },
    "2026-12-03T02:00Z",
  );
  assert.equal(r3Open.status, "open");
  assert.equal(r3Open.open[0].staleFrom, undefined);

  const r3Closed = reconcileHangs(
    r3Open.open,
    { laptop: { kind: "read", open: [], closedIds: ["A"] } },
    "2026-12-03T04:00Z",
  );
  assert.equal(r3Closed.status, "nominal");
  assert.deepEqual(r3Closed.open, []);
  assert.deepEqual(r3Closed.repaired, [{ host: "laptop", id: "A", since: "2026-12-01T01:00Z", what: "verify schema" }]);
});

test("directory wipe or missing ledger: only items in closedIds enter repaired; vanished items enter missing", () => {
  const prev: HangItem[] = [
    { host: "worker", id: "A", since: "2026-12-01T00:00Z", what: "backfill March" },
    { host: "worker", id: "C", since: "2026-12-01T03:00Z", what: "rotate token" },
  ];
  const report = reconcileHangs(
    prev,
    { worker: { kind: "read", open: [], closedIds: ["C"] } },
    "2026-12-02T00:00Z",
  );
  assert.equal(report.status, "unchecked");
  assert.deepEqual(report.repaired, [prev[1]]);
  assert.deepEqual(report.missing, [prev[0]]);
  assert.match(report.unchecked.join("\n"), /^worker\/A: vanished without close receipt$/);
});

test("per-item identity: A closing on the same round B opens on the same host keeps both distinct", () => {
  const prev: HangItem[] = [{ host: "worker", id: "A", since: "2026-12-01T00:00Z", what: "check migration" }];
  const report = reconcileHangs(
    prev,
    {
      worker: {
        kind: "read",
        open: [{ id: "B", since: "2026-12-02T05:00Z", what: "verify snapshot" }],
        closedIds: ["A"],
      },
    },
    "2026-12-02T06:00Z",
  );
  assert.equal(report.status, "open");
  assert.deepEqual(report.repaired, prev);
  assert.deepEqual(report.open, [{ host: "worker", id: "B", since: "2026-12-02T05:00Z", what: "verify snapshot" }]);
  assert.deepEqual(report.missing, []);
});

test("a corrupt row on a read host is isolated in unchecked without dropping valid sibling items", () => {
  const prev: HangItem[] = [{ host: "worker", id: "keep", since: "2026-12-01T00:00Z", what: "audit webhooks" }];
  const report = reconcileHangs(
    prev,
    {
      worker: {
        kind: "read",
        open: [
          { badRow: "{truncated json" },
          { id: "keep", since: "2026-12-01T00:00Z", what: "audit webhooks" },
        ],
        closedIds: [],
      },
    },
    "2026-12-02T00:00Z",
  );
  assert.equal(report.status, "unchecked");
  assert.deepEqual(report.open, prev);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.unchecked, ["worker: unreadable row: {truncated json"]);
});
