import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

const MAX_HTML_BYTES = 9.5 * 1024 * 1024;
const ORIGINAL_STYLES_SHA256 = 'f847cddbee0fc5f32abda80d10b30509a3aff00cbf2eea43e54b97b2e05748f4';

const plugin = JSON.parse(await readFile('plugin.json', 'utf8'));
const mcpConfig = JSON.parse(await readFile('mcp_config.json', 'utf8'));

assert.equal(plugin.name, 'qiaomu-cover-design');
assert.equal(plugin.license, 'MIT');
assert.ok(plugin.logo);
await readFile(plugin.logo, 'utf8');
assert.ok(Array.isArray(plugin.suggestedPrompts) && plugin.suggestedPrompts.length === 3);
assert.equal(mcpConfig?.mcpServers?.app?.command, 'node');

const stylesSha = createHash('sha256')
  .update(await readFile('src/original/styles.css'))
  .digest('hex');
assert.equal(stylesSha, ORIGINAL_STYLES_SHA256, 'src/original/styles.css must remain byte-identical');

const serverText = await readFile('dist/mcp-server.mjs', 'utf8');
assert.ok(serverText.length > 0);
assert.ok(!/@deepseek-ai\//.test(serverText), 'dist/mcp-server.mjs must not import @deepseek-ai/*');
assert.ok(
  !/from\s+['"](?!node:)[^'"]+['"]/.test(serverText),
  'dist/mcp-server.mjs must only import node:* built-ins',
);

const appStat = await stat('dist/app.html');
assert.ok(
  appStat.size > 0 && appStat.size < MAX_HTML_BYTES,
  `dist/app.html size ${appStat.size} must be < ${MAX_HTML_BYTES}`,
);

const htmlText = await readFile('dist/app.html', 'utf8');
assert.ok(!/@deepseek-ai\//.test(htmlText), 'dist/app.html must not contain @deepseek-ai references');
assert.ok(!/require\(["']obsidian/.test(htmlText), 'dist/app.html must not require obsidian');

for (const required of [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
  'skills/qiaomu-cover-design/SKILL.md',
  'rules/AGENTS.md',
  'locale/en.json',
  'locale/zh.json',
]) {
  assert.ok((await readFile(required, 'utf8')).length > 0, `Missing ${required}`);
}

console.log(
  `Verified ${plugin.name}@${plugin.version} (app.html ${(appStat.size / 1024 / 1024).toFixed(2)} MiB)`,
);
