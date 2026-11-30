import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createConcurrencyQueue,
  createSubtleDigestShim,
  installSafeStorageShim,
  mcpRemoteApi,
  sha256Hex,
} from '../src/agy/mcp-bridge.js';

test('mcpRemoteApi unwraps structuredContent envelopes, fetches large previewUrls, and notifies export hooks', async () => {
  const calls = [];
  const exported = [];
  const sampleBytes = new Uint8Array([1, 2, 3, 4]);
  const api = mcpRemoteApi(
    {
      callServerTool: async ({ name, arguments: args }) => {
        calls.push({ name, args });
        if (args.method === 'load') {
          return {
            structuredContent: { ok: true, value: { revision: 0, data: {} } },
          };
        }
        if (args.method === 'fileRead') {
          return {
            structuredContent: {
              ok: true,
              value: {
                path: 'Fonts/custom.woff2',
                previewUrl: 'http://127.0.0.1:41234/blob/abc?token=secret',
                etag: 'etag-1',
              },
            },
          };
        }
        if (args.method === 'exportFile') {
          return {
            structuredContent: {
              ok: true,
              value: '/tmp/out/cover.png',
              previewUrl: 'http://127.0.0.1:41234/blob/def?token=secret',
            },
          };
        }
        return {
          structuredContent: { ok: false, error: { message: 'conflict' } },
        };
      },
    },
    ['load', 'save', 'fileRead', 'exportFile'],
    {
      fetchImpl: async (url) => {
        assert.equal(url, 'http://127.0.0.1:41234/blob/abc?token=secret');
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => sampleBytes.buffer,
        };
      },
      onExportFile: (info) => exported.push(info),
    },
  );

  assert.deepEqual(await api.load(), { revision: 0, data: {} });
  assert.equal(calls[0].name, 'host_rpc');
  assert.deepEqual(calls[0].args, { method: 'load', args: [] });

  const file = await api.fileRead({ path: 'Fonts/custom.woff2', binary: true });
  assert.equal(file.base64, Buffer.from(sampleBytes).toString('base64'));
  assert.equal(file.etag, 'etag-1');

  const outPath = await api.exportFile({ directory: '/tmp/out', filename: 'cover.png', base64: 'AQID' });
  assert.equal(outPath, '/tmp/out/cover.png');
  assert.deepEqual(exported, [
    {
      path: '/tmp/out/cover.png',
      previewUrl: 'http://127.0.0.1:41234/blob/def?token=secret',
      request: { directory: '/tmp/out', filename: 'cover.png', base64: 'AQID' },
    },
  ]);

  await assert.rejects(api.save({}), /conflict/);
});

test('createConcurrencyQueue caps in-flight calls and preserves FIFO order', async () => {
  const enqueue = createConcurrencyQueue(3);
  let active = 0;
  let maxActive = 0;
  const started = [];

  await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      enqueue(async () => {
        started.push(n);
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return n;
      }),
    ),
  );

  assert.equal(maxActive, 3);
  assert.deepEqual(started, [1, 2, 3, 4, 5]);
});

test('installSafeStorageShim replaces throwing localStorage gracefully', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError');
    },
  });
  try {
    installSafeStorageShim();
    globalThis.localStorage.setItem('k', 'v');
    assert.equal(globalThis.localStorage.getItem('k'), 'v');
    globalThis.localStorage.removeItem('k');
    assert.equal(globalThis.localStorage.getItem('k'), null);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('createSubtleDigestShim matches Node crypto SHA-256 and SHA-1 across block boundaries', async () => {
  const shim = createSubtleDigestShim();
  const samples = [
    Buffer.alloc(0),
    Buffer.from('abc'),
    Buffer.alloc(55, 0x61),
    Buffer.alloc(56, 0x62),
    Buffer.alloc(64, 0x63),
    Buffer.alloc(128, 0x64),
    Buffer.from('乔木封面字体下载测试-unicode-payload-'.repeat(400)),
  ];
  for (const buf of samples) {
    const expected256 = createHash('sha256').update(buf).digest('hex');
    const expected1 = createHash('sha1').update(buf).digest('hex');
    assert.equal(sha256Hex(buf), expected256);
    const actual256 = Buffer.from(await shim.digest('SHA-256', buf)).toString('hex');
    const actual1 = Buffer.from(await shim.digest('SHA-1', buf)).toString('hex');
    assert.equal(actual256, expected256);
    assert.equal(actual1, expected1);
  }
});

test('mcpRemoteApi uploads oversized fileWrite via preview server and hydrates request previewUrl', async () => {
  const bigBytes = Buffer.alloc(600 * 1024, 0x45);
  const bigBase64 = bigBytes.toString('base64');
  let capturedCallArgs = null;
  const api = mcpRemoteApi(
    {
      callServerTool: async ({ arguments: payload }) => {
        if (payload.method === 'fileWrite') {
          capturedCallArgs = payload.args;
          return { structuredContent: { ok: true, value: { path: payload.args[0].path } } };
        }
        if (payload.method === 'request') {
          return {
            structuredContent: {
              ok: true,
              value: {
                status: 200,
                headers: { 'content-type': 'font/woff2' },
                previewUrl: 'http://127.0.0.1:41234/blob/font1?token=tok',
              },
            },
          };
        }
        return { structuredContent: { ok: false, error: 'unexpected' } };
      },
    },
    ['fileWrite', 'request'],
    {
      preview: { origin: 'http://127.0.0.1:41234', token: 'tok' },
      fetchImpl: async (url, init) => {
        if (url === 'http://127.0.0.1:41234/upload?token=tok' && init?.method === 'POST') {
          assert.equal(Buffer.from(init.body).byteLength, bigBytes.byteLength);
          return { ok: true, status: 200, json: async () => ({ uploadId: 'up-123' }) };
        }
        if (url === 'http://127.0.0.1:41234/blob/font1?token=tok') {
          return { ok: true, status: 200, arrayBuffer: async () => bigBytes.buffer };
        }
        throw new Error(`unexpected fetch ${url}`);
      },
    },
  );

  await api.fileWrite({ path: 'Fonts/big.woff2', base64: bigBase64 });
  assert.equal(capturedCallArgs[0].uploadId, 'up-123');
  assert.equal(capturedCallArgs[0].base64, undefined);

  const reqOut = await api.request({ url: 'https://cdn.example/big.woff2' });
  assert.equal(reqOut.status, 200);
  assert.equal(reqOut.base64, bigBase64);
});
