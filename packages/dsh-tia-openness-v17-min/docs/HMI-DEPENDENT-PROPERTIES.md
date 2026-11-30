# HMI 派生属性配对表（L1 建表，内容随实测增长）

> **状态**：未穷举。**手册没有属性依赖清单**——`EngineeringAttributeInfo` 只回 `Name` 和访问模式
> （研究报吿 §3.3 实测），所以这张表**只能靠实测积累**。
> 每条必须有实测出处（哪个工程、哪次报错原文）；**不写"应该"**。
> 适用：TIA Portal **V17** 经典 HMI。方案背景见 [HMI-PLAN.md](HMI-PLAN.md) §5.2；决策 D44。

---

## 1. 已实测的规则（2 条）

### R1 · `Line` 的几何：端点 → 宽高

| 项 | 值 |
|---|---|
| 主属性 | `Line.StartTop` / `Line.StartLeft` / `Line.EndTop` / `Line.EndLeft` |
| 派生属性 | `Line.Height` / `Line.Width` |
| 规则 | `Height = abs(EndTop - StartTop)`；`Width = abs(EndLeft - StartLeft)` |
| 出处 | 研究报吿 §3.10-B（2026-11-29，`SWT2_PEI_1026_Night`） |

**TIA 原话（实测原文）**：

```text
[FAIL] import -> NonRecoverableException
       Cannot create the 'Hmi.Screen.Line' object with Simatic ML ID '62' ...
       The dependent property "Height" of object "Ligne_2" has an invalid value.
       The recommended value is "126" because the main property "EndTop" has the value "380".
```

**样例**：对象 `Ligne_2`，`EndTop = 380`、`StartTop = 254` → TIA 推荐 `Height = 126`。
`380 - 254 = 126`，与规则一致。这条是**唯一**把"推荐值"与算式对照过的实测点。

### R2 · `IOField` 的显示宽度：格式串 → 字段长度

| 项 | 值 |
|---|---|
| 主属性 | `IOField.FormatPattern` |
| 派生属性 | `IOField.FieldLength` |
| 规则 | `FieldLength` = `FormatPattern` 里 `?` 的个数 |
| 出处 | 研究报吿 §3.10-B（同上） |

**TIA 原话（实测原文，报吿只摘了后半句）**：

```text
The dependent property "FieldLength" ... The recommended value is "8"
because the main property "FormatPattern" has the value "????????".
```

**样例**：`FormatPattern = "????????"`（8 个问号）→ 推荐 `FieldLength = 8`。

**实测偏差（2026-11-30，必须一起读）**：在本机 15 个真实导出物上逐个核对 **92 个 `IOField`**，
其中 **92/92** 的 `FieldLength` 等于 `FormatPattern` 的**字符长度**，只有 **48 个**能靠"数 `?`"解释；
其余 **44 个**是数字掩码（`999.9` → `FieldLength = 5`、`99` → 2、`9999` → 4），`?` 计数为 **0**。
所以：

- 对**含 `?` 的** pattern，按上面的规则（`?` 的个数）；
- 对**不含 `?` 的**数字掩码，`FieldLength` 等于**字符长度**，`?` 规则**不适用**。

`hmi_validate` 的实现只对含 `?` 的 pattern 套用本规则，对数字掩码不判——否则会对那 44 个合法
`IOField` 误报。在你把"数字掩码也算字符长度"这条也验证过（至少一个"改短 FieldLength → TIA 报推荐值"
的实测）之前，**不要把它写成 R3**。

---

## 2. 使用与不使用的边界

- **L1 只用它做检测**：`hmi_validate` 的 `dependent_properties` 检查读到"派生属性与主属性不一致"时
  报一条 problem，`suggestion` 里给出按本表算出的推荐值。**不修改任何文件**——修正属于 L2 的算子
  （HMI-PLAN §4.2、§5.4）。
- **属性缺失 ≠ 值不一致**：等于默认值的属性会被**省略写出**（研究报吿 §3.10-C：`Left` 对齐在 994 个
  `TextField` 样本里显式出现 **0** 次）。所以"属性缺失 + 主属性存在"**不报错**，这不是默认值语义的比较器
  （那是 L2 启动前提，方案 §5.3 第 2 条）。
- **只看对象自己的 `<AttributeList>`**：Button 的 `BackColor` 在一个画面里出现 3 次（自己一次，
  `RangeAppearanceAnimation/Range` 里再一次）。按整块正则匹配会命中子对象（研究报吿 §3.10-D 实测）。
- **不推断**：语料里看不到的写法不推断成规则（D36 的"不做的"一条）。

---

## 3. 已知但**未验证**的候选（不要当作规则用）

| 候选 | 状态 | 为什么还不敢写进第 1 节 |
|---|---|---|
| Button 的 `Height = 30` 是否为默认值 | 未验证 | §3.10-C 明确说"没能像对齐那样在全量样本里证明 `30` 就是这个默认值"，只按"默认省略"记录 |
| `TabIndex` 能否被外部指定 | 未验证 | 写 2 回读 `-1`（§3.10-A），可能是只读或需要别的上下文 |
| 面板实例的几何（`Left`/`Top`/`Width`/`Height`/`Resizing`）是否有派生关系 | 未验证 | 面板实例实测形态已知（见 §4），但没有一次"改端点后 TIA 报推荐值"的实测 |
| 文本/图形列表、周期、脚本的字段间依赖 | 未验证 | 只导出过，没有做过"改一个字段 → 导入被拒"的实验 |

**怎么把它们变成规则**：在指令实验室/测试工程里改一个属性 → 导入 → 捕获
`The dependent property "X" ... The recommended value is "Y" because the main property "Z" has the value "W"`
这一类原话（这就是 §3.10-B 两条的来源），把原话与算式一起写进第 1 节。

---

## 4. 附：面板实例（faceplate）在 XML 里的实测形态

不属于"派生属性"，但 L1/L2 都要用，记在这里免得再摸一遍。**2026-11-30 实测**（`0001_Start`，
`SWT2_PEI_1026_Night`，`ExportOptions.None`）：

```xml
<Hmi.Screen.FaceplateInstance ID="118" CompositionName="ScreenItems">
  <AttributeList>
    <FaceplateTypeName>999_Bibliotheque@$@Fonctions Procede@$@Divers@$@HMI_H_M_S V 2.5.1</FaceplateTypeName>
    <Height>22</Height>
    <Left>285</Left>
    <ObjectName>HMI_H_M_S_1</ObjectName>
    <Resizing>KeepRatio</Resizing>
    <TabIndex>-1</TabIndex>
    <Top>396</Top>
    <Width>128</Width>
  </AttributeList>
  <ObjectList>
    <Hmi.Screen.InterfacePropertySimple ID="119" CompositionName="Interface">
      <AttributeList><Name>H_M_S</Name></AttributeList>
      <ObjectList>
        <Hmi.Dynamic.TagConnectionDynamic ID="11A" CompositionName="Dynamic">
          <AttributeList><Indirect>false</Indirect></AttributeList>
          <LinkList>
            <Tag TargetID="@OpenLink"><Name>HMI_Cav_A_DPO_hms</Name></Tag>
          </LinkList>
        </Hmi.Dynamic.TagConnectionDynamic>
      </ObjectList>
    </Hmi.Screen.InterfacePropertySimple>
  </ObjectList>
</Hmi.Screen.FaceplateInstance>
```

- 绑定 = `InterfacePropertySimple/AttributeList/Name`（属性名）+ 其子树里
  `<Tag TargetID="@OpenLink"><Name>`（HMI 变量名）。
- **对象模型里没有 `FaceplateInstance` 类型**（研究报吿 §3.9）：面板只能以整屏 XML 出现，
  所以"数面板实例"必须解析 XML——L0 的 `hmi_inventory` 为此有一个 `faceplates` 扫描（每屏导出到一个
  复用临时文件），L1 的 `hmi_export` 直接写 `faceplateInstanceCount`。
- `FaceplateTypeName` 的 `@$@` 是库路径分隔符：`库@$@夹@$@夹@$@名字 V 版本`。
