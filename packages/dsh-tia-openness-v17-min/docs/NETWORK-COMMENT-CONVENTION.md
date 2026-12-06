# 网络段批注约定（`[dsh …]`）

> 适用：`@automation-suite/tia-openness-v17`。相关决策：**D37**（批注由 agent 自己写，工具只做约束与清理）、
> **D38**（语言 follow 对话语言）、**D39**（同段累积）。
> 配套工具：`network_comments`（`action=list | remove`）。

---

## 1. 为什么不让工具自动写

批注要回答的是"**这段为什么改成这样**"，不是"改了哪几行"。后者 diff 里就有；前者只有做过这次判断的
agent 知道。工具自动生成的批注只会复述操作（"修改了 network 3"），对 review 的人没有价值，还会把
真正需要看的东西埋掉。

所以分工是：

- **agent**：在改动完成、上下文还在手上的时候，自己往对应 network 的 Comment 里写一条；
- **工具**：只负责**列出**已有批注、**清理**本套件写的批注。**没有 add 路径。**

## 2. 格式

```
[dsh 2026-12-01 14:20 · 起停逻辑改为带延时确认，防止压力波动误启]
```

- **固定前缀 `[dsh `**（小写、带尾部空格）。清理工具按它识别，用户写的行一律不动；
- **时间**：本地时间 `YYYY-MM-DD HH:mm`；
- **分隔符 ` · `**（空格 + 中点 + 空格）；
- **`·` 后面写"为什么"**，一句话。不写"修改了 network"、不写"新增 TON"——这些 diff 能看出来。
  写业务意图、约束、待确认项。

行首缩进不影响识别（`trimStart()` 后判断），但**建议顶格写**，导出后对比起来更清楚。

### 写什么、不写什么

| 建议写 | 不要写 |
|---|---|
| 为什么要改（工艺要求、现场条件、评审意见） | 改了哪几行（diff 里有） |
| 这次改动依赖的前提（"依赖 DB_Fault 已有 3 秒去抖"） | 指令名称与引脚（XML 里有） |
| 还没定的地方（"待确认：Stop 是否也要去抖"） | 自夸式的说明（"优化了逻辑"） |
| 回退了什么、为什么 | 时间以外的元信息（工具版本等） |

## 3. 同段多次修改：累积

**每次追加一行，不覆盖旧行**（D39）。一个 network 改三次就有三行：

```
[dsh 2026-12-01 14:20 · 起停逻辑改为带延时确认，防止压力波动误启]
[dsh 2026-12-02 09:05 · 按现场反馈把延时从 2s 调到 3s]
[dsh 2026-12-03 16:40 · 评审要求补故障复位，见 ANO-111920]
```

理由：review 的人要看到**演进**，而不是只看到最后一条。只留最新一条的话，"为什么当初这么改"就丢了。

清理工具同样按累积处理：**一次把这三行都列出、都删除**，不提供"只留最后一条"。

## 4. 语言

- **默认 follow 对话语言**：对话是中文就写中文，英文就写英文（D38）；
- **用户在会话里指定**（"批注用英文"）时按指定语言，并沿用到该会话后续批注；
- 工具里**不写死语言**，也不翻译已有批注。

## 5. 写在 XML 的哪里（实测形状）

一个 network 的说明在 `<SW.Blocks.CompileUnit>` 下，而**同一个 `ObjectList` 里有两个
`MultilingualText`**，别写错：

```xml
<SW.Blocks.CompileUnit ID="B" CompositionName="CompileUnits">
  <AttributeList>
    <NetworkSource />
    <ProgrammingLanguage>LAD</ProgrammingLanguage>
  </AttributeList>
  <ObjectList>
    <MultilingualText ID="C" CompositionName="Comment">   <!-- ★ 批注写这里 -->
      <ObjectList>
        <MultilingualTextItem ID="D" CompositionName="Items">
          <AttributeList><Culture>zh-CN</Culture><Text>…批注…</Text></AttributeList>
        </MultilingualTextItem>
        …
      </ObjectList>
    </MultilingualText>
    <MultilingualText ID="16" CompositionName="Title">     <!-- ✗ 这是网络标题 -->
      …
    </MultilingualText>
  </ObjectList>
</SW.Blocks.CompileUnit>
```

- **`Comment`** 是说明文本，批注写这里；
- **`Title`** 是用户在编辑器里看到的**网络标题**，写进去等于改标题，会覆盖用户的命名 —— 不要碰；
- **块级**也有一个 `CompositionName="Comment"`，但它直接在块自己的 `<ObjectList>` 下、**不在任何
  `CompileUnit` 里**，那是块注释，不是网络注释。

### 语言项：按文件里已有的写，不要新建

TIA 在导出时**预先把十来个语言项都建好**，`<Text />` 为空。实测一个 HF48e 工程的网络注释项是：
`fr-FR` / `de-DE` / `en-GB` / `pl-PL` / `en-US` / `en-NZ` / `zh-CN` / `es-MX` / `kok-IN`……（具体集合随工程
的语言设置变化）。

所以：**往文件里已经存在的某个 `<Culture>` 项里写**，不要新增 `<MultilingualTextItem>`。

### ⚠️ 写哪个语言项：**未实测**

TIA 到底显示/Comment 读取的是哪个 `<Culture>` 项，**本仓库还没有实测**。这条一直挂在
[`VERIFICATION-PLAN.md`](VERIFICATION-PLAN.md) 第 8 条上（"`WriteMultilingualText` 用**编辑语言**那一项；
无该项时退回第一个非空项 —— 实现选择，未实测"）。

在实测之前：

- 选一个**和工程编辑语言一致**的项（先用 `project_languages` 读编辑语言）；工程里常见的是 `zh-CN` 或
  `en-GB`，但**不要写死**；
- 如果拿不准，把同一条批注**同时写进编辑语言项与 `en-GB`**是允许的临时做法，但要在批注里说明；
- 实测完成后回来更新本节，并把结论补进 `docs/decisions.md`。

`network_comments` 工具**不依赖这个结论**：它按文件里实际存在的 `Culture` 项工作，不认识具体语言名。

## 6. 清理

```jsonc
// 看：列出所有批注（不写盘）
network_comments({ "action": "list", "file": "source/PLC_1/blocks/Motors/FB_Motor.xml" })

// 看整棵导出树
network_comments({ "action": "list", "source_dir": "source/PLC_1/blocks", "all_blocks": true })

// 清：默认 dry_run，先看要删什么
network_comments({ "action": "remove", "file": "…/FB_Motor.xml" })
network_comments({ "action": "remove", "file": "…/FB_Motor.xml", "dry_run": false })

// 只清某一个 network
network_comments({ "action": "remove", "file": "…/FB_Motor.xml", "network": 3, "dry_run": false })
```

规则：

- **只删以 `[dsh ` 开头的行**。用户写的行（包括 `[dshx]`、`[DSH …]`、正文里提到 `[dsh` 的行）一律保留；
- 删空后 `<Text>` 变成 `<Text />`（TIA 自己写的空元素形态），**元素本身保留**，XML 结构不变；
- 文件里没有批注时**原样返回**，不做任何重排；
- `dry_run` **默认 true**；
- 只操作**已导出的 XML 文件**，不改 TIA 里的工程。清完要**重新导入**才真正生效。

## 7. 知识图谱不会读这些批注（实测更正）

早期版本这一节写着"`@automation-suite/engineering-graph` 把网络注释当业务意图读，`[dsh ` 会污染该信号"。
**这句是错的**，2026-12-06 逐行复核后已更正。

图谱取的是网络的 `CompositionName="Title"`，**从不读网络的 `CompositionName="Comment"`**：

- `engine/Parsing/ProgramBlockLogicYamlWriter.cs:119`、`:183` 与
  `engine/Parsing/ProgramSemanticReference.cs:244` 都调用
  `GetPreferredMultilingualText(owner, "Title")`；
- 网络节点的 `title` 属性即该值（`engine/Graph/SemanticPlcGraph.cs:300`）；
- 全 `engine/**/*.cs` 里对 `"Comment"` 的引用只有两处，都与网络无关：
  `engine/Parsing/TagTable.cs:172` 只用于 `SW.Tags.PlcTag`（**PLC 标签**的注释），
  `engine/Parsing/SclRegionSegmenter.cs:122` 是 SCL 源码里 `/* */` 的元素名。

完整论证与回归提示见
[`../../dsh-engineering-graph/docs/decisions.md`](../../dsh-engineering-graph/docs/decisions.md) **LAD-09**。

**结论**：批注可以放心写工艺意图，不会污染图谱信号。原先"不要把工艺意图只写进批注"的限制**取消**——
不过"写为什么而不是改动复述"这条格式约定仍然有效（见 §2）。

## 8. 完整示例

改完 FB 的一个 network 后：

1. `export_blocks` 导出该块（或用已有导出树）；
2. 编辑 XML，在**该 network 的 `<Comment>`** 的编辑语言项里追加一行：

   ```xml
   <Text>[dsh 2026-12-01 14:20 · 起停逻辑改为带延时确认，防止压力波动误启]</Text>
   ```

3. `import_blocks` 导入（预检照常跑）；
4. 用户 review 后在 TIA 里逐条删除，或直接用 `network_comments({action:"remove"})` 批量清掉。
