# 工程知识库（Engineering Knowledge Base）方案设计

> **状态：已拍板 v0.2（未写代码）** · 2026-11-29 · 适用：每个 DSH 工程 workspace（一个 workspace 一个工程，D22）
>
> 一句话：把对话里**代码里看不出来、以后还会用到**的知识（设备特性、程序块的隐含约定、故障案例、TIA 操作坑）
> 固化成带锚点与标签的 Markdown 文档；新对话先**检索 → 摘要筛选 → 读全文评估 → 有用才进上下文**。
>
> 本文与 [`notes-convention.md`](notes-convention.md)（工作笔记，提案）、[`tool-surface.md`](tool-surface.md)（工具面，提案）
> 是同一层级的文档，关系见 §2。**Q1–Q7 已拍板**（2026-11-29），结论见 §9；下文已按结论改写。

---

## 1. 目标、非目标、判据

### 1.1 目标

| # | 目标 | 说明 |
|---|---|---|
| G1 | 固化"不在代码里"的知识 | 设备的实际行为、块之间靠约定才成立的关系、故障的根因与处置、TIA/Openness 的已验证坑 |
| G2 | 锚定到具体程序块/设备 | v1 每条知识至少挂一个锚点（**设备 / 块**；网络、符号、硬件订货号的锚点语法预留到 v2），能从块反查知识、从知识跳到块 |
| G3 | 可读、可筛选 | 每篇开头是一段 YAML 头 + 一句话结论；标签有受控词表；能按设备、块、故障类别、硬件过滤 |
| G4 | 检索 → 评估 → 注入 | 检索结果先是摘要列表，模型自己判断相关性，只把**确认有用**的全文放进上下文 |
| G5 | 知识会过期，要能发现 | 锚点块的指纹变了，就提示"这条知识可能已过时，需复核" |

### 1.2 非目标（v1 不做）

- 不做通用编程知识库（PLC 语法、IEC 61131 教程之类，模型本身已有）。
- 不替代工程知识图谱：**结构事实**（谁调用谁、变量被谁读写）继续由图谱从代码派生；KB 只**引用**它，不复制它。
- 不做跨工程共享（一个 workspace 一个 `kb/`）；跨工程只读聚合留到 v2（与 notes-convention §5 一致）。
- 不做向量库/嵌入检索。文件是真相源，v1 用 frontmatter + 倒排式关键词打分即可（规模 <500 篇时足够）。

### 1.3 入库判据（什么值得写）

模型在对话结束前，只有同时满足下面四条才提议写入（缺一条就不写）：

1. **可复用**：以后别的问题、别的会话还会遇到（设备、块、故障类别会再出现）。
2. **代码里读不出来**：图谱或源码能直接查到的结构事实不写；写的是"为什么"、"实际怎样"、"踩过的坑"。
3. **有依据**：有可追溯的证据（`path:line`、工具调用结果、TIA 实测、用户确认的现场现象）。没证据的只能是 `confidence: hypothesis`，且默认 `draft`。
4. **有锚点**：能挂到至少一个设备或块上。挂不上的，要么是 `notes/` 里的过程记录，要么不值得写。

一次性的临时 workaround、一次会话内的试错过程、用户个人偏好，**不写入 KB**。

---

## 2. 与现有机制的关系（先对齐，避免重复造）

| 已有 / 在途 | 它管什么 | 与 KB 的关系 |
|---|---|---|
| 工程知识图谱 `knowledge/<device>/*.db` | 从 `source/` 派生的**结构**（块、网络、调用、变量读写），可全量重建 | KB 通过锚点**引用**图谱对象（v1 只到块；网络号留到 v2），不把结构抄进 KB。图谱是"是什么"，KB 是"为什么 / 实际怎样 / 踩过什么" |
| `source/<device>/_evidence.json` | 逐块指纹（权威账本） | KB 锚点记录"写入时的指纹"，用它做**过期检测**（§6），不新造哈希 |
| `notes/`（notes-convention，提案） | 过程性工作笔记、调查、交接 | **KB 是 notes 的"可复用提升版"**：notes 是过程资产，KB 是结论资产。两者共用 front matter 字段名与 lint 思路，但目录分开（§9 Q1：独立 `kb/`） |
| `docs/decisions.md` 等 | 发行版/包级决策 | KB 不写决策史；需要时用 `related` 指向决策编号 |
| `.dsh/local/` | 本机临时状态，不进 git | KB **不放这里**：它要进 git、要 review |
| 版本管理插件 `.dsh/versions.db` | 工程版本历史 | KB 文件进 git 后，`git log kb/` 即知识的演变史，不另建 |

**命名冲突（必须先解决）**：`knowledge/` 已被图谱库占用（`knowledge/<device>/<device>_knowledge.db`，
[PATH-RULES.md](../packages/dsh-engineering-context/docs/PATH-RULES.md) §2）。因此知识库目录**不能叫 `knowledge/`**，
本方案用 `kb/`。工具名同理：图谱已占用 `knowledge_search / knowledge_block / knowledge_network / knowledge_query` 等，
KB 工具统一用 `kb_` 前缀，避免模型把两者混淆。

---

## 3. 数据形态

### 3.1 目录

```
<workspace>/
├── kb/                                  ← 知识库（文本，进 git）
│   ├── README.md                        # 10 行入口：怎么读、怎么写、看 INDEX
│   ├── INDEX.md                         # 生成物（禁止手改）：按设备/类别分组的摘要表
│   ├── _vocab.yml                       # 受控标签词表（§5.2）；新增标签要先改这里
│   ├── _templates/entry.md              # 唯一模板
│   ├── _archive/                        # status: archived 的条目
│   └── <slug>.md                        # 其余全部平铺（同 notes-convention：不建主题子目录）
└── .dsh/kb/                             ← 派生索引（不进 git，可随时重建）
    └── index.json                       # 由 kb_reindex 从 frontmatter 生成
```

- **平铺**：工程规模下平铺足够；靠标签和锚点过滤，不靠目录分类。
- `INDEX.md` 与 `index.json` 都是派生物，删了可重建；真相源永远是 `kb/*.md`。
- 图片/图表（可选）放 `kb/assets/<slug>/`，单文件 ≤ 1 MB。
- `.dsh/kb/` **不需要额外 gitignore 规则**：`create_engineering_project` 已经把 `.dsh/` 整目录写进工作区 `.gitignore`（[PATH-RULES.md](../packages/dsh-engineering-context/docs/PATH-RULES.md) §6）。

### 3.2 文件名

- `[a-z0-9-]`，2–6 个词，≤ 60 字符，不带日期/版本/`final`。中文标题写在 `title`。
- 例：`fo-bus-error-after-power-on.md`、`voc-door-fullopen-n50-cycle.md`、`tia-f-download-openness-limit.md`。

### 3.3 Front matter（字段扁平，保持零依赖解析）

与 notes-convention 的规则保持一致：**不用嵌套对象、不用多行列表**，列表写成单行 `[a, b]`。
这一条是对 notes-convention 的一处取舍（锚点天然是结构化的，但为零依赖解析，把它压成单行字符串，见 §3.4）。

```yaml
---
title: 后 VOC 门的 FullOpen 不能直接 AND 进 N50（会成环）
summary: 后 VOC 门由 DTR 请求才打开；把 FullOpen 直接 AND 进 N50 会成环，应改由疏散意图预开门。
kind: program-note
status: active
confidence: verified
created: 2026-10-20
updated: 2026-11-29
tags: [dev:Sino_PEI, role:plc, topic:voc-door, topic:dtr, safety:std]
device: Sino_PEI
anchors: [block:Sino_PEI/FB/FB_VOCDoor, block:Sino_PEI/FB/FB_DTR]
fingerprints: [Sino_PEI/FB/FB_VOCDoor@a3f9c1d2, Sino_PEI/FB/FB_DTR@0b71e2a4]
session: session-3a96b402
evidence: [source/Sino_PEI/blocks/VOC/FB_VOCDoor.xml:88-120, 工具 project_sync 2026-10-20 14:12]
related: [docs/decisions.md#D26]
supersedes: []
superseded_by: []
---

# 后 VOC 门的 FullOpen 不能直接 AND 进 N50（会成环）

## 结论
...（≤ 10 行，读者只看这一段就能做决定）

## 现象与条件
（什么情况下会出现 / 在哪种工况或版本下成立）

## 依据
（每条事实给出处；推断标 **[推断]**，未验证标 **[待验证]**）

## 处置与验证
（怎么改、改完怎么证明成立；落地在哪个 commit）

## 相关
（相关条目 slug、锚点块、决策编号）
```

### 3.4 锚点（anchors）的语法

单行扁平字符串，类型前缀 + 定位。**v1 只启用 `dev:` 与 `block:`**（Q3）；后三种语法先定下来，v1 的工具遇到时原样保留、不校验，由 v2 启用：

| 前缀 | 形式 | 指向 | v1 行为 |
|---|---|---|---|
| `dev:` | `dev:Sino_PEI` | 设备（`source/<device>/`） | ✅ 目录必须存在 |
| `block:` | `block:<device>/<OB\|FB\|FC\|DB\|UDT>/<name>` | 程序块 | ✅ 必须在 `_evidence.json.objects` 里存在；记录并比对指纹 |
| `net:` | `net:<device>/<block>#<network号>` | 网络（网段） | 预留（v2）：只保留原文，不校验 |
| `sym:` | `sym:<device>.<DB或Tag>.<成员>` | 数据/标签符号 | 预留（v2）：只保留原文，不校验 |
| `hw:` | `hw:6ES7 515-2FM01-0AB0` | 硬件订货号 | 预留（v2）；v1 用标签 `hw:` 表达，见 §5.2 |

- 锚点**在写入时**校验（块必须存在于 `source/`，否则拒绝写入）。
- `fingerprints:` 的键是 `block:` 锚点去掉 `block:` 前缀后的同一串（`<device>/<类型>/<名字>`）；值是该对象 `fingerprint` 映射的确定性摘要（按 id 排序后 `id=value\n` 逐行拼接，sha256 前 8 位十六进制，与 C# `FingerprintSignature` 的输入一致），用于 §6 的过期检测。
- 块的标识用 **设备 + 类型 + 名字**，不用文件路径：文件路径含用户组，搬组不应让知识失效。

### 3.5 生命周期

```
draft ──► active ──► archived
  └────────────────────► archived（放弃）
```

| 状态 | 含义 | 检索默认是否返回 |
|---|---|---|
| `draft` | 刚提议、未经用户确认；或 `confidence: hypothesis` | 返回，但标 `[草稿]`，权重降低 |
| `active` | 用户确认过，或有实测证据 | 返回（默认） |
| `archived` | 已被替代或证明错误；只读，移到 `_archive/` | 不返回，除非显式要求 |

**"过期"不存进文件**：`freshness`（`fresh` / `anchor-changed` / `anchor-missing`）在读取时**计算**，
避免文件里的状态与代码脱节（notes-convention §5 的"派生必须可重建"约束）。

`confidence` 三档：`verified`（有实测或用户确认）/ `observed`（有代码或日志证据，未在现场复现）/ `hypothesis`（推断，必须标 `draft`）。

---

## 4. 写入流程（capture）

### 4.1 触发与执行方

- **触发**：leader 在一次有实质结论的对话结束前（故障定位完成、程序行为被澄清、TIA 坑被确认）自检 §1.3 四条判据；
  满足则**直接写 draft**（Q2），写完在回复里告知用户；转 `active` 才需要用户确认。
- **执行方**：只有 leader 写（与 notes-convention §3.8 第 7 条、D18 一致）。子 agent（expert）只在返回结果里附"建议入库的候选"，由 leader 判断。
- **先查重**：写之前用同一组锚点调用 `kb_recall`；命中同主题条目则**续写原条目**（追加现象/勘误，更新 `updated`），不新建"v2"。

### 4.2 写入路径（自动写草稿，确认后生效）

```
对话中得出结论
  → leader 判断满足 §1.3
  → kb_propose（写 draft，自动填 created/updated/fingerprints，校验锚点与标签）
  → 写完立即回到对话，在回复末尾告诉用户："已记为草稿 kb/<slug>.md，确认后转 active？"
  → 用户确认 → kb_set_status(active)；不确认 → 保持 draft（下次检索标 [草稿] 并降权）
```

- **写草稿不阻塞对话**（Q2）：`draft` 在检索里以低权重出现，误记的代价小；`active` 才是"可以当结论用"。
- 模型**不手写 YAML**：`kb_propose` 收结构化字段（title、summary、kind、anchors、tags、各节正文），由工具生成 front matter 并校验。这是 notes-convention 里"写入规则靠 persona"在 KB 上的升级（notes 的 v2 也是这个方向）。
- `kb_propose` 的校验：必填项、枚举、锚点存在性、标签 ∈ `_vocab.yml`、`## 结论` 非空、`## 依据` 非空（`confidence: verified` 时）、文件名合法且不重名。任何一条失败即拒写，并给出可修正的提示。
- 并发：**没有文件认领**（Q7：不把 dsh-file-claim 加进蓝图）。保护只剩两条：只有 leader 写；`kb_propose` 写前重读同名文件，已存在则在该文件上追加/合并而不是覆盖。多会话同时写同一 slug 的最坏结果是后写者覆盖前写者，由 `git diff` 发现。

---

## 5. 检索与注入（recall）

这是用户要求的核心闭环：**检索 → 摘要筛选 → 读全文评估 → 有用才进上下文**。
做成两个工具，中间的"评估"留给模型，而不是工具替它决定。

### 5.1 三步

```
Step 1  kb_recall(query, anchors?, tags?, limit=5)
        → 返回 Top-K 条目的【摘要卡片】（标题、summary、kind、status、confidence、freshness、命中原因）
        → 每张卡片 ≤ 200 字；总量 ≤ 1500 字。不返回正文。

Step 2  模型逐张判断：与当前问题是否相关、是否可信、是否过期
        → 只挑 0–2 条值得细读的

Step 3  kb_read(slug, section?)
        → 返回该条目的指定小节或全文（上限 3000 字符/条，单轮总量 ≤ 8000 字符）
        → 模型把读到的内容**作为依据**使用，并在回答中引用 slug
```

- **为什么不直接把 Top-K 全文塞进上下文**：这正是用户担心的"无效信息撑上下文"。摘要卡片约 1/10 体积，
  让模型先筛，成本可控，且"评估"这一步是显式的、可在对话里看到的。
- **为什么要分两个工具**：DSH 只把工具的 `render` 文本交给模型（[`tool-surface.md`](tool-surface.md) §2.2），
  结构化字段不会进上下文。所以卡片和正文都必须是**渲染好的文本**，且工具自己限界。

### 5.2 标签体系（设备相关标签）

受控词表写在 `kb/_vocab.yml`，按前缀分组，`kb_propose` 只接受词表内的标签（未知标签会拒绝并提示"先加入词表"）：

| 前缀 | 含义 | 示例 | 备注 |
|---|---|---|---|
| `dev:` | 设备名（与 `source/<device>` 同名） | `dev:Sino_PEI` | **设备相关标签的主键**，用于按设备过滤 |
| `role:` | 设备角色 | `role:plc` `role:hmi` `role:drive` `role:io` `role:network` | 同一设备一个角色 |
| `hw:` | 硬件系列或订货号前缀 | `hw:1515F` `hw:ET200SP` | 与 `hardware_inventory` 对齐 |
| `fw:` | 固件/软件版本 | `fw:V2.9` | 版本相关的结论必须带它 |
| `safety:` | 安全相关 | `safety:F` `safety:std` | F-CPU 的知识默认带 `safety:F` |
| `net:` | 通信 | `net:profinet` `net:profisafe` `net:profibus` | |
| `fault:` | 故障类别 | `fault:comms` `fault:io` `fault:motion` `fault:interlock` `fault:power` | 仅 `kind: fault-case` 必填其一 |
| `topic:` | 功能/工艺主题 | `topic:voc-door` `topic:dtr` `topic:estop` | 项目自定，随词表增长 |
| `tia:` | 工程/工具版本 | `tia:V17` | Openness 的坑按版本记 |

规则：一条 KB 最多 8 个标签；`dev:` 与 `hw:` 可以多个（一条知识跨设备很常见）；标签全小写或保留设备原名（`dev:` 例外，与 `source/` 目录名一致）。

### 5.3 排序（v1 可解释的打分）

对每条候选计算一个总分，并在卡片里写出"命中原因"（便于模型和用户判断为什么被召回）：

| 信号 | 权重（初值，待调） | 说明 |
|---|---|---|
| 锚点精确命中（当前问题涉及的块/设备） | 高 | 最强信号：`block:` 命中 > `dev:` 命中 |
| 标签交集 | 中 | 按 `dev:`、`fault:`、`topic:` 加权 |
| 标题/summary 关键词命中 | 中 | 分词后做简单 TF 计数即可，不上 FTS |
| `status` | 乘子 | `active` ×1.0，`draft` ×0.6，`archived` 不参与 |
| `confidence` | 乘子 | `verified` ×1.0，`observed` ×0.9，`hypothesis` ×0.7 |
| `freshness` | 乘子 | `fresh` ×1.0，`anchor-changed` ×0.6 并标 `[锚点已变更，需复核]`，`anchor-missing` ×0.3 |

- 锚点来源：工具入参的 `anchors`（模型从问题里抽出的块名/设备名）；未给时，`kb_recall` 用 `source/` 里块名/设备名做**字面匹配**自动抽取（能找到的才算锚点）。
- 无锚点、无标签、关键词也无命中 → 返回"无相关条目"，**不**强行给 Top-K。

### 5.4 与图谱的联动（软依赖）

- 模型调 `knowledge_block(block)` 看块结构时，**同时**调 `kb_recall(anchors=[block])` 即可拿到挂在该块上的知识；
  两者是模型侧的组合，不需要改图谱插件。
- v2 再考虑把 `kb_refs` 表写进图谱库（按锚点反查更快），届时 `kb/` 仍是真相源。

### 5.5 自动注入（v1 不做，Q5）

理想形态是"每轮用户输入命中锚点时自动把摘要卡片插进上下文"。**当前未证实** DSH 对外是否提供"每轮前注入"的扩展点
（本次只在仓库文档里核对，没有去读宿主源码，且本机 `desktop` 安装的宿主目录不在预期路径下）。
Q5 已定：**v1 不依赖自动注入**，走模型主动调用 + persona 规则（§7）。自动注入不属于 v1 范围，待宿主扩展点核实后再作为增强项评估。

---

## 6. 过期与复核

| 情况 | 检测 | 处理 |
|---|---|---|
| 锚点块指纹变了 | 读取时比较 `fingerprints:` 与当前 `_evidence.json` | `freshness: anchor-changed`，卡片标 `[锚点已变更，需复核]`，降权；读全文时提示"该块在写入后被修改" |
| 锚点块被删/改名 | `_evidence.json` 的 `tombstones` 或找不到 | `freshness: anchor-missing`，降权 |
| 知识被推翻 | 人工或 leader 判断 | 新条目 `supersedes: [old]`，旧条目 `archived` + `superseded_by` |
| 长期无人用 | 统计 `kb_read` 次数（可选，v2） | 仅提示，不自动归档 |

复核不自动改正文：工具只提示，**改写由 leader 在有证据时做**，并把 `fingerprints` 更新为当前值、`updated` 改为今天。

---

## 7. Agent 集成（落在 profile 蓝图的哪一层）

按仓库 AGENTS.md §1 的规则（宿主面工具会被所有 agent 继承；preset 必须整份重述）：

| 工具 | 归属 | 理由 |
|---|---|---|
| `kb_recall`、`kb_read` | leader + expert（expert 只读） | 检索与读取是只读的，expert 做深挖时也需要 |
| `kb_propose`、`kb_set_status`、`kb_reindex` | **仅 leader** | 写入只有一个通道（notes §3.8 第 7 条） |

- **不要**把这些工具放进宿主面（`- id: dsh-base` 之类全局层）让所有 agent 共享——那会让 expert 也拿到写入口。
  必须拆成独立 `/tools` 行，由 `preset-leader` / `preset-expert` 分别声明（同 D23 的做法）。
- `preset-leader` 的 persona 要补一段"何时检索、何时提议写入、写入后要告诉用户"。**不要**在 persona 里写 `{{cwd}}` 之类
  未注册的变量（只能用 `provider`、`model`，否则整轮失败，见 AGENTS.md §1 第 5 条）。
- 修改蓝图后按 AGENTS.md §1 第 2、4 条验证：preset 整份重述、已物化的 profile 要同步而不是覆盖。

persona 规则草稿（落地时再细化）：

> 遇到涉及具体设备或程序块的问题时，先调用 `kb_recall`；只对摘要中与当前问题直接相关、且可信的条目调用 `kb_read`；
> 回答时引用所用条目的 slug。对话结束前，若本次得出了可复用、有依据、能挂到设备或块上的结论，调用 `kb_propose` 记为草稿，
> 并请用户确认是否转为 active。不要把未经证据支持的推测写入知识库。

---

## 8. 实现位置与前置问题

### 8.1 实现位置（已定）

- 新包 `packages/dsh-engineering-knowledge/`（`@automation-suite/engineering-knowledge`）：工具 + `kb/` 读写 + 校验 + 索引。
  不并入 `dsh-engineering-context`，避免把"工程布局"与"知识"两个职责搅在一起。
- 纯逻辑（frontmatter 解析、校验、打分、卡片渲染）做成无 IO 模块，走 `node:test`，与现有 `engineering-graph` 的测试风格一致。
- 与图谱、接口插件的交互只读：`_evidence.json` 读指纹；块存在性靠 `source/`；图谱只做软检查。
- **P2 已落地为 `scripts/kb.mjs`**（`check` / `index` / `index --check`，零依赖）+ `scripts/test-kb.mjs`；
  P3 把同一套校验逻辑搬进包，脚本保留为无需构建的验收口。

### 8.2 前置条件（已按拍板结果收敛）

1. **工具名不能与图谱的 `knowledge_*` 冲突**（已采用 `kb_` 前缀）。
2. **锚点的块标识依赖 `source/` 的导出结构**：`block:` 的类型段（`OB/FB/FC/DB/UDT`）需要确认与 `_evidence.json` 的 `category` 取值一致（实现前查一次）。
3. **并发写没有文件认领**（Q7）：只能靠"只有 leader 写"与写前重读；若将来多会话频繁写 `kb/`，再单独讨论是否引入 dsh-file-claim。

---

## 9. 已拍板（2026-11-29）

| # | 问题 | 决定 |
|---|---|---|
| Q1 | 知识库目录：独立 `kb/`，还是并入 `notes/`？ | **独立 `kb/`**：notes 是过程资产（会很多、可以丢），kb 是结论资产（要精、要可检索）；两者 front matter 共用字段名 |
| Q2 | 写入需要确认吗？ | **自动写 draft**，用户一句话确认后转 `active` |
| Q3 | 锚点粒度到哪一层？ | **v1 到块（+ 设备）**；`net:` / `sym:` / `hw:` 语法预留，v2 启用 |
| Q4 | 是否入 git？ | **入库**；`.dsh/kb/` 不入（已被现有 `.dsh/` 规则覆盖） |
| Q5 | v1 是否依赖自动注入？ | **不依赖**：模型主动调用 + persona 规则 |
| Q6 | 作用域是否只到本工程？ | **是**：一个 workspace 一个 `kb/`；跨工程聚合放 v2 |
| Q7 | 是否把 dsh-file-claim 加进蓝图？ | **不加**；并发保护降级为「单写者 + 写前重读」（§4.2、§8.2 第 3 条） |

已回填为 [`decisions.md`](decisions.md) **D43**（2026-11-29），并同步了 [`roadmap.md`](roadmap.md) 与根 README §2；P2 脚本见 §10。

---

## 10. 分阶段落地与验收

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0（本文）** | ✅ 方案定稿，Q1–Q7 已拍板（2026-11-29） | 本文 §9 全部有决定 |
| **P1 目录与约定（手工，零代码）** | 在**目标工程 workspace**（不是本仓库）建 `kb/README.md`、`_templates/entry.md`、`_vocab.yml`；手工写 3–5 条种子知识（取自近期故障结论或 notes 试点） | 种子条目人工能按 `dev:`/`block:` 找到；模板字段齐全 |
| **P2 校验与索引（脚本）** | ✅ 2026-11-29：`scripts/kb.mjs check` / `index` / `index --check` + `scripts/test-kb.mjs`（22 项）；frontmatter、锚点（对 `_evidence.json`）、标签词表、取代链、INDEX 与 `.dsh/kb/index.json` | `node --test scripts/test-kb.mjs` 22 项全通过；`index --check` 能发现 stale |
| **P3 工具与注入（插件）** | ✅ 2026-11-29：新包 `packages/dsh-engineering-knowledge` 实现 `kb_recall` / `kb_read` / `kb_propose` / `kb_set_status` / `kb_reindex`；宿主行不注册工具，`/read` 挂 leader+expert、`/write` 仅 leader；persona 规则已写入两个 preset | `node scripts/run-tests.mjs` 8 项全通过；测试环境真实对话：`kb_recall` 返回 3 张卡，`kb_read` 引用「结论」首句，无失败 |
| **P4 复核与度量（v2）** | 过期提示、`kb_refs` 进图谱库、读取次数统计、跨工程只读聚合、`net:`/`sym:`/`hw:` 锚点启用 | 按需求再定 |

> P1 的目录**不要建在本仓库**：本仓是插件 monorepo，不是工程 workspace。`kb/` 属于每个受管工程的工作区
> （`tia/` + `source/` 所在的那棵树），由使用者在真实项目里启用。

### 10.1 P1 的"合格种子"判定

一条种子知识合格，当且仅当：`## 结论` 能让没看过对话的人做决定；`## 依据` 每条都能点回 `path:line` 或工具结果；
`anchors` 至少一个能在 `source/` 里找到；`tags` 全部在词表内。

---

## 11. 风险

| 风险 | 表现 | 缓解 |
|---|---|---|
| 把推测当结论写进去 | 下次被当事实引用，误导调试 | `confidence` 三档 + 无证据默认 `draft` + 权重降低 + 回答中必须引用 slug |
| 知识过期 | 块改了，条目还说旧逻辑 | 指纹比对（§6）；卡片显式标注；读全文时提示 |
| 上下文膨胀 | 检索把大量文本塞进上下文 | 两阶段（卡片 → 全文）+ 单条与单轮字符上限 |
| 找不到相关条目 | 模型不知道有 KB，或锚点抽不出来 | 关键词/标签兜底；persona 规则；`kb_recall` 给出"无命中"的明确结果 |
| 重复条目泛滥 | 同一故障写了三篇 | 写入前必查重并续写；`kb_propose` 在锚点+标签高度重合时拒绝并提示续写 |
| 写入并发 | 多会话同时改 `kb/` | 单写者（leader）+ 写前重读合并；**不做文件认领**（Q7），后写者覆盖由 git diff 发现 |
| 敏感信息 | IP、密码、客户数据进了 git | 沿用 notes-convention §3.8 第 9 条；`kb_propose` 做简单的敏感模式扫描并拒绝 |
| 与 notes/ 目录分裂 | 两处各写一套，互不引用 | 已定独立 `kb/`（Q1）；两者共用 front matter 字段名；notes 里成熟的结论由 leader 手工提升为 kb 条目（v1 不做自动提升） |

---

## 12. 与当前代码的衔接点（已核对）

- 工程布局：`tia/` `source/` `knowledge/` `handoff/` `.dsh/local/`（[PATH-RULES.md](../packages/dsh-engineering-context/docs/PATH-RULES.md) §2）。
- 块的指纹与账本：`source/<device>/_evidence.json` 的 `objects.<key>.fingerprint`（同上 §2.1）。
- 图谱的节点种类：`OB`/`FB`/`FC`/`DB`/`UDT`/`Network`/`Variable` 等（`packages/dsh-engineering-graph/engine/Graph/SchemaVocabulary.cs`）。
- 图谱的工具名：`knowledge_workspace / knowledge_schema / knowledge_ingest / knowledge_update / knowledge_query / knowledge_search / knowledge_block / knowledge_network / knowledge_variable_usage`（`packages/dsh-engineering-graph/src/tools.ts`、`drilldown-tools.ts`）。
- 工具结果只有 `render` 文本进入模型上下文（[tool-surface.md](tool-surface.md) §2.2）。
- 工作笔记提案：[notes-convention.md](notes-convention.md) §3.3–3.8。
- 硬件清单：`hardware_inventory` 工具（AGENTS.md §7.1 提到）。
- P2 脚本：`scripts/kb.mjs`（`check` / `index` / `index --check`，零依赖）与 `scripts/test-kb.mjs`（22 项）。
- P3 插件：`packages/dsh-engineering-knowledge`（5 个工具按 `/read`、`/write` 两行挂载，8 项单测），见该包 README。

**未核对（已标为待验证）**：DSH 是否有"每轮前注入上下文"的扩展点（§5.5，v1 不依赖）；`_evidence.json` 的 `category` 取值全集（§8.2 第 2 条）。

---

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-11-29 | 初稿：目录、front matter、锚点、标签、检索注入、过期复核、agent 集成、分期 |
| v0.2 | 2026-11-29 | 按 Q1–Q7 拍板：独立 `kb/`；自动写 draft；v1 锚点只到设备+块；入 git；不依赖自动注入；只到本工程；不加 dsh-file-claim |
| v0.3 | 2026-11-29 | 固化 D43；P2 落地为 `scripts/kb.mjs` + 22 项单测；指纹摘要改为 8 位十六进制并写明算法 |
| v0.4 | 2026-11-29 | P1 在 HF48e 写 4 条种子；P3 落地为 `packages/dsh-engineering-knowledge`（8 项单测）；测试环境对话级验证通过 |
</content>
