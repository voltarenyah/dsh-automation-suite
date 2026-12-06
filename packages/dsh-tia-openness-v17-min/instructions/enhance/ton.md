---
instruction: TON
tiaVersion: V17
partVersion: "1.0 | 1.4"
verified: export-only
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

接通延时定时器。**语料里有两种版本，结构不同**，必须按目标工程的实际版本选。

### Version 1.0（语料 41 处）

取自 `020_Data_HMI.xml`。`TemplateValue` 只有 `time_type` 一项：

```xml
<Part Name="TON" Version="1.0" UId="30">
  <Instance Scope="GlobalVariable" UId="31">
    <Component Name="T_Raz_cmd_Manu" />
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

### Version 1.4（语料 2 处）

取自 `005_Switch_Cav_A.xml`。`TemplateValue` 有**六项**：

```xml
<Part Name="TON" Version="1.4" UId="31">
  <Instance Scope="GlobalVariable" UId="32">
    <Component Name="T_OverPressure_Shaping_Cav_A" />
  </Instance>
  <TemplateValue Name="f_user_card" Type="Cardinality">1</TemplateValue>
  <TemplateValue Name="f_image_card" Type="Cardinality">0</TemplateValue>
  <TemplateValue Name="f_imageclassic_card" Type="Cardinality">0</TemplateValue>
  <TemplateValue Name="f_imageplus_card" Type="Cardinality">0</TemplateValue>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
  <TemplateValue Name="codedbool_type" Type="Type">DInt</TemplateValue>
</Part>
```

### 引脚接线（两个版本相同）

```xml
<Wire UId="43">
  <NameCon UId="30" Name="out" />
  <NameCon UId="31" Name="IN" />
</Wire>
<Wire UId="44">
  <IdentCon UId="25" />
  <NameCon UId="31" Name="PT" />
</Wire>
<Wire UId="45">
  <NameCon UId="31" Name="Q" />
  <NameCon UId="33" Name="in" />
</Wire>
<Wire UId="46">
  <NameCon UId="31" Name="ET" />
  <OpenCon UId="34" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 启动条件（**大写**）|
| `PT` | 输入 | 是 | 延时长度，`Time` 类型；常量写 `T#2S` 风格 |
| `Q` | 输出 | 是 | 到时为真 |
| `ET` | 输出 | 否 | 当前已计时间；不读就接 `<OpenCon>`（悬空）|

| 模板值 | 必填 | 说明 |
|---|---|---|
| `time_type` | 是 | `Time`（也可 `LTime`，本语料只见 `Time`）|
| `codedbool_type` | 1.4 需要 | `DInt` |
| `f_user_card` / `f_image_card` / `f_imageclassic_card` / `f_imageplus_card` | 1.4 需要 | 图卡计数，语料里是 `1` 与三个 `0` |

## 常见错误形态

- **版本与模板值不配套**（本条目最重要的一条）：
  `Version="1.0"` 却给六项 `TemplateValue`，或 `Version="1.4"` 只给 `time_type`，都会失败。
  **1.0 = 1 项，1.4 = 6 项**，这是能否导入的分水岭。
- **缺 `<Instance>`**：计时器必须有实例（全局 DB 成员或局部变量）。语料 43 处全部带 `Instance`。
- **引脚写成小写 `in` / `pt`**：计时器引脚是 `IN` / `PT` / `Q` / `ET`，**大写**。
  这与 `Sr` 的 `s` / `r1` / `q` 小写形成对照，别混。
- **`ET` 不接**：可以不读，但要接 `<OpenCon>` 显式悬空，不能干脆不写这根线。

## 备注

- `partVersion`：语料中**并存 `1.0`（41 处）与 `1.4`（2 处）**。同一份工程里都有两个版本，
  所以没有"V17 的正确版本"这回事——**拷贝时要连同 TemplateValue 一起拷，不要只改 Version 号**。
- 若不确定目标工程用哪个版本，最稳的做法是从目标工程自己导出的块里抄一条现成的。
- 粘贴时 UId 必须重新编号。
