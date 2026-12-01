# Openness HMI 探针（一次性调研工具，不是插件）

> 这份代码是 `docs/research/openness-hmi-v17.md` 的**证据来源**，不是产品组件。
> 它不进 `pnpm -r build/test`、不随包发布、不注册到 DSH。
> 需要复核报告里的数字时，按下面的步骤重跑。

## 它是什么

一个 net48 / x64 的控制台程序，**只引用 TIA Portal V17 Openness**（不引用本仓的控制器代码），
用模式开关分别验证"HMI 能做/不能做"的每一种说法：

模式用环境变量 `HMI_PROBE_MODE` 选（**推荐**，探针启动时会回显它）；`HMI_PROBE_*` 那组旧开关保留着，
但实测偶发不生效，别依赖。

| 模式 | `HMI_PROBE_MODE=` | 做什么 | 是否写工程 |
|---|---|---|---|
| 读路径 | 不设 | 递归枚举画面/弹窗/滑入/模板/变量表/文本列表/图形列表/周期/脚本；导出样板；读 `GetAttributeInfos` | 否（只导出到**工程外**的目录） |
| 属性面 | `attr` | 每个对象类型的属性清单；对真实画面逐属性试 `SetAttribute` | 否 |
| 写路径 | `write` | 建用户文件夹、导入画面、导入文本列表、编译、删除 | **是**（只对工程副本，且**从不 Save**） |
| 模板 → 生成 → 回读 | `roundtrip` | 导出屏 → 改画面名 + 改 12 处标题 → 导入 → 再导出校验 | 同上 |
| 变量表克隆 | `tag` | 以整表导出物为模板，克隆 3 个变量成新表并导入 | 同上 |
| 全量导出计时 | `bulk` | 导出全部 HMI 对象并记墙钟 | 否 |
| 设备选型 | `device` | 打印真实设备的 `TypeIdentifier`；按 `OrderNumber:<MLFB>/<catalog 版本>` 建设备再删 | **是**（工程副本） |
| 面板实例（faceplate） | `faceplate` | 统计全工程 faceplate 实例；导出最富的那张屏当模板；把**一个接口属性**的绑定变量换掉 → 导入 → 再导出校验；另跑"只改名"的对照组 | 同上 |
| 面板实例·未知类型 | `faceplate-badtype` | 把 `<FaceplateTypeName>` 全改成不存在的类型，看导入是否被拒 | 同上（读 `faceplate` 模式留下的 `fp-source.xml`） |
| 面板实例·屏号冲突 | `faceplate-nonum` | 只改画面名、**保留原屏号**，验证"朴素复制必撞 `screen number ... is not unique`" | 同上 |
| 项目库遍历 | `library` | 走 `ProjectLibrary.TypeFolder` / `MasterCopyFolder`，看面板类型资产是否在同一套 API 里可达 | 否 |
| **控件属性编辑** | `edit` | 改 TextField 的 Left/Top、Button 的 Width/Height、Rectangle 的 BackColor → 导入 → 再导出，逐属性比对 + 结构漂移统计 | 同上 |
| **逐属性扫描** | `sweep` | 对 Button/TextField/IOField/Rectangle 各取一个实例，改掉**自身 `AttributeList`** 里所有数值/颜色属性 → 一次导入 → 逐属性打分（§3.10-A 的 55 个样本） | 同上 |
| **同类全量改** | `many` | 全部 Button 的 Height、全部 TextField 的 Width、全部 Rectangle 的 Left 各改一次 → 统计每个对象的结果（§3.10-F 的 124 个样本） | 同上 |
| **结构编辑** | `struct` | 克隆一个 Button ×2（新 ID/新名字）+ 删除一个 Rectangle → 导入 → 数对象 + 编译 | 同上 |
| **换变量绑定** | `rebind` | 找引用最多的一张屏，把一个 HMI 变量绑定换成另一个 → 导入 → 确认旧名 0 处、新名 1 处 | 同上 |
| **单属性反复验证** | `focus` | Button 的 Height 分别试 30/64/45（单独改）+ Width/Height 同改；TextField 的 HorizontalAlignment 改 Left | 同上 |
| **派生属性配对** | `derived1` / `derived2` / `derived3` | `derived1` 只改端点（被拒，报错里给出推荐值）；`derived2` 把推荐值一起写上（通过）；`derived3` 改组内子控件 | 同上 |
| **默认值省略对照** | `default` | 同一个改动画，分别用 `ExportOptions.None` 与 `WithDefaults` 导出，判断"回读缺元素"是没生效还是默认值被省略 | 同上 |
| **L2 真机往返** | `l2-roundtrip` | 导出一张带面板实例的屏（`none`）→ 改名 + 分配新屏号 → 导入 → 再导出，两份 XML 留在磁盘上交给 `compareReadBack` 判定；同时报"TIA 是否保留了我们写的屏号"与面板实例守恒 | 同上 |

> 每个**会写工程**的模式都必须**单独进程**跑，且**不能复用同一个输出目录**（`Export` 不覆盖）。

> ⚠️ `library` 模式的**结论尚未采信**：本机 `probe.exe` 重建后需要重新进 Openness 白名单，
> 那一次跑在"未登记 + 有残留 portal 进程"的状态下失败了。报告 §11.3 因此把"搬运面板定义"
> 记为**未验证**（§10 第 6 条）。要补这一条，先按下面第 2 条重新登记再跑 `library`。

## 跑法

```powershell
# 1) 构建（net48/x64）。nuget.config 用相对路径指向本仓的本地 NuGet 缓存
#    `<repo>\.scratch\nuget-feed` + `<repo>\.scratch\nuget-packages`（两者都 gitignored）。
#    在别的机器上要么重建这份缓存，要么把 nuget.config 的 "local" 换成可达的源
#    （nuget.org 即可：两个 Siemens 包与依赖都是公开的）。
#    注意：在 <repo> 之外构建时相对路径会失效 —— 要么在本目录里构建、要么改绝对路径。
cd scripts\research\openness-hmi-probe
dotnet build probe.csproj -c Release -o bin

# 2) 放到已被 Openness 白名单登记的路径 —— 否则 new TiaPortal(...) 直接
#    EngineeringSecurityException: Security error. The operation has timed out.
#    （重建后的 exe 哈希变了，每次都要重新登记）
Copy-Item bin\probe.exe "$env:TEMP\AttachProbe\probe.exe" -Force

# 3) 跑（工程路径自己换）
$env:HMI_PROBE_MODE = 'bulk'
& "$env:TEMP\AttachProbe\probe.exe" <工程.ap17> <输出目录>
Remove-Item Env:HMI_PROBE_MODE
```

## 八条硬注意事项
1. **写路径只能在副本上跑。** 虽然每个模式都以 `project.Close()` 结束、从不 `Save()`，
   但"打开"本身会让 TIA 往工程目录写临时文件；对正式工程跑之前先复制。
2. **先确认没有残留的 `Siemens.Automation.Portal.exe`。** 上一次异常退出留下的实例会让下一次
   报同一个 `EngineeringSecurityException`，而不是给出真实原因。
3. **副本里若残留 `System\~PEData.1`，要先删掉它再跑。** 这个文件是"工程仍被打开"的锁；
   从被异常杀掉的会话留下的副本里继承过来，症状是探针停在 "opened <工程名>" 之后**再无输出也不退出**。
   删之前先把绝对路径打印出来确认。
4. **一次失败的 `Import` 会废掉后续所有句柄**（`EngineeringObjectDisposedException`，
   连 `Project` 都可能一起废）。所以"导入失败后还想继续测别的"必须**换一个全新进程**——
   `faceplate-badtype` / `faceplate-nonum` 就是为此各自单独起一个 TIA 会话的。
5. **复制 `probe.exe` 前先杀掉旧进程。** 正在跑的探针会锁住 `AttachProbe\probe.exe`，
   `Copy-Item` 报 "being used by another process"，于是你以为换了新构建、其实跑的仍是旧 exe。
   **症状是"新模式静默不生效、直接走读路径"**。复制完用哈希断言一次，别凭时间戳：
   `if((Get-FileHash bin\probe.exe).Hash -ne (Get-FileHash $env:TEMP\AttachProbe\probe.exe).Hash){ throw 'stale' }`
6. **派生属性必须与主属性一起改，否则整屏导入被拒。** 已知两对：`Line.Height ← EndTop/Top`、
   `IOField.FieldLength ← FormatPattern`。报错长这样（**推荐值就是它算出来的**）：
   `The dependent property "Height" of object "Ligne_2" ... The recommended value is "126" because the main property "EndTop" has the value "380".`
7. **"回读没有那个元素"不等于"没改上"。** 等于默认值的属性会被省略写出（`HorizontalAlignment=Left`
   就是默认值：994 个 TextField 样本里显式 0 次）。要判定是否生效，得用 `ExportOptions.WithDefaults`
   对照，或按已知默认值表解释缺失——**不要直接用字符串相等判定 round-trip 成功**。
8. **只改对象自己的 `<AttributeList>`。** 一个 Button 块里 `BackColor` 可能出现 3 次（自己 + 嵌套的
   `RangeAppearanceAnimation`/`Range`）。按整块做正则替换会打到子对象上，统计出来"改了 3 个"而实际生效位置是错的。

## 为什么放在 `scripts/research/`

`docs/research/` 是调研结论，`scripts/research/` 是产出结论用的脚本；两者一起保证报告里的每个数字
都能被下一次会话重跑出来。本目录**不参与**根 `pnpm -r build` / `pnpm -r test`，也没有 `package.json`。

