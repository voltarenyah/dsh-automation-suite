# 发布记录与流程

本文件是发行版的**发布台账**：记录了哪些版本发布过、每个版本对应哪个提交，以及下次发布
必须走哪些步骤。版本摘要另见根 [`CHANGELOG.md`](../CHANGELOG.md)。

桌面安装包的额外步骤（app layer、壳、Inno、`desktop-manifest.json`、sha256）见
[`docs/releases/desktop.md`](releases/desktop.md)。

> **唯一事实来源**：GitHub Releases 与其 git tag（`v<version>`）。本文件与 `CHANGELOG.md`
> 是仓库内的镜像；三者不一致时，以 GitHub Release 的资产与 tag 为准，并立即修正台账。

---

## 1. 已发布版本

| 版本 | 发布日期 | profile 名 | 主要变化 | 内容提交 | 远端 tag 现状 |
|---|---|---|---|---|---|
| **0.2.8** | 2026-12-08 | `dsh-automation-suite`（桌面固定 profile） | **经典 HMI 扩到 8 个工具**（新增 `hmi_import` 整屏写回与 `hmi_edit_property` 属性算子，D44；真机往返 `identical` / 9083 属性，属性算子两组 0 错误编译）；**AWP 用户页面全链路**（`/web` 行 5 工具，不持控制器，2026-12-01 真机跑通页面→Web DB→下载→取回真值，D45/D46）；**V17 指令离线索引随包**（1466 主题 / 1235 指令）+ `instruction_search` / `instruction_doc`；**68 条指令增强层全部 `compiled`**；`network_comments` 批注约定（D37）；`project_commit` 支持 `scope: 'hmi' \| 'hardware'`；`start-env.ps1` 每次启动同步政策层（`sync-profile-patch.mjs`） | `fee6f43` | ✅ `v0.2.8` → `fee6f43` |
| **0.2.7** | 2026-11-29 | `dsh-automation-suite`（桌面固定 profile） | **插件 scope 统一**（`@automation-suite/*`，D39；旧 profile 必须重建）；**版本历史拆到 `@automation-suite/version-control`**（10 工具 / 54 测试；`project_commit` 在 TIA 关闭时可用，D41/D42）；**工程知识库 `kb/`**（`kb_*` 工具 + `scripts/kb.mjs`）；**LAD 接线视图 / `knowledge_call_sites`**；编译 error/warning 全部可见、导入前 Simatic ML 预检；`ui-brandmark` 下线、首页品牌移入桌面壳（D40）；测试 home 与发布 home 分离；16 个包 publish-ready | `df0f061` | ✅ `v0.2.7` → `df0f061` |
| **0.2.6** | 2026-11-23 | `dsh-automation-suite`（桌面固定 profile） | **测试门禁修复**（`@automation-suite/dsh-tool-git` 适配 DSH 0.2.2 的 executor/批次 API，51/51）；共享 `plugin-runtime` 缓存改为同版本增量补齐，并行测试不再互删；**交接提交带 `Reference: handoff:<id>`**（导入提示 + leader/auditor 政策）；**源索引 `source/_dsh-engineering-context.json` 不再入库**（新工作区自动忽略，旧工作区需 `git rm --cached` 一次）；无运行时功能变化 | `482d64d` | ✅ `v0.2.6` → `482d64d` |
| **0.2.5** | 2026-11-11 | `dsh-automation-suite`（桌面固定 profile） | **Plugins 页真正能装插件**（profile 保留 `tarballs/` + `pnpm-lock.yaml` + `file:` 规格，安装器按本机重写 `.modules.yaml`，doctor 硬检查）；**PLCSIM 工作区快照 + F-CPU 型号**（先扫描再创建、`Key facts`、证书规则）；**TIA 同步 `force` 跳过 checksum 快路径**、导出清单保留跳过项 + 原子覆盖；DSH 0.2.2 的 `agent-preset/invalid` 修复；D36 V17/V18 路线文档 | `5cde3e1` | ✅ `v0.2.5` → `5cde3e1` |
| **0.2.4** | 2026-11-10 | `dsh-automation-suite`（桌面固定 profile） | **报告问题入口**（标题栏 `Application → 报告问题…` + 托盘 `Report issues`）；**最大化后任务栏可点**（`WM_GETMINMAXINFO` 钉到工作区，含副屏）；站点双语 | `cf0caa3` | ✅ `v0.2.4` → `cf0caa3` |
| **0.2.3** | 2026-11-08 | `dsh-automation-suite`（桌面固定 profile） | **首页 hero 品牌**（dsh-automation-suite / TIA-V17 / 桌面壳图标）；侧栏中文（提示词引导 / 项目看板）；右侧栏五个 tab 独立图标；应用内目录选择器 | `44bdef6` | ✅ `v0.2.3` → `44bdef6` |
| **0.2.2** | 2026-11-08 | `dsh-automation-suite`（桌面固定 profile） | **DSH 桌面版标题栏**；Application/Edit 菜单与窗口按钮；去掉标题条上方黑边；无框客户区 + 边缘缩放 | `91ff64e` | ✅ `v0.2.2` → `91ff64e` |
| **0.2.1** | 2026-11-08 | `dsh-automation-suite`（桌面固定 profile） | **DPI + 图标热修复**；PerMonitorV2 显式生效；多尺寸 app.ico | `e212031` | ✅ `v0.2.1` → `e212031` |
| **0.2.0** | 2026-11-08 | `dsh-automation-suite`（桌面固定 profile） | **首个桌面安装包**；DSH/WebView2 自动补齐、固定 profile 合并、doctor；干净 Win11 LTSC VM 验收 | `c981aac` | ✅ `v0.2.0` → `c981aac` |
| **0.1.5** | 2026-11-07 | `dsh-automation-suite-v0.1.5` | **最后一个 Web 启动版**；doctor；图谱引擎 net10 自包含；Changes P1 + 0.1.4 后 5 个插件 | `c89d130` | ✅ `v0.1.5` → `c89d130` |
| **0.1.4** | 2026-10-26 | `dsh-automation-suite-v0.1.4` | 四个内置 preset 默认禁用；选择器只留 3 个 | `de237b8` | ⚠️ `v0.1.4` → `bee7947`（旧一版） |
| **0.1.3** | 2026-10-26 | `dsh-automation-suite-v0.1.3` | 专用 DSH_HOME；`start.cmd` / `install.json`；自动端口 | `bee7947` | ⚠️ `v0.1.3` → `2d83df5`（旧一版） |
| **0.1.2** | 2026-10-26 | `dsh-automation-suite-v0.1.2` | `install.cmd`（MOTW/执行策略） | `9197005` | ⚠️ `v0.1.2` → `d19a904`（旧一版） |
| **0.1.1** | 2026-10-26 | `dsh-automation-suite-v0.1.1` | 版本化 profile；junction 防护；`-Force` 备份；加入 plcsim | `d19a904` | ⚠️ `v0.1.1` → `fe0ed14`（旧一版） |
| **0.1.0** | 2026-10-23 | `dsh-automation-suite` | 首个公开版本；zip + `install.ps1` | `dab47a3` | ✅ `v0.1.0` → `dab47a3` |

> “内容提交”是**真正包含该版本发布内容**的 commit；复现某个版本时用它，不要用当前 tag。
> **v0.1.5 起 tag 已正确指向内容提交**（`v0.1.5` → `c89d130`），不再有 v0.1.1–v0.1.4 的偏移问题。

---

## 2. 已知问题：v0.1.1–v0.1.4 的 tag 偏移

### 现象

`v0.1.1` 到 `v0.1.4` 的 tag 都指向**上一个版本的内容提交**：

```
v0.1.4 -> bee7947   （v0.1.3 的内容：start.cmd / 专用 home）
v0.1.3 -> 2d83df5   （v0.1.3 之前的文档提交，没有 start.cmd）
v0.1.2 -> d19a904   （v0.1.1 的内容：版本化 profile）
v0.1.1 -> fe0ed14   （v0.1.x 之前的仓库 HEAD）
v0.1.0 -> dab47a3   ✅ 正确
```

### 原因

发布时先执行了 `gh release create`（tag 落在当时的 HEAD），**之后**才提交该版本的内容。
GitHub Release 的资产是对的（从工作树构建），但 tag 指向的 commit 不含这些改动。

### 验证

```powershell
# v0.1.4 的 tag 里，内置 preset 仍是注释状态（未禁用）
git show v0.1.4:profile/dsh-automation-suite/cordis.patch.yml |
  Select-String 'preset-standard' -Context 0,2
# v0.1.4 的内容提交里是启用状态
git show de237b8:profile/dsh-automation-suite/cordis.patch.yml |
  Select-String 'preset-standard' -Context 0,2
```

### 影响

- `git checkout v0.1.x` 不能复现对应版本的源码；
- 自动更新/溯源若用 tag 会拿错内容。

### 处理（**待确认**）

| 方案 | 做法 | 代价 |
|---|---|---|
| **A. 重指 tag（推荐）** | 把 `v0.1.1`→`d19a904`、`v0.1.2`→`9197005`、`v0.1.3`→`bee7947`、`v0.1.4`→`de237b8`，然后 `git push --force origin <tags>` | 需要 force-push 公开 tag；GitHub Release 的 tag 会显示新 commit，资产不变 |
| B. 保留现状 | 只用本表的“内容提交”列复现 | tag 持续误导；不推荐 |

在方案 A 执行前，**不要**用 tag 复现版本；用上表的“内容提交”。

---

## 3. 版本号规则

- **发行版版本**独立于插件版本与 DSH 版本；用 `X.Y.Z`（可带预发布段）。
- 发布 tag：`v<version>`；**永不复用**已发布过的版本号。
- profile 名：`dsh-automation-suite-v<version>`（0.1.0 例外，当时还没有版本化命名）。
- 专用 home：`%USERPROFILE%\dsh-automation-suite-home`。
- 资产命名：`dsh-automation-suite-<version>.zip`、`<scope>-<name>-<pluginVersion>.tgz`；
  桌面版额外发布 `dsh-automation-suite-setup-<version>.exe`、同名 `.sha256` 与 `desktop-manifest.json`。
- 版本记录三处同步：本文件表格、`CHANGELOG.md`、GitHub Release 标题/tag。

---

## 4. 发布检查清单（下次照做）

### 4.1 准备

1. `git status` 必须干净；`git fetch --tags`。
2. 确认最新版本：
   ```powershell
   gh release list --limit 5
   git tag --sort=-v:refname | Select-Object -First 5
   Select-String -Path CHANGELOG.md -Pattern '^## \['
   ```
3. 选定新版本号（不要复用）。

### 4.2 先提交内容（关键）

4. 更新 `CHANGELOG.md`：把 `[Unreleased]` 改成 `[X.Y.Z] - 日期`，补条目。
5. 新建 `docs/releases/v<version>.md` 作为发布说明（**这是要被 tag 到的内容**）。
6. 提交这两处改动（以及该版本的所有代码改动），确保 `git status` 干净。
   > 顺序必须是“先提交，再打 tag，再发布”。v0.1.1–v0.1.4 的 tag 偏移就是反例。

### 4.3 构建与自测

7. 生成发布目录：
   ```powershell
   node scripts/build-distribution.mjs --version X.Y.Z
   ```
   不带 `--version` 时脚本会使用**最新 tag**，只适合重建旧版本；新版本必须显式传。
8. 检查 `dist/release/X.Y.Z/manifest.json` 的资产/大小/sha256。
9. 本地自测：
   ```powershell
   pwsh -NoProfile -File dist/release/X.Y.Z/install.ps1 -DshHome C:\temp\dsh-test
   # 启动后（或 --no-open）：
   dsh --profile dsh-automation-suite-vX.Y.Z --dump-config
   ```
   确认行数、插件行、preset、专用 home 的 workspace 列表。
10. 打 zip：
    ```powershell
    Compress-Archive -Path dist/release/X.Y.Z/* -DestinationPath dist/dsh-automation-suite-X.Y.Z.zip -Force
    ```

### 4.4 打 tag 与发布

11. 在**内容提交**上打 tag 并推送：
    ```powershell
    git tag -a vX.Y.Z -m "dsh-automation-suite X.Y.Z"
    git push origin vX.Y.Z
    ```
12. 创建 Release（`--verify-tag` 确保 tag 已存在）：
    ```powershell
    gh release create vX.Y.Z --verify-tag `
      --title "dsh-automation-suite X.Y.Z" `
      --notes-file docs/releases/vX.Y.Z.md
    ```
13. 上传资产：
    ```powershell
    gh release upload vX.Y.Z dist/release/X.Y.Z/assets/*.tgz `
      dist/dsh-automation-suite-X.Y.Z.zip dist/release/X.Y.Z/manifest.json
    ```
14. 校验 tag 与内容一致：
    ```powershell
    git rev-parse vX.Y.Z          # 应等于内容提交
    gh release view vX.Y.Z --json assets --jq '.assets[].name'
    ```
    刚上传后 CDN 可能有短暂 404，等 1–2 分钟再校验下载。

### 4.5 收尾

15. 在本文件 §1 的表格中加一行（版本、日期、profile、内容提交、tag 状态）。
16. 提交并推送台账更新。
17. 不要删除旧 Release/资产；需要撤回时发新 patch 版本。

---

## 5. 发布物与存放

| 位置 | 内容 | 是否入库 |
|---|---|---|
| GitHub Releases | zip、插件 tarball、`manifest.json`、`latest.json`（未来） | 云端，唯一事实来源 |
| `dist/` | 本地构建产物、旧版 `RELEASE_NOTES-*.md` | ❌ gitignored |
| `docs/releases/v<version>.md` | 发布说明的仓库副本 | ✅ 从下一版开始 |
| `CHANGELOG.md` | 版本摘要 | ✅ |
| 本文件 | 版本表格、流程、已知问题 | ✅ |

---

## 6. 常见错误

1. **先发布后提交** → tag 指向旧内容（v0.1.1–v0.1.4 的现状）。
2. **忘记 `--version`** → 脚本默认用最新 tag，等于重建旧版；新版本必须显式传。
3. **复用 tag/版本号** → GitHub 资产名不可重复上传，必须用新版本。
4. **忘记更新台账** → 下次不知道发到哪；本文件与 CHANGELOG 必须同一次提交更新。
5. **上传后立刻下载 404** → CDN 传播延迟，不是资产丢失；等 1–2 分钟重试。

---

## 7. npm 发布（准备中，尚未执行）

15 个插件统一发布在 npm 组织 `automation-suite` 下（`@automation-suite/*`，见 D39）。npm 是
**GitHub Releases 之后的第二条渠道**，不替代 profile 分发包。

**硬性规则：只从 release 产物发布，不要在工作树 `pnpm publish` / `npm publish`。**

- `packages/dsh-engineering-graph/engine/bin` 在仓库里是 framework-dependent 开发构建，带着 15 个
  RID 的 SQLite 原生库（解包 33 MB）。发布物必须是 `scripts/build-distribution.mjs` 用 .NET 10 SDK
  重建的 self-contained win-x64 单文件（`-p:PublishSingleFile=true`；staging 里已剔除 `fixtures/` 与 `.pdb`）。
- 其余包 `pnpm pack` 即可：`files` 已排除 `.pdb`、`controller/bin/*.inuse-*`、`engine/bin/fixtures`，
  `LICENSE` / README / `cordis.patch.yml` 都在包里。

**流程**

1. `node scripts/build-distribution.mjs --version <x.y.z>` —— 产物在 `dist/release/<x.y.z>/assets/`，
   文件名形如 `automation-suite-ui-versions-0.1.0.tgz`；
2. 逐个 dry-run 核对内容：`npm publish --dry-run <tgz>`；
3. `npm publish <tgz>`（`publishConfig.access = "public"` 已写在包里，不需要再传 `--access`）；
4. 验证：`npm view @automation-suite/<name> versions`，再在临时 profile 里
   `dsh plugin add @automation-suite/<name>@<ver>` 走一次真实安装链路。

**权限**：granular token 需要 `automation-suite` 组织的 packages read+write（外加 org read），
存在本机 `%USERPROFILE%\.npmrc`；`npm org ls automation-suite` 应显示 `{"yuanheng":"owner"}`。
2027-01 起 npm 限制"绕过 2FA 的 token 直接发布"，能开 2FA 的 granular token 更稳。

**未决**：首发版本号（15 个包目前都是 0.1.0；tool-git 沿用上游 0.1.3，它是 fork、与上游不是同一个
npm 包）；graph 的 self-contained 产物是否同时附到 GitHub Releases。
