import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

function startMcpClient(dataDir) {
  const child = spawn(
    process.execPath,
    ['dist/mcp-server.mjs', `--data-dir=${dataDir}`],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const pending = new Map();
  let nextId = 1;
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const close = async () => {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => child.once('exit', resolve));
  };
  return { request, close };
}

test('bundled MCP stdio server handles initialize, tools, presets, CSP, preview HTTP, and host_rpc', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qiaomu-cover-design-agy-'));
  const exportDir = path.join(dir, 'exports');
  const client = startMcpClient(dir);
  try {
    const init = await client.request('initialize', { protocolVersion: '2025-06-18' });
    assert.equal(init.protocolVersion, '2025-06-18');
    assert.equal(init.serverInfo.name, 'qiaomu-cover-design-agy');

    const { tools } = await client.request('tools/list');
    assert.deepEqual(
      tools.map((t) => t.name),
      ['open_cover_design', 'cover_list_presets', 'cover_workspace', 'host_rpc'],
    );
    const launcher = tools.find((t) => t.name === 'open_cover_design');
    assert.equal(launcher._meta.ui.resourceUri, 'ui://qiaomu-cover-design/app.html');
    assert.equal(launcher._meta['com.google.antigravity/ui'].entrypoints.length, 2);

    const rpcTool = tools.find((t) => t.name === 'host_rpc');
    assert.deepEqual(rpcTool._meta.ui.visibility, ['app']);
    assert.equal(rpcTool.inputSchema.properties.method.enum.length, 25);

    const { resources } = await client.request('resources/list');
    assert.equal(resources[0].uri, 'ui://qiaomu-cover-design/app.html');
    assert.equal(resources[0].mimeType, 'text/html;profile=mcp-app');
    const csp = resources[0]._meta.ui.csp;
    assert.ok(csp.connectDomains.length === 1 && csp.connectDomains[0].startsWith('http://127.0.0.1:'));
    assert.ok(csp.resourceDomains.includes(csp.connectDomains[0]));
    assert.ok(csp.resourceDomains.includes('https://radio.qiaomu.ai'));
    assert.ok(csp.resourceDomains.includes('https://images.unsplash.com'));

    const readRes = await client.request('resources/read', { uri: 'ui://qiaomu-cover-design/app.html' });
    const appHtml = readRes.contents[0].text;
    assert.ok(appHtml.includes('<!doctype html>'));
    assert.ok(appHtml.includes('qcover-dsh-host qcover-dsh-surface'), 'app.html must mount inside qcover-dsh-host qcover-dsh-surface');
    assert.ok(appHtml.includes('--text-normal:var(--color-text-primary'), 'app.html must bridge --text-normal from --color-text-primary');

    const presetsRes = await client.request('tools/call', {
      name: 'cover_list_presets',
      arguments: { platform: 'youtube' },
    });
    assert.equal(presetsRes.structuredContent.platformCount, 12);
    assert.equal(presetsRes.structuredContent.templateCount, 46);
    assert.equal(presetsRes.structuredContent.bundledFontCount, 34);
    assert.equal(presetsRes.structuredContent.platforms[0].id, 'youtube');

    const openRes = await client.request('tools/call', {
      name: 'open_cover_design',
      arguments: {
        title: 'AI 工具实战',
        subtitle: '从零到一',
        platform: 'xhs',
        template: 'folio',
      },
    });
    assert.equal(openRes.structuredContent.platform, 'xhs');
    assert.equal(openRes.structuredContent.template, 'folio');

    const loaded = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: { method: 'load', args: [] },
    });
    assert.equal(loaded.structuredContent.ok, true);
    assert.equal(loaded.structuredContent.value.revision, 0);

    const saved = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: { method: 'save', args: [{ revision: 0, data: { settings: { language: 'zh' } } }] },
    });
    assert.equal(saved.structuredContent.ok, true);
    assert.equal(saved.structuredContent.value.revision, 1);

    // Verify large binary read (> 500 KB) uses local token-authenticated preview server
    const largeBytes = Buffer.alloc(600 * 1024, 0x41);
    const wrote = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: {
        method: 'fileWrite',
        args: [{ path: 'Fonts/large-sample.woff2', base64: largeBytes.toString('base64') }],
      },
    });
    assert.equal(wrote.structuredContent.ok, true);

    const readLarge = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: { method: 'fileRead', args: [{ path: 'Fonts/large-sample.woff2', binary: true }] },
    });
    assert.equal(readLarge.structuredContent.ok, true);
    assert.equal(readLarge.structuredContent.value.base64, undefined);
    const previewUrl = readLarge.structuredContent.value.previewUrl;
    assert.ok(previewUrl.startsWith(csp.connectDomains[0]));

    const unauth = await fetch(previewUrl.split('?')[0]);
    assert.equal(unauth.status, 401);

    const fetched = await fetch(previewUrl);
    assert.equal(fetched.status, 200);
    const fetchedBuf = Buffer.from(await fetched.arrayBuffer());
    assert.equal(Buffer.compare(fetchedBuf, largeBytes), 0);

    // Verify exportFile writes disk file and serves previewUrl
    const pngStub = Buffer.from('89504e470d0a1a0a', 'hex');
    const exported = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: {
        method: 'exportFile',
        args: [{ directory: exportDir, filename: 'cover.png', base64: pngStub.toString('base64') }],
      },
    });
    assert.equal(exported.structuredContent.ok, true);
    assert.ok(exported.structuredContent.value.endsWith('cover.png'));
    assert.ok(exported.structuredContent.previewUrl.startsWith(csp.connectDomains[0]));
    assert.equal(Buffer.compare(await readFile(exported.structuredContent.value), pngStub), 0);

    const inv = await client.request('tools/call', {
      name: 'cover_workspace',
      arguments: { action: 'inventory' },
    });
    assert.ok(inv.structuredContent.files.some((f) => f.path === 'Fonts/large-sample.woff2'));
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
