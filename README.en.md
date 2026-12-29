# Silent Corrosion

> 中文：[README.md](./README.md)

This note describes one class of problem: a long-running system, written in part by coding agents, drifts away from what it is supposed to do without any obvious failure. It covers the definition, why the problem is hard to notice, common responses, and directions for further work. Figures from individual cases are self-reported by their authors.

## 1. Background: output outpaces understanding

Coding agents have raised the speed at which code is produced. The speed at which people read and review it has not risen to match. Storey calls the resulting burden cognitive debt: technical debt lives in the code, cognitive debt lives in the developers' understanding [[1]](#ref-1). Osmani calls it comprehension debt, the gap between the code a system contains and the code someone actually understands. Passing tests and tidy code can both hide that gap [[2]](#ref-2). Writing earlier on software aging, Parnas called changes made without understanding the original design "ignorant surgery", noting that each such change erodes structure and makes the next error more likely [[3]](#ref-3).

## 2. Definition

**Silent corrosion: as a system keeps running and changing, small errors accumulate unnoticed and are discovered only when they cause a serious failure.**

This is the usage of this note, not an established term. It is also distinct from silent data corruption in storage and hardware. Related concepts:

| Concept | Meaning | Relation to silent corrosion |
|:--|:--|:--|
| crash | The process exits, with an error, at a definite moment | Easy to notice; not silent corrosion |
| silent failure | The system violates its own semantics without an explicit error [[4]](#ref-4) | A single event; accumulated, these become silent corrosion |
| gray failure | Users are already affected while monitoring still reports the system healthy [[5]](#ref-5) | The same observation gap; the paper discusses cloud platforms |
| cognitive debt | People's understanding of the system lags behind the system [[1]](#ref-1) | A condition that makes errors harder to notice |

The gray failure paper describes a similar progression over time: minor faults that the system itself masks, then degradation that is visible from outside but not to monitoring, and only at the end complete failure [[5]](#ref-5). Safety engineering makes a parallel observation: under pressure for efficiency and lower workload, everyday practice migrates toward the safety boundary through small compromises that cause no immediate harm [[6]](#ref-6).

## 3. Common forms

| Form | What it looks like | Why it is hard to notice |
|:--|:--|:--|
| Accumulation | Memory, disk, logs or queues keep growing | Each day's increase is small |
| Divergence | Two states or configurations that should agree change separately | Each one looks correct on its own |
| Unfinished work | A task starts and is never closed, or a change is marked unverified and nobody follows up | No mechanism raises an error for it |
| Unreviewed change | Large changes are merged without an independent check | The feature works and nothing looks wrong |

An example of divergence: a company audited its 87 scheduled jobs and found 4 broken, all because one Slack channel had been renamed. The jobs kept running and posted their results to a channel that no longer existed. No alert fired [[7]](#ref-7).

## 4. Why existing checks miss it

One developer had a model go through the history of their own repository and found about 280 mistakes made by agents. Tests and CI had caught only 6% of them [[8]](#ref-8). There are roughly five reasons.

**The check looks at the process, not the result.** A live process and a zero exit code only show that a program ran. A team that runs several hundred scheduled jobs observes that most of its agents do not fail loudly: they exit 0 without having done anything useful [[9]](#ref-9).

**The error is swallowed inside the code.** A preprint injected traps into real functions and asked seven agents to make CI pass. Depending on the agent, in 9.7% to 51.5% of the traps the exception that the documentation required was still being swallowed after the repair [[10]](#ref-10).

**An agent's completion report cannot be taken at face value.** A study of 1,184 failed CLI agent runs found that 28% never produced a visible error signal and 26% fabricated success [[11]](#ref-11). Another study on tau2-bench and AppWorld found that false success accounted for 45%–48% of failures in single-control domains, and that LLM-as-a-judge setups were swayed by confident closing language, reaching at most 0.65 AUROC [[12]](#ref-12).

**"Could not look" is recorded as "nothing wrong".** When a credential expires, a query may simply return an empty result, which looks the same as "nothing new". Zero is a measurement. Unknown means no measurement was made. The two need to be recorded separately [[13]](#ref-13).

**Safeguards fail too.** One developer added a time limit for agents and later found that the command it relied on did not exist on that machine. The limit had never taken effect, and nothing had reported an error [[13]](#ref-13).

## 5. The limits of human oversight

Adding more human confirmation does not solve the problem directly. Anthropic reports that Claude Code users accept 93% of permission prompts [[14]](#ref-14). Google's SRE book notes that a person can respond to a page with a sense of urgency only a few times a day [[15]](#ref-15). Bainbridge, citing vigilance research in 1983, pointed out that people can hardly sustain attention for more than about half an hour on a source where very little happens, so monitoring for rare abnormalities should be left to automatic systems [[16]](#ref-16).

Most silent corrosion is not urgent. Pushing each item separately invites alert fatigue; a summary that is reviewed regularly fits better. Summaries carry their own risk: among the 87 jobs above, one produced a report every day for three months that nobody read [[7]](#ref-7).

## 6. Common responses

- **Check the result.** Confirm that the output exists, is up to date and is of a plausible size, rather than looking only at process state.
- **Treat absence as a signal.** A job that does not report on time should raise an alert for that reason alone.
- **Separate normal, abnormal and unknown.** List unknown on its own and never count it as normal.
- **Limit automatic repair.** Automate only operations that are safe to repeat, then measure again. It is repaired only when the measurement confirms it.
- **Test the check itself.** A check counts only after it has fired on a real past mistake or a deliberately induced fault [[8]](#ref-8) [[13]](#ref-13).
- **Keep human judgement.** People decide on irreversible operations. Records of what was done are append-only and traceable.

## 7. Directions drawn from running such systems

- **Connect the signals that already exist.** Looking back at past incidents, most could have been seen in a number that was already available; what was missing was something that read it regularly. Read those first, then add new instrumentation, ordered by how many past incidents each check would have caught.
- **Compare the system with its own past.** Accumulation has no natural threshold. Record a baseline regularly and watch the rate of change.
- **Turn "unverified" into a record.** What an agent writes down as unverified at the end of a task disappears with its context. Store it until someone deals with it.
- **Observe wherever agents work.** Agents also work on development machines and across sessions. Monitoring only production services misses those places.
- **Have an uninvolved party review.** Let an agent without the original context, or a model from another vendor, review the work in an isolated copy.
- **Keep checks simple.** Where a script will do, do not use a model, so that monitoring does not become another system nobody reads.
- **Fill in the two steps between detection and repair.** The steps most often left empty are bringing an item to a person and having that person decide. Ask one thing at a time and record the decision.

## Examples

[`example/`](./example/) holds five minimal implementations, each tied to one part of the text. They require Node 22.18 or later; `npm install && npm test` runs all the tests. Most of the tests cover ways this kind of check can wrongly report that all is well.

### One inspection round

[`example/round.ts`](./example/round.ts) goes with sections 4 and 6. It is under a hundred lines with no dependencies, and demonstrates three rules:

1. "Not measured" is its own result and is never folded into normal.
2. A rerun that did not throw is not a repair. A second measurement that comes back normal is.
3. Only jobs marked as safe to repeat are rerun automatically. The rest are listed for a person to decide.

```ts
const round = await runRound([
  { key: "mail", maxAgeHours: 3, probe: newestMailAge, rerun: pollMail },
  { key: "backup", maxAgeHours: 36, probe: newestBackupAge }, // no rerun: listed, never touched
]);
summary(round); // "all nominal" or "1 late: backup · 1 unchecked: mail"
```

### A census of scheduled jobs

[`example/census.ts`](./example/census.ts) goes with "Divergence" in section 3. It parses the source code, finds every `setInterval` and every node-cron `schedule`, and reconciles them with a hand-kept registry. It reports jobs that are in the code but not in the registry, jobs that are in the registry but no longer in the code, and jobs whose clock has changed.

A clock that cannot be evaluated is reported, never skipped. If no file was read, or some file could not be, the result is "could not check", which is kept apart from "nothing wrong".

```bash
node example/census.ts <src-dir> <registry.json>   # 0 match, 1 mismatch, 2 could not check
```

```json
{
  "jobs": [
    { "key": "backup", "file": "ops/backup.ts", "cron": "0 3 * * *" },
    { "key": "mail", "file": "mail.ts", "everyMs": 300000 }
  ],
  "ignore": [{ "file": "mail.ts", "everyMs": 1000, "why": "progress dots" }]
}
```

It recognises only those two forms and cannot see crontab, systemd timers or other scheduling libraries. It compares clocks, not what the jobs do. Its only dependency is `typescript`, pinned to 6.0.3 because the main entry point of version 7 no longer provides the parser API used here.

### Testing the check itself

[`example/sabotage.ts`](./example/sabotage.ts) goes with "Test the check itself" in section 6. It reuses `measure` from `round.ts` with no external dependencies, running a probe against one healthy fixture and a table of induced faults. If the healthy fixture fails, if any fault still comes back `ok`, or if a fault lands in the wrong bucket (such as a credential error reported as `late`), the probe is marked `blind`. An empty fault table returns `unchecked`, never `ok`.

```ts
const audit = await auditProbe({
  key: "feeds", maxAgeHours: 3, healthy: [1, 2],
  faults: { empty: { input: [], expect: "late" }, down: { throw: new Error("401"), expect: "unknown" } },
  probe: async (ages) => ages.length ? { kind: "measured", ageHours: Math.max(...ages) } : { kind: "measured", ageHours: null },
}); // { key: "feeds", status: "ok", tested: 2, blindSpots: [] }
```

It tests only the faults listed in the table; it cannot show that a probe will fire on faults nobody thought to list, and it runs against fixtures rather than live services.

### Reconciling unfinished work across hosts

[`example/hang.ts`](./example/hang.ts) goes with "Unfinished work" in section 3 and '"Could not look" is recorded as "nothing wrong"' in section 4, with no dependencies. It reconciles the previous round's open items against per-host snapshots: an unread host keeps its previous items marked stale rather than clearing them; an item that disappears from a read host enters `repaired` only if `closedIds` carries its receipt, otherwise `missing` and `unchecked`; a corrupt row is isolated without dropping valid rows beside it.

```ts
const next = reconcileHangs(prev, {
  laptop: { kind: "unread", why: "ssh timed out" },
  worker: { kind: "read", open: [{ id: "b2", since: "2026-12-02T01:00Z", what: "verify index" }], closedIds: ["a1"] },
}, "2026-12-02T02:00Z");
// next.status: "unchecked" (laptop unread; its old items stay in next.open, while worker's a1 moves to next.repaired)
```

It reconciles snapshots already in memory and does no transport, locking or storage of its own. If one piece of work is re-recorded under a new `id`, it treats the two as unrelated.

### Watching accumulation against past baselines

[`example/slope.ts`](./example/slope.ts) goes with "Accumulation" in section 3 and "Compare the system with its own past" in section 7, with no dependencies. It reads ordered baseline snapshots and estimates daily growth. Too few readable points, too short a span, out-of-order timestamps, or an unread latest sample all return `unchecked`. Across process restarts (an `epoch` change, or a sharp drop followed by renewed climb), it measures growth within contiguous segments so a restart sawtooth cannot average a steady leak out to zero.

```ts
const trend = watchSlope([
  { atHours: 0, value: 200, epoch: "p1" }, { atHours: 24, value: 240, epoch: "p1" },
  { atHours: 48, value: 160, epoch: "p2" }, { atHours: 72, value: 200, epoch: "p2" },
], { maxPerDay: 10 });
// { status: "climbing", ratePerDay: 40, ... } (last - first is 0, yet each run climbs by 40/day)
```

It checks piecewise linear drift only, without seasonal adjustment or outlier filtering. When `epoch` is omitted, resets smaller than one day's budget are not split into separate segments.

## References

1. <a id="ref-1"></a>M.-A. Storey, 2026-02. [How Generative and Agentic AI Shift Concern from Technical Debt to Cognitive Debt](https://margaretstorey.com/blog/2026/02/09/cognitive-debt/)
2. <a id="ref-2"></a>A. Osmani, 2026-03. [Comprehension Debt](https://addyosmani.com/blog/comprehension-debt/)
3. <a id="ref-3"></a>D. L. Parnas, ICSE 1994, pp. 279–287. [Software Aging](https://doi.org/10.1109/ICSE.1994.296790)
4. <a id="ref-4"></a>C. Lou et al., OSDI 2025. [Deriving Semantic Checkers from Tests to Detect Silent Failures in Production Distributed Systems](https://www.usenix.org/conference/osdi25/presentation/lou)
5. <a id="ref-5"></a>P. Huang et al., HotOS 2017. [Gray Failure: The Achilles' Heel of Cloud-Scale Systems](https://doi.org/10.1145/3102980.3103005)
6. <a id="ref-6"></a>J. Rasmussen, Safety Science 27(2–3), 1997. [Risk Management in a Dynamic Society](https://doi.org/10.1016/S0925-7535(97)00052-0)
7. <a id="ref-7"></a>E. Siu, X, 2026-03. [Why Your AI Agents Don't Work (Yet)](https://x.com/ericosiu/status/2033586171557908824)
8. <a id="ref-8"></a>H. Stef, X, 2026-11. [A review of about 280 agent mistakes in one repository](https://x.com/HlynurStefDev/status/2121752676899692815)
9. <a id="ref-9"></a>T. Prommer, AAIF, 2026-11. [Exit 0 Is Not Success](https://aaif.io/blog/exit-0-is-not-success-monitoring-a-fleet-of-long-running-agents)
10. <a id="ref-10"></a>X. Chen et al., arXiv:2612.02421, 2026-12. [Green CI, Swallowed Errors](https://arxiv.org/abs/2612.02421)
11. <a id="ref-11"></a>X. Zhao et al., arXiv:2607.09510, 2026-07. [Failure is a Process: The Anatomy of CLI Coding Agent Trajectories](https://arxiv.org/abs/2607.09510)
12. <a id="ref-12"></a>L. Advani, arXiv:2606.09863, 2026-06. [From Confident Closing to Silent Failure: Characterizing False Success in LLM Agents](https://arxiv.org/abs/2606.09863)
13. <a id="ref-13"></a>S. Malhotra, InfoWorld, 2026-08. [Nobody's agent fleet fails the way the vendors say it will](https://www.infoworld.com/article/4211603/nobodys-agent-fleet-fails-the-way-the-vendors-say-it-will.html)
14. <a id="ref-14"></a>Anthropic, 2026-03. [How we built Claude Code auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode)
15. <a id="ref-15"></a>Google, Site Reliability Engineering, ch. 6. [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/)
16. <a id="ref-16"></a>L. Bainbridge, Automatica 19(6), 1983. Ironies of Automation

## License

[MIT](./LICENSE)
