# 乔木封面设计 · Antigravity 插件

**中文** | [English](#english)

![乔木封面设计编辑器界面](docs/screenshots/original-editor.png)

> 把 **46 套封面模板、12 个平台比例预设、34 套中英文字体、自由画布编辑与 AI 辅助排版/生图** 直接装进 Antigravity 侧边栏，一边写内容、一边生成并导出小红书、公众号、YouTube、B 站、X 与短视频封面。
> Bring **46 cover templates, 12 platform aspect-ratio presets, 34 bundled fonts, freeform canvas editing, and AI layout/image assistance** straight into Antigravity's side pane or full page.

[![CI](https://github.com/joeseesun/qiaomu-cover-design-agy/actions/workflows/ci.yml/badge.svg)](https://github.com/joeseesun/qiaomu-cover-design-agy/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-MCP%20App%20Plugin-black)](plugin.json)

**已验证：** `npm run check`（155 项测试全部通过，构建产物 `dist/app.html` 3.49 MiB） · `agy plugin validate . --strict`（0 警告通过）

---

## 这是什么

这是 [乔木封面设计（Qiaomu Cover Design）](https://github.com/joeseesun/qiaomu-cover-design) 的 **Antigravity 原生插件版**（由 `qiaomu-cover-design-dsh` 适配而来）：

- **零外部依赖一键安装**：仓库内已提交自包含编译产物 `dist/mcp-server.mjs`（仅依赖 `node:*` 内置模块）与单文件 `dist/app.html`（3.49 MiB），安装后无需 `npm install` 即可启动。
- **双模式可视化工作室**：同时注册 Antigravity 右侧辅助面板（`aux_pane`）与左侧全页入口（`global`）。
- **Agent 协同选型与导出联动**：内置 `cover_list_presets`、`cover_workspace` 与 `open_cover_design` MCP 工具及 `SKILL.md`；导出图片后可直接一键在侧边栏打开文件或附加路径到对话上下文。

## 核心能力

| 能力 | 说明 |
|---|---|
| **46 套封面模板** | 覆盖热梗卡、笔刷收藏、粗细引题、窗口教程、报纸头版、拍立得、栏目头图、Bento、孔版印刷等，含标题字数建议与平台适配排序 |
| **12 个平台比例预设** | 小红书 3:4 / 1:1、公众号 2.35:1、YouTube 16:9、B 站 16:10 / 4:3 / 16:9、抖音/视频号 9:16、X 5:2 等，内置安全区与平台 UI 遮挡提示 |
| **34 套内置字库 + 系统字体** | 覆盖思源黑体、思源宋体、霞鹜文楷、得意黑、站酷系列等，按需加载并支持自定义字体导入与 Google Fonts 检索 |
| **自由画布与图形素材** | 基于 Fabric.js 的图层管理、吸附参考线、手绘笔刷、渐变背景、矢量贴纸/线条素材、智能抠图与 A/B 变体对比 |
| **AI 排版与多模型生图** | 支持配置常见模型服务商、Magpie 本地网关与本地 Codex CLI，或使用离线规则引擎快速调色排版 |
| **多格式导出与本地图库** | 支持 PNG / JPG / WebP 多倍率与体积限制压缩导出；大文件读取与导出图经由本机 `127.0.0.1` Token 鉴权服务传输 |

![乔木封面设计暗色界面](docs/screenshots/original-dark.png)

## 快速开始

### 最快安装路径（推荐）

要求已安装 Node.js >= 22 与 Antigravity CLI（`agy`）：

**方式 A · 一句话让 Antigravity 自己装（最省事）：**

直接在 Antigravity 对话框里发送：

> 「请帮我用 `agy plugin install https://github.com/joeseesun/qiaomu-cover-design-agy` 安装乔木封面设计插件，安装完成后打开它的侧边栏面板。」

**方式 B · 终端一行命令安装：**

```bash
agy plugin install https://github.com/joeseesun/qiaomu-cover-design-agy
```

安装完成后无需重启，可在对话中直接说：

> 「打开乔木封面设计面板，用小红书 3:4 比例制作一张知识干货封面」

或点击侧边栏 / 右侧面板 `+` 菜单中的 **乔木封面设计** 打开可视化工作室。

<details>
<summary>手动克隆安装（本地开发 / 离线调试）</summary>

```bash
git clone https://github.com/joeseesun/qiaomu-cover-design-agy.git ~/.gemini/config/plugins/qiaomu-cover-design
```

如需修改源码并重新构建：

```bash
cd ~/.gemini/config/plugins/qiaomu-cover-design
npm install
npm run check
agy plugin validate . --strict
```

</details>

## MCP 工具与 Skill 目录

| 名称 | 类型 | 说明 |
|---|---|---|
| `open_cover_design` | MCP Tool（UI 入口） | 打开「乔木封面设计」面板，可选传入 `title`、`subtitle`、`platform`、`template`、`notePath` |
| `cover_list_presets` | MCP Tool（Agent 可调用） | 返回 46 套模板（含适用场景、标题容量与保留特征）和 12 个平台比例预设（含尺寸、安全边距与遮挡区） |
| `cover_workspace` | MCP Tool（Agent 可调用） | 浏览 `${PLUGIN_DATA}/workspace` 中的 `.qcover` 工程与文件（`inventory` / `info` / `list_files`） |
| `host_rpc` | MCP Tool（仅 App 内部可见） | 为 MCP App 提供工作区读写、设置与凭据持久化、受限网络代理、本地 OAuth/Codex 与系统导出 |
| `qiaomu-cover-design` | Agent Skill (`skills/qiaomu-cover-design/SKILL.md`) | 指导 Agent 先查询平台尺寸与模板契约，再打开画布工作室 |

## 架构与安全边界

- **工作区与持久化**：工程文件与素材存放在 `--data-dir`（默认 `${PLUGIN_DATA}`）下的 `workspace/` 与 `state.json`，采用相对路径校验、禁止软链接跟随、64 MB 单文件上限与 `revision` 乐观锁；删除工程会先移入 `.trash/` 以便恢复。
- **本机 Token 鉴权预览服务**：超过 500 KB 的二进制文件读取（`fileRead` / `folderImageData`）以及导出的图片通过仅绑定 `127.0.0.1` 的随机会话 Token HTTP 服务传输，规避 1 MiB MCP 工具响应限制，且受 `_meta.ui.csp` 精确放行。
- **凭据与网络边界**：API Key 保存在系统密钥库（macOS Keychain / Windows DPAPI / Linux Secret Service，无头环境自动降级为会话内存存储），`boundedHttpRequest` 限制 32 MB 体积与 180 秒超时且拒绝跨源重定向转发认证。

## 来源谱系与开源协议

- **开源协议**：MIT（详见 [LICENSE](LICENSE)）
- **原版 Obsidian 插件**：[joeseesun/qiaomu-cover-design](https://github.com/joeseesun/qiaomu-cover-design)（`c56bb742eecc0c9f6bbd419c598060aa99d5410f`）
- **改造记录与第三方声明**：详见 [docs/ADAPTATION.md](docs/ADAPTATION.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 关于向阳乔木

- 个人主页：[qiaomu.ai](https://qiaomu.ai)
- 博客：[blog.qiaomu.ai](https://blog.qiaomu.ai)
- 乔木推荐导航：[tuijian.qiaomu.ai](https://tuijian.qiaomu.ai)
- X：[@vista8](https://x.com/vista8)
- GitHub：[@joeseesun](https://github.com/joeseesun)
- 微信公众号：**向阳乔木推荐看**

---

<a name="english"></a>
# English

> **Qiaomu Cover Design for Antigravity** — 46 cover templates, 12 platform aspect-ratio presets (Xiaohongshu, WeChat, YouTube, Bilibili, Douyin/Shorts, X), 34 bundled fonts, and a freeform Fabric.js canvas studio directly inside Antigravity.

## Quick Start

Requires Node.js >= 22 and Antigravity CLI (`agy`):

```bash
agy plugin install https://github.com/joeseesun/qiaomu-cover-design-agy
```

Once installed, ask Antigravity to open **乔木封面设计** or list presets via `cover_list_presets`, `open_cover_design`, and `cover_workspace`.

## What Is Included

- **Prebuilt zero-runtime bundle**: `dist/mcp-server.mjs` (Node built-ins only) and self-contained single-file `dist/app.html` (3.49 MiB) are committed so `agy plugin install` works without `npm install`.
- **Dual entrypoints**: Registered for both Antigravity's side pane (`aux_pane`) and full-page sidebar (`global`).
- **Token-gated loopback preview server**: Large binary reads (`fileRead` / `folderImageData` > 500 KB) and exported images are served over a `127.0.0.1` token-authenticated HTTP server allowed by `_meta.ui.csp`.
- **Export handoff**: Exporting a cover offers one-click **Open in side pane** (`com.google.antigravity/toggle-aux-pane` `fileView`) or **Attach to chat** (`updateModelContext`).
- **Licensed under MIT**: See [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [docs/ADAPTATION.md](docs/ADAPTATION.md).
