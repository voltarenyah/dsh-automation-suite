---
instruction: TON
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

接通延时定时器。**用 `Version="1.0"`**——这是标准 LAD 网络里的唯一形态，已编译验证。

```xml
<Part Name="TON" Version="1.0" UId="30">
  <Instance Scope="GlobalVariable" UId="31">
    <Component Name="T_Raz_cmd_Manu" />
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

### 关于 `Version="1.4"`：不要用它

语料里确实出现过 `Version="1.4"`（TON 2 处、TOF 1 处），但**它们全部在 `F_LAD`
故障安全网络里**，那些 `f_*_card` 模板值是**故障安全定时器特有的**。这不是"新版本"，
是另一种指令。

实测：把 1.4 的片段放进普通 LAD 块，导入直接失败——

```
Cannot find an instruction with name 'TON' and version '1.4' at the object with UID '30'.
```

交叉统计（29 个样本块、按网络语言分组）：

| 指令 | 版本 | 网络语言 | 处数 |
|---|---|---|---|
| `TON` | 1.0 | `LAD` | 41 |
| `TON` | 1.4 | `F_LAD` | 2 |
| `TOF` | 1.0 | `LAD` | 7 |
| `TOF` | 1.4 | `F_LAD` | 1 |

**只有在写故障安全程序时才会遇到 1.4，而且那时要整段从 F 块导出里抄。**

## 引脚接线

```xml
<Wire UId="43">
  <NameCon UId="30" Name="out" />
  <NameCon UId="30" Name="IN" />
</Wire>
<Wire UId="44">
  <IdentCon UId="25" />
  <NameCon UId="30" Name="PT" />
</Wire>
<Wire UId="45">
  <NameCon UId="30" Name="Q" />
  <NameCon UId="33" Name="in" />
</Wire>
<Wire UId="46">
  <NameCon UId="30" Name="ET" />
  <OpenCon UId="34" />
</Wire>
```

**引脚挂在 `Part` 的 UId 上，不是 `<Instance>` 的 UId。** 写成 `UId="31"`（实例）会报
`The part with UId '11' does not exist`。

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 启动条件（**大写**）|
| `PT` | 输入 | 是 | 延时长度，`Time` 类型；常量写 `T#2S` 风格 |
| `Q` | 输出 | 是 | 到时为真 |
| `ET` | 输出 | 否 | 当前已计时间；不读就接 `<OpenCon>`（悬空）|

| 模板值 | 必填 | 说明 |
|---|---|---|
| `time_type` | 是 | `Time`（本语料只见 `Time`）|

## 常见错误形态

- **写 `Version="1.4"`**（最常见）：普通 LAD 块里报
  `Cannot find an instruction with name 'TON' and version '1.4'`。1.4 只属于 F_LAD。
- **给 1.0 加 `f_*_card` / `codedbool_type`**：那些是故障安全定时器的模板值，1.0 不认。
- **引脚接在 `<Instance>` 的 UId 上**：报 `The part with UId '…' does not exist`。
  引脚属于 `Part`。
- **缺 `<Instance>`**：计时器必须有实例（全局 DB 成员或局部变量）。
- **引脚写成小写 `in` / `pt`**：计时器引脚是 `IN` / `PT` / `Q` / `ET`，**大写**。
  这与 `Sr`（`s` / `r1` / `operand` / `out`）的小写形成对照，别混。
- **`ET` 不接**：可以不读，但要接 `<OpenCon>` 显式悬空。

## 备注

- 编译验证：`TON Version="1.0"` + `time_type=Time` 在 `PEI_SinoARP_SWT2` 上导入并编译，
  **0 错误**（整个 PLC 编译，工程自带的 10 条报警文本警告与本次无关）。
- `Version="1.4"` 未通过验证——这是有意的结论，不是遗漏。
- 若不确定目标工程用哪个版本，从**目标工程自己导出的块**里抄一条现成的。
- 粘贴时 UId 必须重新编号。
