# 更新记录 / Changelog

## v0.3.0

- 离线 HTML 支持改标题、加同级和子节点、折叠、编辑说明和备注、来源与状态。
- 编辑和撤销记录保存在当前浏览器，可重做或重置回构建版本。
- 按稳定编号预览增量合并。保留当前内容，把冲突并列标为待讨论，跳过删除记录。可导出源 JSON 继续构建。
- 兼容 v0.2.0 的源 JSON、四个视图与 `init`、`build`、`check`。升级后请重新构建生成文件。

The offline editor adds local history, a non-overwriting merge preview, and source JSON export. Existing v0.2.0 sources, views, and commands remain supported.
