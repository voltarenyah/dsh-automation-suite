---
instruction: Eq
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

等于比较。取自 `000_Main_PC.xml`（语料 65 处）：

```xml
<Part Name="Eq" UId="51">
  <TemplateValue Name="SrcType" Type="Type">SInt</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="81"><NameCon UId="49" Name="out" /><NameCon UId="50" Name="in" /><NameCon UId="51" Name="pre" /></Wire>
<Wire UId="84"><IdentCon UId="23" /><NameCon UId="51" Name="in1" /></Wire>
<Wire UId="85"><IdentCon UId="24" /><NameCon UId="51" Name="in2" /></Wire>
<Wire UId="86"><NameCon UId="51" Name="out" /><NameCon UId="55" Name="in2" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO（比较盒串在条件链里，不是独立网络） |
| `in1` | 输入 | 是 | 左操作数 |
| `in2` | 输入 | 是 | 右操作数 |
| `out` | 输出 | 是 | 比较结果为真时为真 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 两侧操作数的类型，语料见 `SInt`/`Int`/`DInt`/`LInt`/`Byte`/`UDInt`/`Time`/`Variant` |

## 常见错误形态

- **`SrcType` 与实参类型不符**：`in1`/`in2` 的实际类型必须与 `SrcType` 一致，
  否则报类型不匹配。`Variant` 是 TIA 导出"泛型"比较时的值。
- **把 `pre` 省掉**：比较在 LAD 里是串在电源轨条件链里的盒，`pre` 必须先接。
  省了会报引脚缺失。
- **给它加 `Version`**：语料 65 处全部没有。
- **在 F_LAD 里照抄 LAD 的写法**：本语料两种语言都有 `Eq`，形态一致，但安全网络的
  块语言必须与网络语言匹配（见 `docs/NETWORK-COMMENT-CONVENTION.md` 同级的
  编译经验），否则报 `The network language F_LAD is not permitted with blocklange`。

## 备注

- `Version`：**无**。
- 帮助文档里这条叫 **`CMP ==`**，XML 元素名是 **`Eq`**。
  `instruction_search` 已建立别名，两者互查都能命中。
- `Ne` / `Gt` / `Ge` / `Lt` / `Le` 的结构与引脚完全相同，只是元素名与比较语义不同。
- 粘贴时 UId 必须重新编号。

## 编译验证

`eq` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`000_Main_PC.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
