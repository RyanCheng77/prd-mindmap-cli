# PRD 导图

单一源是 `platform-mindmap.json`。不要手改生成的 HTML、Markdown、Mermaid 和 resolved JSON。

## 维护

1. 改 `platform-mindmap.json`。已有编号保持不变，新节点只追加新编号。
2. 生成并校验：

```sh
prd-mindmap build --input platform-mindmap.json --out-dir .
prd-mindmap check --input platform-mindmap.json --out-dir .
```

也可以在本目录运行 `node build.cjs`，以及 `node build.cjs --check`。
