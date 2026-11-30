# Security Policy

## Reporting a Vulnerability

If you discover a security issue (such as path traversal in `CoverWorkspace`, token bypass on the local preview HTTP server, SSRF in `boundedHttpRequest`, or unsafe CSP rules), please report it privately via GitHub Security Advisories (`https://github.com/joeseesun/qiaomu-cover-design-agy/security/advisories/new`) or contact `@vista8` rather than posting exploit details publicly before a fix is available.

## Security Boundaries

- Workspace files (`CoverWorkspace`) are strictly confined to `${PLUGIN_DATA}/workspace` using relative path checks without following symlinks and with a 64 MB file cap.
- System exports (`writeSystemFile`) require an absolute target directory and reject filename traversal or silent overwrites.
- The local preview HTTP server binds strictly to `127.0.0.1` and requires a per-session random secret token (`timingSafeEqual`) for every request.
- Outbound HTTP requests (`boundedHttpRequest`) enforce a 32 MB body/response limit, 180-second timeout, and refuse cross-origin redirects so credentials are never leaked.
- The MCP App iframe runs under an isolated origin with explicit `_meta.ui.csp` allowlists.
