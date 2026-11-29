# @automation-suite/engineering-knowledge

工程知识库（KB）插件：把对话里**代码读不出来、以后还会用**的结论（设备行为、块间约定、故障案例、TIA/Openness 的坑）固化成带锚点与标签的 Markdown，检索时先给摘要卡片，再按需读全文。

设计见发行版仓库 [`docs/knowledgebase-plan.md`](../../docs/knowledgebase-plan.md)，决策见 `D43`。

## 文件布局

```
<workspace>/
├── kb/                      # 真相源（进 git）
│   ├── README.md
│   ├── INDEX.md             # 派生，自动重建
│   ├── _vocab.yml           # 受控标签词表
│   ├── _templates/entry.md
│   ├── _archive/            # 已归档条目
│   └── <slug>.md
└── .dsh/kb/index.json       # 派生机器索引（不进 git）
```

## 工具（按权限分两行）

| 行 | 工具 | 挂给谁 |
|---|---|---|
| `/read` | `kb_recall`、`kb_read` | leader + expert |
| `/write` | `kb_propose`、`kb_set_status`、`kb_reindex` | **仅 leader** |

宿主行不注册任何模型工具（D23）。`/read` 只读；写入只走 `/write`。

- `kb_recall`：返回 Top-K **摘要卡片**（标题、slug、kind/status/confidence/freshness、锚点、summary、命中原因），不返回正文；`freshness` 是读取时按 `_evidence.json` 现算的。
- `kb_read`：读一条的某个 `##` 小节或全文，硬上限 3000 字符（可调 500–6000）。
- `kb_propose`：生成并校验 front matter（锚点必须存在、标签必须在词表内、`## 结论` 必填、`verified` 需 `## 依据`），新条目一律 `draft`；同名条目存在时需 `append: true` 续写。
- `kb_set_status`：只允许 `draft→active`、`draft→archived`、`active→archived`；归档移到 `kb/_archive/`。
- `kb_reindex`：校验全库并重建 `kb/INDEX.md` 与 `.dsh/kb/index.json`；`kb/` 不存在时先建骨架。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `kbDirName` | `kb` | 知识库目录（相对 workspace） |
| `sourceDirName` | `source` | 导出源树目录；锚点与指纹从这里读 |
| `stateDirName` | `.dsh` | 派生索引目录 |
| `requireWorkspace` | `true` | 拒绝 workspace 之外的路径（测试才关） |

## 开发

```powershell
node scripts/link-dsh-runtime.mjs   # 裸 checkout 首次
node scripts/tsc.mjs -p tsconfig.json --noEmit
node scripts/run-tests.mjs          # 先构建，再 node:test（8 项）
```

`lib/` 不提交；`run-tests.mjs` 先构建。工具测试用真实临时工作区与假 `_evidence.json`，不依赖 TIA 或真实工程。
