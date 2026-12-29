// Watch a cumulative metric against its own past baselines, without letting restarts flatten a leak to zero.
//
// Two rules:
//   1. Too few readable points, too short a span, non-finite numbers, unsorted times, or an unread latest sample -> "unchecked".
//   2. Process restarts (`epoch` change, or a sharp drop followed by renewed climb) split the series into segments so sawtooth leaks still register.
//
// Checks piecewise linear drift only; no seasonal decomposition or outlier removal.

export type Sample =
  | { atHours: number; value: number; epoch?: string }
  | { atHours: number; unread: string };

export type SlopePolicy = {
  maxPerDay: number;
  minSpanHours?: number;
  minSamples?: number;
};

export type SlopeReading = {
  status: "ok" | "climbing" | "unchecked";
  ratePerDay: number | null;
  note: string;
};

type Point = { atHours: number; value: number; epoch?: string };

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

function isRestart(points: Point[], i: number, segStart: Point, maxPerDay: number): boolean {
  const prev = points[i - 1];
  const curr = points[i];
  if (prev.epoch !== undefined || curr.epoch !== undefined) return prev.epoch !== curr.epoch;
  const drop = prev.value - curr.value;
  if (drop <= Math.max(maxPerDay, 0)) return false;
  const priorGain = prev.value - segStart.value;
  const sharpDrop = (priorGain > 0 && drop >= 0.5 * priorGain) || (prev.value > 0 && drop >= 0.25 * prev.value);
  if (!sharpDrop) return false;
  return i + 1 < points.length && points[i + 1].value > curr.value;
}

export function watchSlope(samples: Sample[], policy: SlopePolicy): SlopeReading {
  const { maxPerDay, minSpanHours = 24, minSamples = 3 } = policy;
  if (!Number.isFinite(maxPerDay) || maxPerDay < 0 || !Number.isFinite(minSpanHours) || minSpanHours <= 0 || minSamples < 2) {
    return { status: "unchecked", ratePerDay: null, note: "invalid slope policy" };
  }
  if (samples.length === 0) return { status: "unchecked", ratePerDay: null, note: "no samples" };

  const points: Point[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isFinite(s.atHours)) {
      return { status: "unchecked", ratePerDay: null, note: `non-finite timestamp at index ${i}` };
    }
    if (i > 0 && s.atHours <= samples[i - 1].atHours) {
      return { status: "unchecked", ratePerDay: null, note: "timestamps are not strictly increasing" };
    }
    if ("unread" in s) continue;
    if (!Number.isFinite(s.value)) {
      return { status: "unchecked", ratePerDay: null, note: `non-finite value at ${s.atHours}h` };
    }
    points.push(s);
  }

  const latest = samples[samples.length - 1];
  if ("unread" in latest) {
    return { status: "unchecked", ratePerDay: null, note: `latest sample unread: ${latest.unread}` };
  }
  if (points.length < minSamples) {
    return { status: "unchecked", ratePerDay: null, note: `only ${points.length} readable samples, need ${minSamples}` };
  }
  const totalSpanHours = points[points.length - 1].atHours - points[0].atHours;
  if (totalSpanHours < minSpanHours) {
    return { status: "unchecked", ratePerDay: null, note: `span ${totalSpanHours}h is shorter than ${minSpanHours}h` };
  }

  const segments: Point[][] = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    const current = segments[segments.length - 1];
    if (isRestart(points, i, current[0], maxPerDay)) {
      segments.push([points[i]]);
    } else {
      current.push(points[i]);
    }
  }

  const overallRate = (points[points.length - 1].value - points[0].value) / (totalSpanHours / 24);
  if (segments.length === 1) {
    const status = overallRate > maxPerDay ? "climbing" : "ok";
    return { status, ratePerDay: overallRate, note: `${fmt(overallRate)}/day over ${totalSpanHours}h (limit ${maxPerDay}/day)` };
  }

  let segDelta = 0;
  let segHours = 0;
  for (const seg of segments) {
    if (seg.length < 2) continue;
    segDelta += seg[seg.length - 1].value - seg[0].value;
    segHours += seg[seg.length - 1].atHours - seg[0].atHours;
  }
  if (segHours === 0) {
    if (overallRate > maxPerDay) {
      return { status: "climbing", ratePerDay: overallRate, note: `${fmt(overallRate)}/day across ${segments.length} epochs` };
    }
    return { status: "unchecked", ratePerDay: null, note: "restarted between every sample; no within-epoch span" };
  }

  const segmentedRate = segDelta / (segHours / 24);
  const lastSeg = segments[segments.length - 1];
  const lastSegHours = lastSeg[lastSeg.length - 1].atHours - lastSeg[0].atHours;
  const minSegmentHours = Math.min(12, minSpanHours / 2);
  const latestRate = lastSeg.length >= 2 && lastSegHours >= minSegmentHours
    ? (lastSeg[lastSeg.length - 1].value - lastSeg[0].value) / (lastSegHours / 24)
    : -Infinity;

  const effective = Math.max(overallRate, segmentedRate, latestRate);
  const status = effective > maxPerDay ? "climbing" : "ok";
  return {
    status,
    ratePerDay: effective,
    note: `${fmt(effective)}/day across ${segments.length} segments (limit ${maxPerDay}/day)`,
  };
}
