# 乔木封面设计 · Antigravity 适配记录

- **上游源项目**：[joeseesun/qiaomu-cover-design](https://github.com/joeseesun/qiaomu-cover-design)（`c56bb742eecc0c9f6bbd419c598060aa99d5410f`，MIT）
- **迁移基线**：`qiaomu-cover-design-dsh`（MIT）
- **原版 CSS 校验**：`src/original/styles.css` SHA-256 保持 `f847cddbee0fc5f32abda80d10b30509a3aff00cbf2eea43e54b97b2e05748f4` 字节一致。

## 宿主能力映射

| 能力 | 原版 / DSH 实现 | Antigravity 适配方案 |
|---|---|---|
| 插件界面容器 | DSH `slots` / `main` | MCP App `ui://qiaomu-cover-design/app.html`（注册 `aux_pane` 与 `global` 双入口） |
| 数据持久化 | DSH `TypertRemoteService` | `CoverDesignHost` + `host_rpc` 工具写入 `${PLUGIN_DATA}/state.json` 与 `${PLUGIN_DATA}/workspace` |
| 大体积二进制读取与导出预览 | 直接返回 base64 | 本机 `127.0.0.1` Token 鉴权预览服务（`startPreviewServer()`），`fileRead`/`folderImageData` > 500 KB 及 `exportFile` 通过 `preview.origin` 传输 |
| 主题切换 | DSH `--dsw-alias-*` | `src/agy/agy.css` 与 `src/harness-ui.css` 映射 MCP App 标准变量 `--color-*` 及 `.theme-dark`/`.theme-light` |
| 导出后联动 | 仅弹出文件路径 | `src/agy/agy-chat-bridge.js` 提供「在侧边栏打开」（`com.google.antigravity/toggle-aux-pane` `fileView`）与「附加到对话」（`updateModelContext`） |
| Agent 预设检索 | 仅 UI 内浏览 | `cover_list_presets`（46 套模板 + 12 平台预设 + 34 字体）与 `cover_workspace` 工具 |
| 凭据与网络 | OS 密钥库 + `boundedHttpRequest`（原限制 DeepSeek 模型） | 移除 DSH 模型限制，保留 `boundedHttpRequest` 重定向/体积/超时校验及多平台 OS 密钥库（无头 Linux 自动内存兜底） |
| 运行时零依赖 | 预构建 `index.js` + `client.js` | 预构建 `dist/mcp-server.mjs`（仅依赖 `node:*`）+ 单文件 `dist/app.html`（3.49 MiB） |

## 已知边界

- MCP App iframe 运行在隔离源中，`localStorage`/`sessionStorage` 由 `installSafeStorageShim()` 自动兜底，所有持久数据通过 `host_rpc` 落盘。
- 在左侧栏 `global` 全页模式打开时，宿主不提供 `aux_pane` 侧边栏文件打开入口，导出后可点击「附加到对话」把导出路径写入对话上下文或复制路径。
- 远程字体库、Unsplash、AI 服务及二维码资源受 `boundedHttpRequest` 边界及 `_meta.ui.csp` 白名单约束。
