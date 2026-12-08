<#
.SYNOPSIS
  在独立 DSH_HOME 里启动 dsh-automation-suite 发行版，看不懂的路径它自己解析。

.DESCRIPTION
  把"部署 + 安装插件 + 起服务 + 带 token 开浏览器"这套动作收成一条命令，
  并且把工具链路径（dsh / pnpm）从 DSH 安装目录里解析出来 —— 这台机器上
  pnpm 与 dsh 都不在 PATH 上，手敲既长又容易记错。

  环境是**自包含**的：用自己的 $HOME 作为 DSH_HOME，不碰你日常的 ~/.dsh。
  删掉那个目录就等于完全回退。

  要部署哪些插件不写死在这里：脚本读蓝图 profile\<名字>\package.json 的
  dsh.profile.bundles，凡是能在 packages\ 下按包名找到的条目都算本地插件。
  所以新增插件只需在 packages\ 建目录并把包名写进蓝图的 bundles，本脚本无需改动。

.PARAMETER DshHome
  独立 DSH_HOME 的路径。默认 %USERPROFILE%\Documents\dsh-automation-suite-test（**仅供开发/测试**）。
  它必须与桌面发布版的 home 分开：安装器把发布版 home 写在
  %LOCALAPPDATA%\dsh-automation-suite\install.json 里（当前是 %USERPROFILE%\dsh-automation-suite-home），
  本脚本会拒绝把 -DshHome 指到那个 home+profile，避免重写发布版的 profile。
  旧的 %USERPROFILE%\dsh-suite-env 已于 2026-11-04 删除。

.PARAMETER Profile
  profile 名，同时决定用哪个蓝图（profile\<名字>\）。默认 dsh-automation-suite。

.PARAMETER Port
  监听端口。默认 3095（当前维护的环境）；传 0 让系统挑一个空闲端口。

.PARAMETER Mode
  link（默认）：用 link: 把仓库里的插件包链进 profile —— 验的是**当前工作树**，
                 改完 src 重新构建即可生效，不用打包。
  pack          ：pnpm pack 出 tarball 再装 —— 验的是**真实交付物**。

.PARAMETER SkipBuild
  跳过 pnpm -r build。link 模式下构建产物 lib/ 是插件入口，一般不要跳。

.PARAMETER Reset
  先把现有的 profile 目录改名归档（不删除），再按蓝图重建（会先请你确认）。归档目录形如
  `<profile>.reset-<时间戳>`，确认不再需要后由你手动清理。

.PARAMETER Restart
  若目标端口上已经跑着一个 DeepSeek Harness 实例，先停掉它再启动 —— 开发循环用这个：
  改完代码直接 `-Restart`。占用者不是 DeepSeek Harness 时**不会**动它，只会报错退出。

.PARAMETER NoOpen
  不自动打开浏览器（默认会打开，并把带 token 的 URL 交给浏览器）。

.EXAMPLE
  pwsh -NoProfile -File scripts\start-env.ps1
.EXAMPLE
  pwsh -NoProfile -File scripts\start-env.ps1 -DshHome C:\temp\suite-env -Port 0
#>
[CmdletBinding()]
param(
  [string]$DshHome = "$env:USERPROFILE\Documents\dsh-automation-suite-test",
  [string]$Profile = 'dsh-automation-suite',
  [int]$Port = 3095,
  [ValidateSet('link', 'pack')][string]$Mode = 'link',
  [switch]$SkipBuild,
  [switch]$Reset,
  [switch]$Restart,
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'

function Say([string]$t) { Write-Host $t }
function Step([string]$t) { Write-Host "==> $t" -ForegroundColor Cyan }
function Fail([string]$t, [string]$hint = '') {
  Write-Host "ERROR: $t" -ForegroundColor Red
  if ($hint) { Write-Host "       $hint" -ForegroundColor Yellow }
  exit 1
}

$repo = Split-Path -Parent $PSScriptRoot
$blueprint = Join-Path $repo "profile\$Profile"
$profileDir = Join-Path $DshHome "profiles\$Profile"
$manifest = Join-Path $profileDir 'package.json'

<#
  测试环境和桌面发布版**不能共用 home**。

  安装器把发布版 profile 写进它 install.json 记录的 dshHome；本脚本会重写同一个
  profile（link: 依赖、bundles、cordis.patch.yml）。2026-11-25 的真机验收就是因为
  两者都指向 %USERPROFILE%\dsh-automation-suite-home，把桌面 0.2.6 的发布包换成了
  仓库 link 安装（图谱引擎随之变成 framework-dependent 的 net10 开发版），用户侧
  知识图谱刷新报 engine_exited。

  这里按「home + profile 名」精确拦截，不是拦整个 home：同一个发布版 home 里换一个
  profile 名仍然允许。
#>
$resolvedHome = [System.IO.Path]::GetFullPath($DshHome).TrimEnd('\')
$releaseStates = @()
foreach ($installRoot in @(
    (Join-Path $env:LOCALAPPDATA 'dsh-automation-suite'),
    (Join-Path $env:LOCALAPPDATA 'dsh-automation-suite-release')
  )) {
  $stateFile = Join-Path $installRoot 'install.json'
  if (-not (Test-Path -LiteralPath $stateFile)) { continue }
  try {
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    if ($state.dshHome) {
      $releaseStates += [pscustomobject]@{
        Home    = [System.IO.Path]::GetFullPath([string]$state.dshHome).TrimEnd('\')
        Profile = [string]$state.profile
      }
    }
  } catch { }
}
foreach ($release in $releaseStates) {
  if (($release.Home -eq $resolvedHome) -and ($release.Profile -eq $Profile)) {
    Fail "DSH_HOME 是桌面发布版的 home：$resolvedHome（profile '$Profile'）" `
      '测试环境必须用独立 home（默认 %USERPROFILE%\Documents\dsh-automation-suite-test）；不要覆盖发布版 profile。'
  }
}

if (-not (Test-Path $blueprint)) { Fail "找不到蓝图目录: $blueprint" 'profile\<名字> 必须存在；-Profile 决定用哪个蓝图。' }

<#
  蓝图 dsh.profile.bundles 里指向本仓 packages\ 的那些条目，就是要部署的本地插件。

  按 package.json 的 name 匹配，而不是按目录名 —— 带 scope（@scope/name）与不带 scope
  的包于是走同一条逻辑，新增插件只要在 packages\ 下建目录、并把包名写进蓝图的 bundles
  就会被这里自动带上，不需要改本脚本。顺序沿用 bundles 的顺序。
#>
function Get-LocalPlugins([string]$BlueprintDir) {
  $byName = @{}
  foreach ($dir in Get-ChildItem (Join-Path $repo 'packages') -Directory) {
    $candidate = Join-Path $dir.FullName 'package.json'
    if (-not (Test-Path $candidate)) { continue }
    $byName[(Get-Content $candidate -Raw | ConvertFrom-Json).name] = $dir.FullName
  }

  $blueprintPkg = Get-Content (Join-Path $BlueprintDir 'package.json') -Raw | ConvertFrom-Json
  $local = @()
  foreach ($bundle in @($blueprintPkg.dsh.profile.bundles)) {
    if ($byName.ContainsKey($bundle)) { $local += [pscustomobject]@{ Name = $bundle; Dir = $byName[$bundle] } }
  }
  return $local
}

$plugins = @(Get-LocalPlugins $blueprint)
if ($plugins.Count -eq 0) {
  Fail "蓝图 $Profile 的 dsh.profile.bundles 里没有任何一条指向 packages\ 下的插件" '本脚本只部署本仓的插件；官方 bundle 由 dsh 自己解析。'
}

# ----------------------------------------------------------------- 解析工具链
# dsh 与 pnpm 都不在 PATH 上：两者都从 DSH 安装目录解析。
$appRoot = $env:DSH_APP_ROOT
if (-not $appRoot) { $appRoot = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness' }
$dsh = Join-Path $appRoot 'resources\runtime\cli\bin\dsh.cmd'

# DSH 升级会挪动自带的 pnpm（实测：旧布局 runtime\pnpm\，新布局
# runtime\primary-runtime\dependencies\pnpm\），所以按候选列表探测，不要写死一个。
$pnpmCandidates = @(
  (Join-Path $appRoot 'resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'),
  (Join-Path $appRoot 'resources\runtime\pnpm\bin\pnpm.mjs')
)
$pnpmMjs = $pnpmCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

# node 优先用 DSH 自带的那份，PATH 上的只是兜底。
#
# 新版布局里 runtime\bin\ 下**没有** node.exe：node.cmd 是个转发脚本，真正的可执行文件
# 由桌面应用经 $env:DSH_DESKTOP_NODE_EXECUTABLE 交给子进程，普通 shell 里通常没有这个变量。
# 所以按 环境变量 → 旧布局的 node.exe → PATH 的顺序探测（实测 0.2.1-rc.2：前两者都不成立，
# 走的是 PATH 上的 node）。
$nodeCandidates = @(
  $env:DSH_DESKTOP_NODE_EXECUTABLE,
  (Join-Path $appRoot 'resources\runtime\bin\node.exe')
)
$nodeExe = $nodeCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $nodeExe) { $nodeExe = (Get-Command node -ErrorAction SilentlyContinue)?.Source }

if (-not (Test-Path $dsh)) { Fail "找不到 dsh CLI: $dsh" '设置 $env:DSH_APP_ROOT 指向 DSH 安装目录。' }
if (-not $nodeExe) { Fail '既没有 DSH 自带的 node，PATH 上也没有 node' '需要 node 来运行 DSH 自带的 pnpm；设置 $env:DSH_APP_ROOT 指向 DSH 安装目录，或装一个 Node.js。' }
if (-not $pnpmMjs) { Fail "找不到 DSH 自带的 pnpm（试过：$($pnpmCandidates -join '；')）" '设置 $env:DSH_APP_ROOT 指向 DSH 安装目录。' }

function Invoke-Pnpm([string[]]$Arguments, [string]$WorkDir) {
  Push-Location $WorkDir
  try { & $nodeExe $pnpmMjs @Arguments } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { Fail "pnpm $($Arguments -join ' ') 失败（退出码 $LASTEXITCODE，工作目录 $WorkDir）" }
}

Say "仓库      : $repo"
Say "DSH 安装  : $appRoot"
Say "DSH_HOME  : $DshHome"
Say "profile   : $Profile   (mode=$Mode, port=$Port)"
Say "本地插件  : $($plugins.Name -join ', ')"
Say ''

# ----------------------------------------------------------------- 构建
if (-not $SkipBuild) {
  Step '构建工作区（pnpm -r build）'
  Invoke-Pnpm @('-r', 'build') $repo
}

# ----------------------------------------------------------------- 部署蓝图
if ($Reset -and (Test-Path $profileDir)) {
  # 只归档、不删除：profile 里可能有应用回写的设置，也可能是带 junction 的 link 安装；
  # 改名是同卷移动，不会跟进链接目标。这样脚本正文也不含递归删除，dsh-delete-guard
  # 不会在正常启动时把整个脚本拦下。
  $archiveDir = "$profileDir.reset-$(Get-Date -Format yyyyMMdd-HHmmss)"
  Say "将要归档（不删除）: $profileDir"
  Say "              -> $archiveDir"
  $answer = Read-Host '确认归档并重建？输入 y 继续'
  if ($answer -ne 'y') { Fail '已取消' }
  Move-Item -LiteralPath $profileDir -Destination $archiveDir
  Say "旧 profile 已归档: $archiveDir（确认不再需要后，可手动删除这个目录）"
}

if (-not (Test-Path $manifest)) {
  Step "按蓝图物化 profile: $profileDir"
  New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
  foreach ($file in @('package.json', 'cordis.patch.yml', 'pnpm-workspace.yaml')) {
    Copy-Item (Join-Path $blueprint $file) -Destination $profileDir -Force
  }
}

<#
  profile 已存在时，cordis.patch.yml **也要同步**。

  以前这里只在首次物化时拷贝一次，之后蓝图里新增的 `- id:` 行、改过的 persona
  永远进不了真正运行的环境。它不是理论问题：`leader-tia-web` 这一行和整段
  HMI/auditor 政策文本都是写完、测过、在测试环境里**看不见**，直到有人手工拼进去。

  但也不能整文件覆盖：物化目录里那份是**应用回写的活状态**（provider/model 设置、
  requestTimeoutMs、UI 设置都以 `- id:` 块的形式写在里面）。所以走
  `scripts/sync-profile-patch.mjs`：逐块比对，蓝图政策优先、应用自己的行保留、
  行尾沿用活文件、内容没变就不重写。
#>
if (Test-Path $manifest) {
  $syncer = Join-Path $repo 'scripts\sync-profile-patch.mjs'
  $targetPatch = Join-Path $profileDir 'cordis.patch.yml'
  if ((Test-Path $syncer) -and (Test-Path $targetPatch)) {
    $nodeForSync = $nodeExe
    if (-not $nodeForSync) { $nodeForSync = (Get-Command node -ErrorAction SilentlyContinue)?.Source }
    if ($nodeForSync) {
      Step '同步 profile 政策层（cordis.patch.yml）'
      & $nodeForSync $syncer --blueprint (Join-Path $blueprint 'cordis.patch.yml') --target $targetPatch
      if ($LASTEXITCODE -ne 0) {
        Fail "同步 cordis.patch.yml 失败（退出码 $LASTEXITCODE）" '手工修好之后重跑；应用回写的设置不会被这一步覆盖。'
      }
    }
  }
}

# ------------------------------------------------------------- 依赖：link / pack
$env:DSH_HOME = $DshHome
$pkg = Get-Content $manifest -Raw | ConvertFrom-Json
$dirty = $false

foreach ($plugin in $plugins) {
  $name = $plugin.Name

  if ($Mode -eq 'link') {
    # link: 指向工作树 —— 每次启动前都跑过 pnpm -r build，所以验的是当前代码。
    $spec = "link:$($plugin.Dir -replace '\\', '/')"
  } else {
    Step "打包插件（pnpm pack）: $name"
    Invoke-Pnpm @('pack') $plugin.Dir
    $tgz = Get-ChildItem (Join-Path $plugin.Dir '*.tgz') | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $tgz) { Fail "pnpm pack 没有产出 tarball: $($plugin.Dir)" }
    Say "    $($tgz.Name)"
    $spec = "file:$($tgz.FullName -replace '\\', '/')"
  }

  # 带 scope 的包名天然是多一层目录，Join-Path 对两种形式都成立。
  $installed = Test-Path (Join-Path $profileDir "node_modules\$name\package.json")
  $current = $pkg.dependencies.$name

  if ($current -ne $spec -or -not $installed) {
    Step "设置依赖: $name"
    Say "    -> $spec"
    $pkg.dependencies | Add-Member -NotePropertyName $name -NotePropertyValue $spec -Force
    $dirty = $true
  } else {
    Say "已就绪，依赖未变: $name"
  }
}

# bundles 同样来自蓝图：物化目录里那份只在**首次创建**时拷过去，之后新增插件只更新
# $pkg.dependencies —— 依赖装上了、loader 却看不到这个 bundle，症状是插件静默不加载
# （实测 2026-11-02 加 @automation-suite/ui-versions：依赖与 link 都对，boot HTML 里没有它的 client.js）。
# 这里按蓝图顺序补齐缺失项；只在物化目录里存在、蓝图里没有的条目保留在末尾，不擅自删。
$blueprintBundles = @((Get-Content (Join-Path $blueprint 'package.json') -Raw | ConvertFrom-Json).dsh.profile.bundles)
$currentBundles = @($pkg.dsh.profile.bundles)
$mergedBundles = @($blueprintBundles)
$mergedBundles += @($currentBundles | Where-Object { $blueprintBundles -notcontains $_ })
$addedBundles = @($mergedBundles | Where-Object { $currentBundles -notcontains $_ })

if ($addedBundles.Count -gt 0) {
  Step "同步 bundles: $($addedBundles -join ', ')"
  $pkg.dsh.profile.bundles = @($mergedBundles)
  $dirty = $true
} elseif (($mergedBundles -join '|') -ne ($currentBundles -join '|')) {
  Step '同步 bundles 顺序（按蓝图）'
  $pkg.dsh.profile.bundles = @($mergedBundles)
  $dirty = $true
} else {
  Say "bundles 已就绪: $($currentBundles.Count) 条"
}

if ($dirty) {
  $pkg | ConvertTo-Json -Depth 10 | Set-Content $manifest
  Step '安装 profile 依赖（dsh plugin install）'
  & $dsh plugin --profile $Profile install
  if ($LASTEXITCODE -ne 0) { Fail "dsh plugin install 失败（退出码 $LASTEXITCODE）" }
}

# ----------------------------------------------------------------- 端口检查
if ($Port -ne 0) {
  $busy = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  if ($busy) {
    $holder = $busy[0].OwningProcess
    $who = Get-Process -Id $holder -ErrorAction SilentlyContinue
    # 只停自己人：占用者必须是 DeepSeek Harness，否则 -Restart 也不动它。
    if ($Restart -and $who -and $who.ProcessName -eq 'DeepSeek Harness') {
      Step "端口 $Port 上已有实例（pid $holder），按 -Restart 先停掉它"
      Stop-Process -Id $holder -Force
      $deadline = (Get-Date).AddSeconds(30)
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        if (-not (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)) { break }
      }
      if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
        Fail "停掉 pid $holder 之后端口 $Port 仍被占用"
      }
      Say '    已停止，端口已释放'
    } else {
      $hint = if ($Restart) { '占用者不是 DeepSeek Harness，-Restart 不会动它。' } else { '换一个 -Port，或加 -Restart 停掉旧实例。' }
      Fail "端口 $Port 已被占用（pid $holder $($who.ProcessName)）" $hint
    }
  }
}

# ----------------------------------------------------------------- .NET 10（开发版引擎）
# 仓库里的图谱引擎是 framework-dependent 的 net10 构建：apphost 默认只查
# C:\Program Files\dotnet（本机只有 8.0.34），而仓库构建/测试用的 .NET 10 在
# %USERPROFILE%\.dotnet10。把 DOTNET_ROOT 传给 dsh，引擎子进程才会找到 10.0.x；
# 发布版不需要这段（它的引擎是 self-contained）。
$dotnet10 = Join-Path $env:USERPROFILE '.dotnet10'
if (-not $env:DOTNET_ROOT -and (Test-Path -LiteralPath (Join-Path $dotnet10 'shared\Microsoft.NETCore.App'))) {
  $env:DOTNET_ROOT = $dotnet10
  Say "DOTNET_ROOT: $dotnet10（开发版图谱引擎用 .NET 10）"
}

# ----------------------------------------------------------------- 启动
Say ''
Step '启动（浏览器会自动打开；Ctrl+C 停止）'
Say '   首次进入：设置 → Models 填 API key；或用首次运行弹窗 "Save and continue"。'
Say '   验收 TIA 工具前，建议先在设置里把 requestTimeoutMs 调大（见 profile 的 cordis.patch.yml 注释）。'
Say '   git_* 工具由 @automation-suite/dsh-tool-git 提供；破坏性 git 命令默认被拒（destructivePolicy: deny）。'
Say ''

$env:DSH_HOME = $DshHome
$dshArgs = @('--profile', $Profile, '--port', "$Port")
if ($NoOpen) { $dshArgs += '--no-open' }
& $dsh @dshArgs
exit $LASTEXITCODE
