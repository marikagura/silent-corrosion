// Reconcile unfinished work across hosts from one round to the next.
//
// Four rules:
//   1. An unread host is not cleared: its previous items stay open (with `staleFrom`), and the host is listed in `unchecked`.
//   2. A vanished item on a read host enters `repaired` only if `closedIds` carries its receipt; otherwise `missing` and `unchecked`.
//   3. Identity is per (host, id): one item closing while another opens on the same host keeps each item's own record.
//   4. A corrupt row on a read host is reported in `unchecked` without discarding valid open items beside it.

export type HangItem = {
  host: string;
  id: string;
  since: string;
  what: string;
  staleFrom?: string;
};

export type OpenRow = { id: string; since: string; what: string } | { badRow: string };

export type HostSource =
  | { kind: "read"; open: OpenRow[]; closedIds: Iterable<string> }
  | { kind: "unread"; why: string };

export type HangReport = {
  status: "nominal" | "open" | "unchecked";
  open: HangItem[];
  repaired: HangItem[];
  missing: HangItem[];
  unchecked: string[];
};

const clean = (item: HangItem): HangItem => ({
  host: item.host,
  id: item.id,
  since: item.since,
  what: item.what,
});

export function reconcileHangs(
  prev: HangItem[],
  sources: Record<string, HostSource>,
  at: string,
): HangReport {
  const open: HangItem[] = [];
  const repaired: HangItem[] = [];
  const missing: HangItem[] = [];
  const unchecked: string[] = [];

  const byHost = new Map<string, HangItem[]>();
  for (const item of prev) {
    const list = byHost.get(item.host) ?? [];
    list.push(item);
    byHost.set(item.host, list);
  }

  const hosts = new Set([...Object.keys(sources), ...byHost.keys()]);
  if (hosts.size === 0) {
    return { status: "unchecked", open, repaired, missing, unchecked: ["no host source was provided"] };
  }

  for (const host of hosts) {
    const prior = byHost.get(host) ?? [];
    const source = Object.hasOwn(sources, host)
      ? sources[host]
      : { kind: "unread" as const, why: "host missing from sources" };

    if (source.kind === "unread") {
      unchecked.push(`${host}: ${source.why}`);
      for (const item of prior) {
        open.push({ ...clean(item), staleFrom: item.staleFrom ?? at });
      }
      continue;
    }

    const closed = new Set(source.closedIds);
    const liveIds = new Set<string>();
    for (const row of source.open) {
      if ("badRow" in row) {
        unchecked.push(`${host}: unreadable row: ${row.badRow}`);
        continue;
      }
      if (!row.id || !row.since || !row.what) {
        unchecked.push(`${host}: incomplete row: ${JSON.stringify(row)}`);
        continue;
      }
      liveIds.add(row.id);
      open.push({ host, id: row.id, since: row.since, what: row.what });
    }

    for (const item of prior) {
      if (liveIds.has(item.id)) continue;
      if (closed.has(item.id)) {
        repaired.push(clean(item));
      } else {
        missing.push(clean(item));
        unchecked.push(`${host}/${item.id}: vanished without close receipt`);
      }
    }
  }

  const status = unchecked.length > 0 ? "unchecked" : open.length > 0 ? "open" : "nominal";
  return { status, open, repaired, missing, unchecked };
}
