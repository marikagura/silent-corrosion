// Test the check itself: run a probe against one healthy fixture and a set of induced faults.
//
// Three rules:
//   1. A probe whose healthy fixture is not "ok" is already broken.
//   2. Zero faults tested is "unchecked", never "ok".
//   3. Every fault must fail to read "ok", and must match `expect` ("late" or "unknown") when given.
//
// Only the listed fixtures are exercised; live services and unlisted fault modes are not.

import { measure, type Probe } from "./round.ts";

export type Fault<S> = {
  input?: S;
  throw?: unknown;
  expect?: "late" | "unknown";
};

export type ProbeAudit<S> = {
  key: string;
  maxAgeHours: number;
  healthy: S;
  faults: Record<string, Fault<S>>;
  probe: (s: S) => Promise<Probe>;
};

export type AuditResult = {
  key: string;
  status: "ok" | "blind" | "unchecked";
  tested: number;
  blindSpots: string[];
};

function throwingSource<S>(err: unknown): S {
  const fail = (): never => {
    throw err;
  };
  return new Proxy(fail as unknown as object, {
    apply: fail,
    construct: fail,
    get: fail,
    has: fail,
    ownKeys: fail,
    getOwnPropertyDescriptor: fail,
    getPrototypeOf: fail,
  }) as unknown as S;
}

export async function auditProbe<S>(spec: ProbeAudit<S>): Promise<AuditResult> {
  const { key, maxAgeHours, healthy, faults, probe } = spec;
  const blindSpots: string[] = [];

  const baseline = await measure({ key, maxAgeHours, probe: () => probe(healthy) });
  if (baseline.status !== "ok") {
    blindSpots.push(`healthy fixture did not pass: got ${baseline.status} (${baseline.note})`);
  }

  const entries = Object.entries(faults);
  if (entries.length === 0) {
    if (blindSpots.length > 0) return { key, status: "blind", tested: 0, blindSpots };
    return { key, status: "unchecked", tested: 0, blindSpots: ["no faults were tested"] };
  }

  let tested = 0;
  let malformed = false;
  for (const [name, fault] of entries) {
    const hasThrow = "throw" in fault && (fault.throw !== undefined || !("input" in fault));
    const hasInput = "input" in fault;
    if (!hasThrow && !hasInput) {
      malformed = true;
      blindSpots.push(`${name}: fault defines neither input nor throw`);
      continue;
    }
    const source = hasThrow ? throwingSource<S>(fault.throw) : (fault.input as S);
    const reading = await measure({ key, maxAgeHours, probe: () => probe(source) });
    tested++;
    if (reading.status === "ok") {
      blindSpots.push(`${name}: expected ${fault.expect ?? "non-ok"}, got ok (${reading.note})`);
    } else if (fault.expect && reading.status !== fault.expect) {
      blindSpots.push(`${name}: expected ${fault.expect}, got ${reading.status} (${reading.note})`);
    }
  }

  const status = blindSpots.length > 0 ? (malformed && tested === 0 ? "unchecked" : "blind") : "ok";
  return { key, status, tested, blindSpots };
}
