# AWP 页面模板：带左侧导航的工业仪表盘

一套可直接进 TIA 的网页模板。目标是**兼顾体积与设计感**：每页约 9 KB，整站 36 KB，
远在 512 KB/文件、1 MB 缓存两条线上，同时不像"测试页"。

```
packages/dsh-tia-openness-v17-min/templates/awp-site/
  build.mjs     生成脚本（导航、页面、枚举都在这一个文件里）
  out/          生成结果，直接指向 CPU 的 HTML directory
```

渲染器本身在 `src/web/template.ts`，也由 `web_page_generate` 的 `layout` 参数使用，
所以改设计改那一处，改内容改 `build.mjs`。

## 设计：仪表盘面板，不是大屏

刻意避开"深色 + 霓虹色 + 发光"的通用大屏样式，那是监控室看板的方向；这个模板面向的是
**设备旁的 HMI 面板**，所以取的是仪器面板（faceplate）的语汇：

| 决定 | 理由 |
|---|---|
| 暖白纸面 + 近黑侧栏 | 侧栏像一块深色机架导轨，对比让整页读作"装进柜子的面板" |
| 只有黄铜一个强调色 | 不按分类上色，页面就不会变成彩虹，值也不会被误认成状态灯 |
| 数字用 Bahnschrift 窄体 + `tabular-nums` | DIN 一脉的工业字形；等宽数字让换值时不会左右跳 |
| 发丝线代替阴影 | 面板上没有投影，结构靠 1px 线与留白 |
| 每张卡片左上/右下有校准角标 | 全页唯一重复出现的装饰，仪器刻度感来自这里 |
| 侧栏底部有标尺刻度条 | 同上，且它是纯 CSS 渐变，零额外字节 |
| 章节编号 `01 02 03` | 与侧栏编号共用同一计数，像机柜图例给灯编号 |

**全部用系统字体，不用网络字体**：PLC 在厂内网络，取不到 CDN，webfont 只会静默失败。
`Bahnschrift` 不在时回落到 `Arial Narrow` → `Segoe UI`，窄体感仍在。

## 为什么是单文件、零外部资源

手册让你把 HTML 和"关联文件（*.gif / *.jpg / *.js）"一起放进 HTML 目录（§4.16.5 的
`Wind_turbine.css` 就是这么用的），但它**从没说 `GenerateBlocks` 会怎么处理非 HTML 文件**，
而且 CPU 是从**数据块**里提供页面的，不是从目录。所以外置 CSS/JS 是不是一次"无人应答的请求"，
没有证据。

因此 CSS 内联，页面不发出任何第二请求。代价是**每页重复约 6.6 KB 的外壳**，
`build.mjs` 会把这个数字打出来，好让整站按页数做预算。

同理也没有 JavaScript：所有值都是服务端 `:="DB".Tag:` 替换，浏览器里不跑任何东西，
所以没有标签页、排序、客户端筛选、图表库。

## 关键事实：CPU 会转义替换结果

空 `WString` 在真机上回来的是 `&#x27;&#x27;` —— 引号被转义了，说明**替换结果不可能变成标记**。
这断掉了常见做法（`0:"<b>正常</b>"` 用值本身带样式），也意味着**配色不能被数据驱动**。
所以调色板是固定的，只有"哪个值在哪一段"在变。

## 数值与文字用两套字号

| 类型 | 用法 | 字号 |
|---|---|---|
| `metric`（默认） | 数字，窄体 + `tabular-nums` | 32px |
| `enumRef` | 枚举映射出的**词**（`AUTOMATIC`） | 21px 窄体大写 |
| `text` | 消息、名称，自动占两列 | 14px 正文字体，换行 |

## 状态码映射成词

`AWP_Enum_Def` + `AWP_Enum_Ref` 让页面显示 `Automatic` 而不是 `3`。两条硬约束：

1. **引用必须在读取之前**。CPU 自上而下解析，放在后面的引用不生效，而且**不报错**。
   `build.mjs` 生成时已保证顺序，`test/34-web-template.test.mjs` 里有一条断言钉住。
2. **每页都要重复声明**。每张页面是独立文件，只在某一页声明，其它页会静默显示原始数字。

## 体积实测

| 页面 | 字节 | 值数 |
|---|---|---|
| `index.html` | 9015 | 5 |
| `alarms.html` | 8989 | 5 |
| `buffer.html` | 9004 | 5 |
| `members.html` | 9074 | 6 |
| 外壳（每页都有） | 6600 | — |
| 整站 | 36082 | 21 |

64 KB 的**片段**上限要装下整页含 CSS，所以外壳是不能切分的那部分。按 6.6 KB 算，
一页要装到约 900 个值才会碰到片段上限——上限是真的，但很少是瓶颈。

## 用

```powershell
# 写进仓库里的 out/（跑测试用）
node build.mjs

# 直接写进 CPU 的 HTML directory
node build.mjs --out C:\Users\Ansel\dsh-automation-suite\web-pages\pei-alarm

# 加上模拟值，用来在浏览器里看设计（保持 := 占位就看不出设计）
node build.mjs --out <临时目录> --preview
```

改了导航、页面或枚举，只改 `build.mjs` 顶部那三块，重跑即可——侧栏"你在哪"的高亮
由 `active` 自动决定，不会在有页面里漂移。

**`--preview` 的产物不要部署**：它把占位符换成了假值。

**改页面名时记得删旧文件**：`out/` 是生成目录，重命名页面后旧 HTML 会留在那里，
导航却已经指向新名字。`test/34-web-template.test.mjs` 有一条测试会比对"导航链接集合"
与"目录里的文件集合"，不一致就失败。

## 进 TIA 之后

模板只是文件。要让 CPU 提供它，还需要操作员在 TIA 里做那几步——见
[`../../docs/AWP-WORKFLOW.md`](../../docs/AWP-WORKFLOW.md)。生成后可以用
`web_server_config_check` 判读配置、用 `web_page_live_check` 登录真机确认页面真的在线。

## 换到别的工程

`build.mjs` 顶部的 `BLOCK` 常量是 `ReadProgramAlarm_DB`——那是参考工程里唯一实测可读的 DB。
换工程时改它，并把 `PAGES` 里的成员路径换成目标 DB 的成员。用 `web_tags_precheck`
先确认目标 DB 的 `DBAccessibleFromWebserver` 与成员级 `ExternalAccessible/Visible`，
否则页面会渲染成空格子，且任何地方都不报错。
