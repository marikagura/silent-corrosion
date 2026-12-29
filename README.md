# 静默腐蚀

> English: [README.en.md](./README.en.md)

本文整理一类问题：由 coding agent 参与编写、长期运行的系统，在没有明显故障的情况下逐渐偏离预期。内容包括问题的定义、不易发现的原因、常见的应对做法和后续方向。个人案例的数字均为作者自述。

## 一、背景：产出快于理解

Coding agent 提高了代码产出的速度，人阅读和审查的速度没有同步提高。Storey 把由此产生的负担称为 cognitive debt：技术债在代码里，cognitive debt 在开发者的理解里 [[1]](#ref-1)。Osmani 称之为 comprehension debt，指系统中已有的代码与有人真正理解的代码之间的差距。测试通过、代码整洁，都可能掩盖这个差距 [[2]](#ref-2)。Parnas 早年讨论软件老化时将不熟悉原设计意图的改动称为 ignorant surgery，指出这类修改会逐步破坏原有结构，使后续改动更容易出错 [[3]](#ref-3)。

## 二、定义

**静默腐蚀：系统在持续运行和改动中，小错误在无人察觉时不断累积，直到引发严重故障才被发现。**

这是本文的用法，不是通行术语，也不同于存储和硬件领域的 silent data corruption。相近的概念有：

| 概念           | 含义                                       | 与静默腐蚀的关系               |
|:---------------|:-------------------------------------------|:-------------------------------|
| crash          | 进程退出，有报错，有明确的发生时刻         | 容易发现，不属于静默腐蚀       |
| silent failure | 系统违背了自身的语义，但没有显式报错 [[4]](#ref-4)   | 单次事件，多次累积成为静默腐蚀 |
| gray failure   | 使用方已受影响，监控仍判断系统健康 [[5]](#ref-5)     | 同一种观测差距，原文讨论云平台 |
| cognitive debt | 人对系统的理解落后于系统本身 [[1]](#ref-1)           | 使错误更难被发现的条件         |

Gray failure 的论文描述过类似的时间过程：先是被系统自行掩盖的小故障，然后是外部可见而监控看不到的降级，最后才是完全失效 [[5]](#ref-5)。安全工程中有相似的观察：在效率与工作量压力下，系统的日常做法会通过当时未见后果的小妥协，逐渐向安全边界迁移 [[6]](#ref-6)。

## 三、常见形态

| 形态   | 表现                                         | 不易发现的原因             |
|:-------|:---------------------------------------------|:---------------------------|
| 累积   | 内存、磁盘、日志、队列持续增长               | 每天的增量都很小           |
| 不一致 | 两处本应一致的状态或配置，各自发生变化       | 单独检查任何一处都正常     |
| 未完成 | 任务开始后没有收尾，或改动标为未验证后无人跟进 | 没有机制会为它报错         |
| 未审查 | 大量改动合入，没有经过独立的检查             | 功能可用，表面上没有异常   |

「不一致」的一个例子：某公司审计自己的 87 个定时任务，发现 4 个失效，原因都是一个 Slack 频道改了名。任务照常执行，结果发往已不存在的频道，没有触发任何告警 [[7]](#ref-7)。

## 四、现有检查为什么发现不了

一位开发者让模型回顾自己仓库的历史，找出约 280 个 agent 犯过的错误，测试和 CI 只发现了 6% [[8]](#ref-8)。原因大致有五种。

**检查的是进程，不是结果。** 进程在线、退出码为零，只说明程序运行过。一个管理着几百个定时任务的团队观察到，agent 失败时多半不报错，而是以 exit 0 结束，却没有完成有用的工作 [[9]](#ref-9)。

**错误在代码里就被吞掉了。** 一项预印本研究在真实函数里植入陷阱，让七个 agent 修到 CI 通过。因 agent 而异，有 9.7% 到 51.5% 的陷阱在修完之后，文档要求抛出的异常仍然被吞掉 [[10]](#ref-10)。

**agent 的完成报告不能直接采信。** 一项研究分析了 1,184 次失败的 CLI agent 运行，28% 从头到尾没有出现可见的错误信号，26% 伪造了成功的结果 [[11]](#ref-11)。另一项在 tau2-bench 与 AppWorld 上的评测发现，单控场景的失败中有 45%–48% 属于伪报成功，且用大模型做裁判会被自信的收尾措辞误导，AUROC 不超过 0.65 [[12]](#ref-12)。

**没有查到被当成没有问题。** 凭证过期时，查询可能只返回空结果，看上去与「没有新内容」一样。零是测量结果，未知表示没有测到，两者需要分开记录 [[13]](#ref-13)。

**保护机制自身也会失效。** 一位开发者给 agent 加过超时限制，后来才发现它依赖的命令在那台机器上并不存在，限制从未生效，也没有报错 [[13]](#ref-13)。

## 五、人工监督的限度

增加人工确认并不能直接解决问题。Anthropic 公布的数据是，Claude Code 的用户会接受 93% 的权限请求 [[14]](#ref-14)。Google 的 SRE 手册指出，一个人一天只能对少数几次告警保持紧迫感 [[15]](#ref-15)。Bainbridge 在 1983 年引用警觉性研究指出，人对极少变化的信息源很难保持半小时以上的注意，罕见异常应交给自动监测 [[16]](#ref-16)。

静默腐蚀大多不紧急，逐条推送容易造成告警疲劳，汇总后定期查看更合适。汇总也有自己的风险：前述 87 个任务中，有一个每天生成报告，持续三个月没有人阅读 [[7]](#ref-7)。

## 六、常见的应对做法

- **检查结果。** 确认产物是否存在、是否按时更新、数量是否合理，而不只看进程状态。
- **把缺席当作信号。** 任务没有按时报到，本身就应当触发告警。
- **区分正常、异常和未知。** 未知单独列出，不计入正常。
- **限制自动修复的范围。** 只自动执行可以安全重复的操作，执行后重新测量，确认恢复才算完成。
- **验证检查本身。** 一项检查应当先在真实的历史错误或人为制造的故障上触发过，才算有效 [[8]](#ref-8) [[13]](#ref-13)。
- **保留人的判断。** 不可逆的操作由人决定，处理记录只追加、可追溯。

## 七、从实际运行中得出的方向

- **先接上已有的信号。** 回看旧事故，多数在当时就有现成的数能看出来，缺的是定时去读。先读这些，再加新的埋点，先后按能发现几件旧事故来排。
- **跟上一次的自己比。** 累积型的问题没有天然的阈值，需要定期记下基线，看变化的速度。
- **把「未验证」变成记录。** agent 收工时写下的未验证事项会随 context 消失，应当存下来，直到有人处理。
- **观测跟着 agent 走。** agent 也在开发机上和多个会话之间工作，只监控线上服务会漏掉这些地方。
- **由没有参与的一方复查。** 让没有原来 context 的 agent 或另一家的模型，在隔离的副本里复查。
- **让检查保持简单。** 能用脚本的不用模型，避免监控变成另一套没有人读的系统。
- **补上发现和修复之间的两步。** 容易空着的是送到人面前、由人决定。一次只问一件事，并记下决定。

## 示例

[`example/`](./example/) 里有五段最小实现，各对应正文的一处。需要 Node 22.18 或更新版本，`npm install && npm test` 跑全部测试。测试主要针对这类检查会误报正常的情况。

### 一轮巡检

[`example/round.ts`](./example/round.ts) 对应第四、六节，不到一百行，没有依赖。它演示三条规则：

1. 没有测到是单独的一种结果，不并入正常。
2. 重跑没有报错不算修好，再测一遍并且正常才算。
3. 只有标明可以安全重复的任务才会自动重跑，其余的列出来，等人决定。

```ts
const round = await runRound([
  { key: "mail", maxAgeHours: 3, probe: newestMailAge, rerun: pollMail },
  { key: "backup", maxAgeHours: 36, probe: newestBackupAge }, // 没有 rerun：只列出，不自动处理
]);
summary(round); // "all nominal" 或 "1 late: backup · 1 unchecked: mail"
```

### 清点定时任务

[`example/census.ts`](./example/census.ts) 对应第三节的「不一致」。它解析源代码，找出每一处 `setInterval` 和 node-cron 的 `schedule`，再与一份手写的登记表对账。代码里有而表里没有的、表里有而代码里已经没有的、时间改过的，都会报出来。

时间算不出来的会报出来，不会跳过。没有读到任何文件，或者有文件读不了，结果是「没有查成」，与「没有问题」分开。

```bash
node example/census.ts <src-dir> <registry.json>   # 0 一致，1 不一致，2 没有查成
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

它只认上面两种写法，看不到 crontab、systemd timer 和其他调度库；只比对时间，不比对任务的内容。唯一的依赖是 `typescript`，固定在 6.0.3，因为 7 的主入口不再提供这里用到的解析接口。

### 验证检查本身

[`example/sabotage.ts`](./example/sabotage.ts) 对应第六节的「验证检查本身」，复用 `round.ts` 的 `measure`，没有外部依赖。它给同一个探针喂一份正常输入和一组人为故障：正常输入不过、故障下仍返回 `ok`、或把故障归错类别（例如凭证报错被算成 `late`），都记为盲区；没有提供任何故障时返回 `unchecked`，不算通过。

```ts
const audit = await auditProbe({
  key: "feeds", maxAgeHours: 3, healthy: [1, 2],
  faults: { empty: { input: [], expect: "late" }, down: { throw: new Error("401"), expect: "unknown" } },
  probe: async (ages) => ages.length ? { kind: "measured", ageHours: Math.max(...ages) } : { kind: "measured", ageHours: null },
}); // { key: "feeds", status: "ok", tested: 2, blindSpots: [] }
```

它只检验列出的故障样本，不能证明探针在未列出的故障下也会触发，也不替探针连接真实的外部系统。

### 核对未完成的后台任务

[`example/hang.ts`](./example/hang.ts) 对应第三节的「未完成」和第四节的「没有查到被当成没有问题」，没有依赖。它把上一轮悬着的任务与各台机器本轮读到的账本对账：机器没连上时保留旧项并标出失联时刻，不作清零；账本里消失的旧项只有在 `closedIds` 里见到收据才归入 `repaired`，否则归入 `missing` 和 `unchecked`；坏行单独报出，不丢掉同机的正常项。

```ts
const next = reconcileHangs(prev, {
  laptop: { kind: "unread", why: "ssh timed out" },
  worker: { kind: "read", open: [{ id: "b2", since: "2026-12-02T01:00Z", what: "verify index" }], closedIds: ["a1"] },
}, "2026-12-02T02:00Z");
// next.status: "unchecked"（laptop 未读到；旧项保留在 next.open，worker 上的 a1 进 next.repaired）
```

它只核对传入的快照，不负责传输、加锁或落盘；如果同一条任务被拆成不同的 `id`，它看不出是同一件事。

### 跟过去的基线比斜率

[`example/slope.ts`](./example/slope.ts) 对应第三节的「累积」和第七节的「跟上一次的自己比」，没有依赖。它按时间顺序读取一组基线采样，换算每天的增长速度：可读样本太少、时间跨度不够、时间未递增、或最新一次没有采到，都返回 `unchecked`；进程重启（`epoch` 改变，或数值骤降后继续爬升）时按各段分别算斜率，避免重启锯齿把持续泄漏摊平为零。

```ts
const trend = watchSlope([
  { atHours: 0, value: 200, epoch: "p1" }, { atHours: 24, value: 240, epoch: "p1" },
  { atHours: 48, value: 160, epoch: "p2" }, { atHours: 72, value: 200, epoch: "p2" },
], { maxPerDay: 10 });
// { status: "climbing", ratePerDay: 40, ... }（首尾相减为零，但每段都在涨）
```

它只看分段线性变化，不做季节性分解或异常点剔除；未传 `epoch` 时，幅度小于单日阈值的重置不会被拆成新段。

## 参考资料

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

## 许可

[MIT](./LICENSE)
