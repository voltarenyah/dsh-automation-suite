---
instruction: ReadFromArrayDB
tiaVersion: V17
partVersion: "1.1"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

ReadFromArrayDB。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="ReadFromArrayDB" Version="1.1" UId="25" />
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="26">
  <Powerrail />
  <NameCon UId="25" Name="en" />
</Wire>
<Wire UId="27">
  <IdentCon UId="21" />
  <NameCon UId="25" Name="db" />
</Wire>
<Wire UId="28">
  <IdentCon UId="22" />
  <NameCon UId="25" Name="index" />
</Wire>
<Wire UId="29">
  <NameCon UId="25" Name="Ret_Val" />
  <IdentCon UId="23" />
</Wire>
<Wire UId="30">
  <NameCon UId="25" Name="value" />
  <IdentCon UId="24" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `db` | 输入 | **是** | 目标 DB（**小写**） |
| `index` | 输入 | **是** | 数组下标（**小写**） |
| `Ret_Val` | 输出 | **是** | 返回状态（**大写 R、下划线**） |
| `value` | 输出 | **是** | 读出的值（**小写**） |

## 常见错误形态

- **元素名与菜单同名**，带 `Version="1.1"`；**无实例、无模板值**。
- `Ret_Val` 与 `value` **都是输出**——从参数表看不出方向，实测才确定。
- 与 `ReadFromArrayDBL`（结尾 `L`）的区别：那个**需要实例**和 `ptr_type`。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
