---
instruction: WriteToArrayDB
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

WriteToArrayDB。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="WriteToArrayDB" Version="1.2" UId="25" />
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
  <IdentCon UId="23" />
  <NameCon UId="25" Name="value" />
</Wire>
<Wire UId="30">
  <NameCon UId="25" Name="Ret_Val" />
  <IdentCon UId="24" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `db` | 输入 | **是** | 目标 DB |
| `index` | 输入 | **是** | 数组下标 |
| `value` | 输入 | **是** | 写入的值（**输入**，与读版本相反） |

## 常见错误形态

- 版本 `1.2`（读版本是 `1.1`）。
- `value` 在这里是**输入**，在 `ReadFromArrayDB` 里是**输出**。同族不同向。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
