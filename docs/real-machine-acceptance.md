# 真机验收：由 agent 自己跑完整链路

> 适用：需要验证"改动在真实 TIA Portal + 真实工程上确实成立"，而不是单测。
> 首次实施：2026-11-29（会话 `session-6d83eae9` / `session-4ac422c4` / `session-49568770`），
> 结果见 `packages/dsh-tia-openness-v17-min/docs/decisions.md` D34 与
> `packages/dsh-engineering-graph/docs/decisions.md` LAD-12/LAD-13。

## 0. 一句话

**起测试环境 → 用 Playwright 在 Web UI 里按工作区新建会话 → 把带"预期原文"的验收指令发进去 →
等 `turn/end` → 从会话日志里读工具返回原文当证据 → 干净关闭工程再停宿主。**

关键原则：**证据取自日志里的工具原始返回，不取模型的总结。** 模型的总结可能乐观、可能截断，
而卡在提问上的会话根本没有总结。

## 1. 起环境

```powershell
$env:DSH_HOME = "$env:USERPROFILE\Documents\dsh-automation-suite-test"
$env:DOTNET_ROOT = "$env:USERPROFILE\.dotnet10"; $env:PATH = "$env:USERPROFILE\.dotnet10;$env:PATH"
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
& $dsh --profile dsh-automation-suite --port 3095 --no-open      # 后台作业跑，读它打印的 token URL
```

- **不要**写成 `dsh --profile dsh-automation-suite web`：这个 profile 自己就是 web 组合，
  `web` 会被当成多余参数（`error: too many arguments … got 1: web`）。
- `--no-open` 是必须的：否则会抢占使用者的浏览器。
- `DOTNET_ROOT` 必须在启动前设好，否则图谱引擎（net10 framework-dependent）起不来。
- 该 profile 的 `node_modules/@automation-suite/*` 是**指向当前工作树的 junction**，
  所以只要 `lib/`、`engine/bin/`、`controller/bin/` 是刚构建的，重启宿主就生效——**不需要**重新物化 profile。

改过 C# 引擎时**先停宿主再构建**，否则 `e_sqlite3.dll` 被占用，`build.ps1` 在清理步骤失败。

## 2. 发指令（`scripts/acceptance/new-session.py`）

```powershell
python scripts\acceptance\new-session.py --url "<带 token 的 URL>" --workspace HF48e --prompt temp\acceptance\round1.txt --shot temp\shot.png
```

它做的事与必须这样做的原因：

| 动作 | 原因 |
|---|---|
| `p.chromium.launch(channel="msedge")` | 本机装的是 Playwright 包但**没有** chromium 二进制；用系统 Edge 免下载 |
| 悬停工作区名 → 点 `aria-label="New session in <ws>"` | 该按钮默认不可见，不悬停只能看到但点不到；兜底是点工作区再按 `Ctrl+Alt+N` |
| `composer.fill(prompt)` | **`type()` 会在第一个换行处当回车提交**，提示词被截断（首次就是这么踩的） |
| 发送前校验 `input_value()` 尾部子串 | 只信"我填进去了"，不信"它看起来在" |
| 发完立即退出 | 不等结果；等待与取证分开做（见下） |

## 3. 等与取证（`scripts/acceptance/watch-turn.py`）

```powershell
python scripts\acceptance\watch-turn.py --workspace-cwd "C:\Users\Ansel\Documents\dsh-automation-suite\0.2.6-pre\HF48e" --timeout 1800
```

- 会话目录：`<DSH_HOME>\sessions\--<cwd 编码>--\<sessionID>\session.v4.jsonl.zstd`，编码是去掉盘符冒号后
  把 `\` 与 `:` 都换成 `-`。**按 mtime 取最新**，不要猜 id。
- **多帧 zstd**：必须 `read_across_frames=True`，否则只解出第一帧（96 KB → 245 B 的经典误判）。
- 完成信号是 `turn/end`；但**卡在 `ask_user_question` 的会话永远不会有 `turn/end`**。
  所以必须带超时，超时就打印最后十几条事件——它等于告诉你"模型在等人回答"。
- **不要把观察器管道进 `Select-Object`**：整条管道会缓冲到进程退出，你什么进度都看不到。

## 4. 怎么让验收指令产生硬证据

写提示词时把"预期原文"写死，模型没法含糊过去：

```
2. import_blocks({ import_paths: [...], dry_run: true, import_options: "override" })
   把返回**原文全部**贴出，特别确认有没有一行以 `Pre-check:` 开头、写明 `N FlgNet network(s) in M file(s) — K structural problem(s)`。
3. 若没有，把返回里出现的所有行照抄一遍。
```

- 明确"不要改业务逻辑、不要 commit、不要真导入"，全用 `dry_run` 与只读工具。
- 一次只验少数几项；一轮 15 分钟上下（TIA 打开工程 45–100 s，编译 ~25 s）。
- 分轮次的好处：第一轮往往暴露**重叠的**缺陷，修完再跑一轮针对性验证，比一轮塞十项好定位。

## 5. 收尾（顺序不能反）

1. 让会话调 `close_project({ save: false, close_portal: true, dry_run: false })`，确认
   `closed: yes, TIA Portal closed: yes`。
2. 再停宿主（`job_kill` 或窗口 Ctrl+C），然后核对：3095 无监听、`TiaOpennessV17Min.Controller`
   与 `EngineeringGraph.Engine` 均无进程、`Siemens.Automation.Portal` 退出（可能要等 30 s）。
3. 确认没有工程锁。

**反例（本次真实代价）**：工程开着就杀宿主 → TIA 留下 `System\~PEData.1` 锁 → 下一次 `open_project`
报 `EngineeringSecurityException: Security error / The operation has timed out`，在控制器里耗掉 **498 s**
才失败。恢复：确认无 Portal 进程后，删掉那一个**字面**锁文件（单文件删除，不用变量拼路径），
实测 44 s 重新打开成功。

## 6. 状态栏按钮不一定可用

UI 上的 `Open / Save / Compile / Close / Refresh` 依赖前端自己的 TIA 状态轮询：
重启宿主后它可能仍是 `disabled`（显示 `TIA state not checked`）。**关工程走 `close_project` 工具，
不要指望点按钮**。

## 7. 判定表怎么写

每项一行：`步骤 | 通过/未通过 | 引用原文关键句`。未通过要区分三类，处理方式完全不同：

| 类型 | 例子 | 处理 |
|---|---|---|
| 实现缺陷 | `xmlPrecheck` 只进了 `data`、没进渲染 | 改代码 + 补一条**render 级**断言 |
| 数据陈旧 | 阶梯文本是 ingest 时存的，旧库没有 Boxes 段 | 加版本标记 + 明确提示"重新建库"，不是改渲染 |
| 工具面归属 | `knowledge_call_sites` 不在主代理的 `inspect` 面 | 调面 + 更新工具面测试 |

**前两类在单测里都看不见**：一个断言 `data` 里有字段（不看渲染），一个断言刚 ingest 的库（不可能旧）。
这正是必须走真机的原因。
