---
instruction: WriteToArrayDBL
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

WriteToArrayDBL。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="WriteToArrayDBL" Version="1.2" UId="28">
  <Instance Scope="GlobalVariable" UId="29">
  <Component Name="WriteToArrayDBL_DB" />
  </Instance>
  <TemplateValue Name="ptr_type" Type="Type">DB_ANY</TemplateValue>
</Part>
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="30">
  <Powerrail />
  <NameCon UId="28" Name="en" />
</Wire>
<Wire UId="31">
  <IdentCon UId="21" />
  <NameCon UId="28" Name="req" />
</Wire>
<Wire UId="32">
  <IdentCon UId="22" />
  <NameCon UId="28" Name="db" />
</Wire>
<Wire UId="33">
  <IdentCon UId="23" />
  <NameCon UId="28" Name="index" />
</Wire>
<Wire UId="34">
  <IdentCon UId="24" />
  <NameCon UId="28" Name="value" />
</Wire>
<Wire UId="35">
  <NameCon UId="28" Name="busy" />
  <IdentCon UId="25" />
</Wire>
<Wire UId="36">
  <NameCon UId="28" Name="done" />
  <IdentCon UId="26" />
</Wire>
<Wire UId="37">
  <NameCon UId="28" Name="error" />
  <IdentCon UId="27" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能 |
| `db` | 输入 | **是** | 目标 DB |
| `index` | 输入 | **是** | 数组下标 |
| `value` | 输入 | **是** | 写入的值 |

## 常见错误形态

- **需要 `<Instance>`** 和 `ptr_type`=DB_ANY。
- 同为 `_L` 变体，`ReadFromArrayDBL` 与 `WriteToArrayDBL` 的实例写法一致。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
