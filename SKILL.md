---
name: prd-mindmap
description: 用全局命令 prd-mindmap 初始化单一源 JSON 导图，或对已有 JSON 执行 build 与 check。只改 JSON，不手改生成文件。
---

# PRD 导图

只编辑源 JSON。不要手改生成的 `.html`、`.md`、`.mmd`、`.resolved.json`。已发出的编号保持不变，新节点只追加新编号。证据和截图只能是已存在的本地相对路径。

## 约束

- 依赖只写已存在的节点编号，禁止自依赖。
- HTML 必须离线：不要外链样式、脚本或远程地址。
- 校验失败时先改 JSON 或路径，再 build，再 check。

## 新项目

在项目根目录执行：

```sh
prd-mindmap init --name "项目名"
```

会在 `docs/prd/` 写入 `platform-mindmap.json`（2 个示例模块、3 个示例节点）、`build.cjs` 和 `README.md`。已有文件默认不覆盖，需要覆盖时加 `--force`。换掉示例内容后：

```sh
prd-mindmap build --input docs/prd/platform-mindmap.json --out-dir docs/prd
prd-mindmap check --input docs/prd/platform-mindmap.json --out-dir docs/prd
```

## 已有项目

1. 只改源 JSON：状态、说明、验收、`dependencies`、`evidence`、`screenshots`。
2. 先 build 再 check。check 只读，须打印 `[OK]` 且退出码为 0。

```sh
prd-mindmap build --input <prd.json> --out-dir <out-dir>
prd-mindmap check --input <prd.json> --out-dir <out-dir>
```

仓库里也可以用 `node docs/prd/build.cjs` 与 `node docs/prd/build.cjs --check`。不写子命令时，`--input`、`--out-dir`、`--check` 仍然有效。
