import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createConcurrencyQueue,
  installSafeStorageShim,
  mcpRemoteApi,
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
