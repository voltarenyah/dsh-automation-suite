---
instruction: MOD
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

取余。取自 `Moulex_Cycle.xml`（语料 1 处，UId 39）：

```xml
<Part Name="Mod" UId="39" DisabledENO="true">
  <AutomaticTyped Name="SrcType" />
</Part>
```

引脚接线（该网络里的实际 4 根线，一字未改）：

```xml
<Wire UId="53">
  <NameCon UId="38" Name="out" />
  <NameCon UId="39" Name="en" />
  <NameCon UId="40" Name="pre" />
</Wire>
<Wire UId="54">
  <IdentCon UId="26" />
  <NameCon UId="39" Name="in1" />
</Wire>
<Wire UId="55">
  <IdentCon UId="27" />
  <NameCon UId="39" Name="in2" />
</Wire>
<Wire UId="56">
  <NameCon UId="39" Name="out" />
  <IdentCon UId="28" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能；本样例由前级 `out` 驱动 |
| `in1` | 输入 | **是** | 被除数（**小写**）|
| `in2` | 输入 | **是** | 除数（**小写**），为 0 时运行期出错 |
| `out` | 输出 | **是** | 余数（**小写**）|
| `eno` | 输出 | 否 | 使能输出；`DisabledENO="true"` 时不引出 |

| 类型参数 | 写法 |
|---|---|
| `SrcType` | **`<AutomaticTyped Name="SrcType" />`** |

## 常见错误形态

- **元素名是 `Mod`**（首字母大写、其余小写），不是菜单上的 `MOD`。
- **类型参数必须用 `AutomaticTyped`，不是 `TemplateValue`**。同为数学盒的
  `Expt`/`Inc`/`Scale_X` 用的却是 `TemplateValue`——**同一分组内两种写法，不能类推**。
  规则是：算术盒（`Add`/`Sub`/`Mul`/`Div`/`Mod`）用 `AutomaticTyped`，
  其余数学/转换盒用 `TemplateValue`。
- **`in2` 为 0 是运行期错误**，编译验证抓不到。

## 备注

- **不需要 `<Instance>`**：纯函数盒。
- 本样例的 `en` 与另一个 Part 的 `pre` 共用一条线（UId 53），说明一条 `Wire`
  可以挂多个 `<NameCon>`——粘贴时不要以为"一根线只能接两个点"。
