// Each test is a way this kind of check can report "fine" when it should not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { watchSlope, type Sample } from "./slope.ts";

test("steady flat noise around a baseline: ok", () => {
  const samples: Sample[] = [
    { atHours: 0, value: 200 },
    { atHours: 12, value: 202 },
    { atHours: 24, value: 199 },
    { atHours: 36, value: 201 },
    { atHours: 48, value: 200 },
  ];
  const result = watchSlope(samples, { maxPerDay: 10 });
  assert.equal(result.status, "ok");
  assert.equal(result.ratePerDay, 0);
});

test("slow monotonic leak above maxPerDay: climbing", () => {
  const samples: Sample[] = [
    { atHours: 0, value: 500 },
    { atHours: 24, value: 515 },
    { atHours: 48, value: 530 },
    { atHours: 72, value: 545 },
  ];
  const result = watchSlope(samples, { maxPerDay: 10 });
  assert.equal(result.status, "climbing");
  assert.equal(result.ratePerDay, 15);
});

test("mid-week process restart where naive last - first === 0 still registers the leak: climbing", () => {
  // Explicit epoch tags: 200 -> 280 (+40/day), restarts at 120 -> 200 (+40/day). last - first === 0.
  const tagged: Array<{ atHours: number; value: number; epoch: string }> = [
    { atHours: 0, value: 200, epoch: "pid-101" },
    { atHours: 24, value: 240, epoch: "pid-101" },
    { atHours: 48, value: 280, epoch: "pid-101" },
    { atHours: 72, value: 120, epoch: "pid-204" },
    { atHours: 96, value: 160, epoch: "pid-204" },
    { atHours: 120, value: 200, epoch: "pid-204" },
  ];
  const rTagged = watchSlope(tagged, { maxPerDay: 10 });
  assert.equal(rTagged.status, "climbing");
  assert.equal(rTagged.ratePerDay, 40);

  // Implicit sawtooth without epoch tags: sharp drop followed by renewed climb, also with last - first === 0.
  const untagged: Sample[] = tagged.map(({ atHours, value }) => ({ atHours, value }));
  const rUntagged = watchSlope(untagged, { maxPerDay: 10 });
  assert.equal(rUntagged.status, "climbing");
  assert.equal(rUntagged.ratePerDay, 40);
});

test("latest sample unread: unchecked, even if earlier samples were flat", () => {
  const samples: Sample[] = [
    { atHours: 0, value: 200 },
    { atHours: 24, value: 200 },
    { atHours: 48, value: 200 },
    { atHours: 72, unread: "metrics endpoint timed out" },
  ];
  const result = watchSlope(samples, { maxPerDay: 10 });
  assert.equal(result.status, "unchecked");
  assert.equal(result.ratePerDay, null);
});

test("too short span, too few readable points, or out-of-order timestamps: unchecked", () => {
  const tooShort = watchSlope(
    [{ atHours: 0, value: 100 }, { atHours: 6, value: 100 }, { atHours: 12, value: 100 }],
    { maxPerDay: 10 },
  );
  assert.equal(tooShort.status, "unchecked");

  const tooFew = watchSlope(
    [{ atHours: 0, value: 100 }, { atHours: 24, unread: "missed" }, { atHours: 48, value: 100 }],
    { maxPerDay: 10 },
  );
  assert.equal(tooFew.status, "unchecked");

  const unsorted = watchSlope(
    [{ atHours: 0, value: 100 }, { atHours: 36, value: 100 }, { atHours: 24, value: 100 }],
    { maxPerDay: 10 },
  );
  assert.equal(unsorted.status, "unchecked");
});

test("NaN or non-finite values: unchecked", () => {
  const badValue = watchSlope(
    [{ atHours: 0, value: 100 }, { atHours: 24, value: Number.NaN }, { atHours: 48, value: 100 }],
    { maxPerDay: 10 },
  );
  assert.equal(badValue.status, "unchecked");
  assert.equal(badValue.ratePerDay, null);
});
