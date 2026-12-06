---
instruction: RUNTIME
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

RUNTIME — 测量程序运行时间。取自 `000_Main_PC.xml`（该指令在语料中的实测形态，UId 34）：

```xml
<Part Name="Runtime" UId="34" />
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="40">
  <NameCon UId="33" Name="out" />
  <NameCon UId="34" Name="en" />
  <NameCon UId="35" Name="en" />
  <NameCon UId="36" Name="en" />
  <NameCon UId="37" Name="en" />
</Wire>
<Wire UId="41">
  <IdentCon UId="22" />
  <NameCon UId="34" Name="mem" />
</Wire>
<Wire UId="42">
  <NameCon UId="34" Name="ret_val" />
  <IdentCon UId="23" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `mem` | 输入/输出 | **是** | 测量内存（**小写**），类型为 `LReal`；必须可写 |
| `ret_val` | 输出 | **是** | 上次运行时长，纳秒（**小写**），类型 `LInt` |

## 常见错误形态

- **元素名是 `Runtime`**（首字母大写），菜单写作 `RUNTIME`。
- `mem` 必须是一个 `LReal` 变量；样例用全局 DB 的成员。
- `ret_val` 是 `LInt` 纳秒，通常要接 `Convert` 换成 `Real` 再除 `1000000.0` 得毫秒——样例正是这么做的，所以 `Runtime` 很少单独出现。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
