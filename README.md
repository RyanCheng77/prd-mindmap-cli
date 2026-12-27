# PRD Mindmap CLI

零第三方依赖的通用 PRD 导图命令。只使用 Node.js 内置模块，从一份 JSON 生成并校验四份离线产物：

1. `<stem>.html`：无外链的四视图页面（导图卡片 / PRD 详单 / 入板与切片表 / 关系网）。
2. `<stem>.md`：Markdown PRD。
3. `<stem>.mmd`：Mermaid `flowchart LR`。
4. `<stem>.resolved.json`：规范化 JSON。

## 安装

需要 Node.js 18 或更高版本。在项目目录运行 `npm install -g .`，或直接使用 `node cli.cjs`。运行时无 npm 依赖，也不使用 CDN。

## 新项目

```sh
prd-mindmap init --name "项目名"
prd-mindmap build --input docs/prd/platform-mindmap.json --out-dir docs/prd
prd-mindmap check --input docs/prd/platform-mindmap.json --out-dir docs/prd
```

`init` 在 `<目录>/docs/prd/` 写入 `platform-mindmap.json`、`build.cjs` 和 `README.md`。已有文件默认不覆盖，覆盖时加 `--force`。

## 已有项目

```sh
prd-mindmap build --input <prd.json> --out-dir <dir>
prd-mindmap check --input <prd.json> --out-dir <dir>
```

旧参数仍然可用：`prd-mindmap --input <prd.json> --out-dir <dir> [--check]`。

## 参数

| 参数 | 说明 |
|---|---|
| `init [targetDir]` | 生成最小骨架，默认当前目录 |
| `--name` | init 标题，默认「项目 PRD 导图」 |
| `--force` | init 时覆盖已有骨架文件 |
| `--input`, `-i` | 源 JSON |
| `--out-dir`, `-o` | 输出目录 |
| `--base-dir`, `-b` | 证据与截图相对路径基准 |
| `--boundary-dir` | 可选路径边界 |
| `--stem` | 输出文件名前缀 |
| `--check` | 只读校验，不改写文件 |
| `--help`, `-h` | 帮助 |
| `--version`, `-V` | 版本 |

## 输入约定

模块编号与节点编号全局唯一。节点编号若含 `-`，前缀必须等于所属模块编号。`dependencies` 只能引用已存在的其它节点。证据和截图只能是已存在的本地相对路径，禁止绝对路径和外链。

## 测试

```sh
node test.cjs
```

## JSON 结构与示例

顶层包含 `title` 和 `modules`；每个模块包含 `id`、`title` 和 `features`，节点可填写 `status`、`acceptance`、`dependencies`、`evidence` 和 `screenshots`。截图项包含本地相对 `path` 和 `title`。

虚构示例见 `examples/sample-prd/`，打开其中生成的 HTML 即可离线预览。截图占位图位于 `examples/sample-prd/docs/prd/preview.svg`、`workflow.svg`、`summary.svg`。

## 许可

MIT，详见 [LICENSE](LICENSE)。
