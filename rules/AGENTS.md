# Qiaomu Cover Design Plugin Rules

When the user asks to design, adapt, preview, or manage cover images for Xiaohongshu, WeChat Official Account, YouTube, Bilibili, X/Twitter, Douyin, or general aspect ratios:

1. Call `cover_list_presets` first to inspect the 46 bundled templates, 12 platform presets (dimensions, safe margins, platform UI avoid zones, and file-size limits), and title capacity guidance before guessing template IDs or pixel sizes.
2. Call `open_cover_design` to launch or update the **乔木封面设计** interactive canvas studio in the Antigravity side pane or full page, optionally passing `title`, `subtitle`, `platform`, `template`, or `notePath`.
3. Use `cover_workspace` (`inventory`, `info`, `list_files`) to inspect saved `.qcover` projects and workspace assets stored in the plugin workspace directory.
