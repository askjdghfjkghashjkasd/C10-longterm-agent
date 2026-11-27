# architecture.md — 五层架构与 KSTAR 记忆的技术设计

## 1. 设计目标与约束

| 目标 | 具体化 | 当前实现 |
|---|---|---|
| 可替换 | 换模型/换工具/换存储不牵动其他层 | plan / tools / MemoryStore 三层接口分离 |
| 可审计 | 每次执行都能回答"为什么" | Action 记录 tool+args+ok+detail，只追加 |
| 可进化 | 使用越多越省力 | 失败→规则，重复→技能，两条回路自动触发 |
| 不越权 | 危险动作默认不可用 | denyTools 优先于 allowTools，默认拒绝 shell.exec |

不做的：会话级短期记忆、向量检索、多 Agent 协作。这三项会把当前版本从"能跑通"推回"设计稿"。

## 2. 分层与依赖方向

```
cli.mjs (接口层)
   │  只依赖 agent.mjs 暴露的 run/evolve 与 memory 只读视图
   ▼
agent.mjs (工具层 + 循环层)
   │  ToolLayer: 策略闸 + 工具注册表
   │  LongTermAgent: plan → act → reflect → evolve
   ▼
skills.mjs (技能层) ──► memory.mjs (记忆层)
```

依赖单向向下，没有回指。这是 `test/agent.test.js` 能逐个行为断言的前提：
测技能固化不需要起 CLI，测工具闸不需要落盘。

## 3. 记忆层：为什么是四层而不是一张表

单表存"任务+结果"会丢掉两样东西：**触发条件**和**执行证据**。
没有前者，事后无法判断某条经验是否还适用；没有后者，成功与否只能靠自我陈述。

因此拆成四层，用 `taskId` 串成 episode：

| 层 | 关键字段 | 生命周期 |
|---|---|---|
| situations | `text`, `ctx` | 每次 run 一条，只追加 |
| tasks | `text`, `situationId`, `state` | open → done / blocked |
| actions | `taskId`, `tool`, `args`, `ok`, `detail` | 每个工具调用一条 |
| results | `taskId`, `outcome`, `note` | 每次 run 结束时一条 |

**只追加**是硬约束：允许事后改记忆，就永远发现不了自己的判断偏差。
`episode(taskId)` 按 taskId 聚合四层，输出可直接回放的 JSON。

持久化：单文件 `data/memory.json`，每次 run 后 `save()` 全量写入。
选择全量而非增量，是因为当前量级（千条以内）全量写更简单、更不会写坏；
代价是 O(n) 写放大，任务量上万时需要换 append-only log。

## 4. 技能层：可观测的固化条件

技能固化最怕"凭感觉升级"。所以触发条件是三个可测量的事实：

1. 意图签名出现次数 ≥ `threshold`（默认 3）
2. 该签名尚未注册技能
3. 首次出现的任务里至少有 1 个**成功**的 Action（失败步骤不许进技能）

签名归一化 `SkillRegistry.signature()`：小写化 → 数字替换为 `<n>` → 去除空白与中英标点 → 截断 40 字符。
因此"统计 12 个文件"与"统计 7 个文件"是同一意图，"统计文件"与"删除文件"不是。
这一条被单独写成测试，因为归一化过宽会让技能误命中，过窄则永不触发。

## 5. 循环层：失败即中断

```
perceive  → addSituation(intent, ctx)
plan      → skill 命中 ? steps : 路由匹配 ? steps : none
act       → 逐步 tools.call，超 maxSteps(8) 截断
reflect   → 任一 Action 失败即中断，写 Result(outcome='fail', note=detail)
evolve    → distillRules() + SkillRegistry.abstract()
```

关键设计：**失败不重试、不静默**。工具失败立即中断并落库 `blocked`，
因为对长期系统而言，一条错误的"成功"比一条明确的失败贵得多——
前者会污染规则库，后者只会变成一条规则。

## 6. 工具层：策略闸的两道网

- `denyTools` 先判：命中直接返回"未授权"，即使也在白名单里。
- `allowTools` 再判：不在白名单同样是"未授权"。
- 未知工具名返回"未知工具"，不抛异常（循环层靠返回值判断，不靠 try/catch 分支）。

默认白名单只有 4 个只读/无副作用工具：`time.now`、`fs.count`、`fs.stat`、`shell.echo`。
`shell.exec` 在拒绝清单里，测试锁死这条行为。

## 7. 已知技术债

| 债 | 影响 | 处理时机 |
|---|---|---|
| plan 是确定性路由，无语义理解 | 模糊意图落到 none | 接入 LLM 时只替换 plan() |
| 记忆检索为全量加载 + 精确签名 | 上千条后变慢 | 换 SQLite + FTS5 |
| 技能固化只看频次不看价值 | 低频高价值任务不升级 | 引入"手动 pin"标记 |
| 单文件全量写 | 写放大 | 换 append-only + 周期压缩 |

写在这里而不是留在我脑子里：第三项最容易忘，也最容易在半年后变成"为什么它不学我最重要的那件事"。
