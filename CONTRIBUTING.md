# Contributing

Contributions are welcome via Pull Requests against `main`.

1. Fork or branch from `main`.
2. Make changes in `src/`, `skills/`, `rules/`, or `docs/` (keep `src/original/styles.css` byte-identical).
3. Run `npm run check` so `dist/mcp-server.mjs` and `dist/app.html` are rebuilt and all tests pass.
4. Run `agy plugin validate . --strict` to verify manifest, skills, rules, and MCP config.
5. Open a Pull Request describing your changes and test output.
