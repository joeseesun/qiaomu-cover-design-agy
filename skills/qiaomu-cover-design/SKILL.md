---
name: qiaomu-cover-design
description: >-
  Design, edit, and export social and video covers in Antigravity with 46 cover
  templates, 12 platform ratio presets (Xiaohongshu, WeChat, YouTube, Bilibili,
  Douyin, X), 34 bundled fonts, AI layout/image assistance, and a freeform
  Fabric.js canvas studio.
---

# Qiaomu Cover Design (`qiaomu-cover-design`)

Use this skill when the user wants to create, customize, inspect, or export cover images for social posts, articles, or videos.

## Available MCP Tools

- `open_cover_design({ title?, subtitle?, platform?, template?, notePath? })`: Opens the interactive **乔木封面设计** MCP App studio in the Antigravity side pane (`aux_pane`) or full page (`global`), optionally creating a new `.qcover` cover from the provided parameters or opening an existing `.qcover` / `.md` note in the workspace.
- `cover_list_presets({ platform?, query? })`: Lists all 46 cover templates (with communication jobs, title character range, signature elements, and platform fit) and 12 platform ratio presets (pixel dimensions, safe margins, feed UI avoid zones, and size limits).
- `cover_workspace({ action, path? })`: Inspects saved `.qcover` projects and files (`inventory` | `info` | `list_files`) inside the plugin workspace.

## Recommended Workflow

1. Call `cover_list_presets` (optionally filtered by `platform` or `query`) to select the best platform dimensions and template ID for the user's topic and title length.
2. Call `open_cover_design` with the chosen `platform`, `template`, `title`, and `subtitle` so the user can interactively refine typography, layers, colors, cutouts, or brush strokes in the studio and export PNG/JPG/WebP.
3. When the user wants to revisit or reference an existing cover project, use `cover_workspace` (`inventory` or `list_files`) to find its `.qcover` path and pass `notePath` to `open_cover_design`.
