# 模板截图

由 `node build.mjs --out <临时目录> --preview` 生成后，用无头 Chrome 渲染：

```powershell
node build.mjs --out $env:TEMP\awp-preview --preview
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu `
  --hide-scrollbars --window-size=1440,700 --screenshot=index.png `
  "file:///$env:TEMP/awp-preview/index.html"
```

`--preview` 把 `:=` 占位符换成示例值，**只为看设计**，这些产物不要部署。

| 文件 | 视口 |
|---|---|
| `index.png` | 1440×700 |
| `alarms.png` | 1440×700 |
| `buffer.png` | 1440×700 |
| `members.png` | 1440×700 |
| `mobile.png` | 760×1150 |

设计说明见 [`../README.md`](../README.md)。
