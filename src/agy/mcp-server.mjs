#!/usr/bin/env node
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CoverDesignHost } from '../host.js';
import presets from './presets.generated.json' with { type: 'json' };

const APP_URI = 'ui://qiaomu-cover-design/app.html';
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const BINARY_PREVIEW_THRESHOLD = 500 * 1024;
const PREVIEW_MAX_ENTRIES = 64;
const PREVIEW_MAX_BYTES = 200 * 1024 * 1024;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

export const ALLOWED_RPC_METHODS = [
  'load',
  'save',
  'info',
  'inventory',
  'fileRead',
  'fileWrite',
  'fileRename',
  'fileStat',
  'fileList',
  'fileMkdir',
  'fileTrash',
  'exportFile',
  'folderImages',
  'folderImageData',
  'magpie',
  'request',
  'downloadBundledFont',
  'secretGet',
  'secretSet',
  'oauthStart',
  'oauthPoll',
  'oauthCancel',
  'codexCall',
  'codexLoginStart',
  'codexLoginPoll',
  'codexLoginCancel',
];
const ALLOWED_RPC_SET = new Set(ALLOWED_RPC_METHODS);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.gz': 'application/gzip',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
};

function mimeForPath(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Local 127.0.0.1 token-authenticated preview HTTP server for large binary reads and exported images.
 */
export async function startPreviewServer() {
  const token = randomBytes(24).toString('hex');
  const entries = new Map();
  const uploads = new Map();
  let totalBytes = 0;
  let uploadBytes = 0;
  const UPLOAD_MAX_BYTES = 64 * 1024 * 1024;
  const UPLOAD_MAX_TOTAL = 128 * 1024 * 1024;

  const evictIfNeeded = () => {
    while (entries.size > PREVIEW_MAX_ENTRIES || totalBytes > PREVIEW_MAX_BYTES) {
      const oldestKey = entries.keys().next().value;
      if (!oldestKey) break;
      const old = entries.get(oldestKey);
      entries.delete(oldestKey);
      totalBytes -= old?.bytes?.length || 0;
    }
  };

  const evictUploadsIfNeeded = () => {
    while (uploads.size > 32 || uploadBytes > UPLOAD_MAX_TOTAL) {
      const oldestKey = uploads.keys().next().value;
      if (!oldestKey) break;
      const old = uploads.get(oldestKey);
      uploads.delete(oldestKey);
      uploadBytes -= old?.length || 0;
    }
  };

  let origin = '';
  const server = createServer((req, res) => {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
      res.writeHead(405, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let parsed;
    try {
      parsed = new URL(req.url || '/', origin || 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const reqToken = parsed.searchParams.get('token');
    if (!tokensEqual(reqToken, token)) {
      res.writeHead(401, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Unauthorized');
      return;
    }

    if (req.method === 'POST' && parsed.pathname === '/upload') {
      const declared = Number(req.headers['content-length'] || '0');
      if (Number.isFinite(declared) && declared > UPLOAD_MAX_BYTES) {
        res.writeHead(413, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Upload exceeds 64 MB');
        return;
      }
      const chunks = [];
      let total = 0;
      let aborted = false;
      req.on('data', (chunk) => {
        if (aborted) return;
        total += chunk.length;
        if (total > UPLOAD_MAX_BYTES) {
          aborted = true;
          res.writeHead(413, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Upload exceeds 64 MB');
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (aborted) return;
        const buf = Buffer.concat(chunks, total);
        const uploadId = randomUUID();
        uploads.set(uploadId, buf);
        uploadBytes += buf.length;
        evictUploadsIfNeeded();
        res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ uploadId }));
      });
      req.on('error', () => {
        if (!aborted && !res.headersSent) {
          res.writeHead(400, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Upload failed');
        }
      });
      return;
    }

    if (req.method === 'POST') {
      res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const match = /^\/blob\/([a-zA-Z0-9-]+)$/.exec(parsed.pathname);
    if (!match) {
      res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const entry = entries.get(match[1]);
    if (!entry) {
      res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Expired');
      return;
    }

    res.writeHead(200, {
      ...corsHeaders,
      'Content-Type': entry.mimeType,
      'Content-Length': String(entry.bytes.length),
    });
    if (req.method === 'HEAD') res.end();
    else res.end(entry.bytes);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    token,
    registerBytes(bytes, mimeType = 'application/octet-stream', filename = '') {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
      const id = randomUUID();
      entries.set(id, { bytes: buf, mimeType, filename });
      totalBytes += buf.length;
      evictIfNeeded();
      return `${origin}/blob/${id}?token=${token}`;
    },
    consumeUpload(uploadId) {
      if (typeof uploadId !== 'string' || !uploads.has(uploadId)) return null;
      const buf = uploads.get(uploadId);
      uploads.delete(uploadId);
      uploadBytes -= buf?.length || 0;
      return buf;
    },
    async close() {
      entries.clear();
      uploads.clear();
      totalBytes = 0;
      uploadBytes = 0;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function resolveDataDir(argv = process.argv.slice(2)) {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val) return path.resolve(val);
    }
  }
  if (process.env.PLUGIN_DATA?.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return undefined;
}

function readPackageMeta() {
  const candidates = [
    path.join(HERE, '..', 'package.json'),
    path.join(ROOT, 'package.json'),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // continue
      }
    }
  }
  return { name: 'qiaomu-cover-design-agy', version: '0.1.0' };
}

function readAppHtml(preview) {
  let html;
  if (process.env.QIAOMU_COVER_DESIGN_APP_HTML && existsSync(process.env.QIAOMU_COVER_DESIGN_APP_HTML)) {
    html = readFileSync(process.env.QIAOMU_COVER_DESIGN_APP_HTML, 'utf8');
  } else {
    const candidates = [
      path.join(HERE, 'app.html'),
      path.join(ROOT, 'dist', 'app.html'),
    ];
    for (const file of candidates) {
      if (existsSync(file)) {
        html = readFileSync(file, 'utf8');
        break;
      }
    }
  }
  if (!html) {
    throw new Error('MCP App bundle missing (expected dist/app.html). Run: npm run build');
  }
  if (!preview?.origin || !preview?.token) return html;
  const payload = JSON.stringify({ origin: preview.origin, token: preview.token }).replace(/</g, '\\u003c');
  const scriptTag = `<script>window.__QCOVER_PREVIEW__=${payload};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${scriptTag}</head>`);
  }
  return `${scriptTag}${html}`;
}

function buildResourceMeta(previewOrigin) {
  return {
    ui: {
      prefersBorder: false,
      csp: {
        resourceDomains: [
          previewOrigin,
          'https://radio.qiaomu.ai',
          'https://images.unsplash.com',
        ],
        connectDomains: [previewOrigin],
      },
    },
  };
}

export function listCoverPresets({ platform = '', query = '' } = {}) {
  const platFilter = String(platform || '').trim().toLowerCase();
  const q = String(query || '').trim().toLowerCase();

  let platforms = presets.platforms || [];
  if (platFilter) {
    const exact = platforms.filter((p) => p.id.toLowerCase() === platFilter);
    if (exact.length) platforms = exact;
  }

  let templates = [...(presets.templates || [])];
  if (q) {
    templates = templates.filter((t) => {
      const hay = `${t.id} ${t.zh} ${t.en} ${t.zhUse} ${t.enUse} ${(t.jobs || []).join(' ')} ${t.keep || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }
  if (platFilter) {
    templates.sort((a, b) => Number((b.fit || []).includes(platFilter)) - Number((a.fit || []).includes(platFilter)));
  }

  return {
    defaultPlatform: presets.defaultPlatform || 'xhs',
    platformCount: (presets.platforms || []).length,
    templateCount: (presets.templates || []).length,
    bundledFontCount: presets.bundledFontCount || 34,
    platforms,
    templates,
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: 'open_cover_design',
    title: '乔木封面设计',
    description:
      'Open the Qiaomu Cover Design studio in the Antigravity side pane or full page. Optionally initialize a new cover with title, subtitle, platform preset, template, or linked notePath.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: 'Optional cover headline text.' },
        subtitle: { type: 'string', description: 'Optional cover subtitle text.' },
        platform: { type: 'string', description: 'Optional platform preset ID (e.g. xhs, youtube, bilibili, wechat, x, vertical).' },
        template: { type: 'string', description: 'Optional template ID (e.g. folio, brush, keyword, regeng, bento, window).' },
        notePath: { type: 'string', description: 'Optional workspace .qcover or .md path to open or design from.' },
      },
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '乔木封面设计' },
          { type: 'global', title: '乔木封面设计' },
        ],
      },
    },
  },
  {
    name: 'cover_list_presets',
    title: 'List Qiaomu Cover Presets',
    description:
      'List all 46 cover templates, 12 platform aspect-ratio presets (dimensions, safe margins, platform avoid zones, size caps), and font library summary from src/original/.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        platform: { type: 'string', description: 'Optional platform preset ID to filter/sort fitting templates first.' },
        query: { type: 'string', description: 'Optional keyword to filter templates by name, job, or usage.' },
      },
    },
  },
  {
    name: 'cover_workspace',
    title: 'Qiaomu Cover Workspace',
    description: 'Inspect saved .qcover projects and files in the plugin workspace directory.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['inventory', 'info', 'list_files'] },
        path: { type: 'string', description: 'Optional relative folder path for list_files.' },
      },
    },
  },
  {
    name: 'host_rpc',
    title: 'Cover Design Host RPC',
    description: 'Internal bridge used by the Qiaomu Cover Design MCP App.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['method'],
      properties: {
        method: { type: 'string', enum: ALLOWED_RPC_METHODS },
        args: { type: 'array' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
];

export function createMcpRuntime(options = {}) {
  const pkg = readPackageMeta();
  const host = new CoverDesignHost({
    dataDir: options.dataDir ?? resolveDataDir(),
    notesDir: options.notesDir,
  });

  let previewPromise = options.preview === false ? null : startPreviewServer();
  const ensurePreview = async () => {
    if (!previewPromise) previewPromise = startPreviewServer();
    return previewPromise;
  };

  async function callTool(name, args = {}) {
    if (name === 'open_cover_design') {
      const payload = {
        title: typeof args.title === 'string' ? args.title.trim() : '',
        subtitle: typeof args.subtitle === 'string' ? args.subtitle.trim() : '',
        platform: typeof args.platform === 'string' ? args.platform.trim() : '',
        template: typeof args.template === 'string' ? args.template.trim() : '',
        notePath: typeof args.notePath === 'string' ? args.notePath.trim() : '',
      };
      const details = [payload.platform, payload.template, payload.title].filter(Boolean).join(', ');
      return {
        content: [
          {
            type: 'text',
            text: details ? `Opened 乔木封面设计 (${details}).` : 'Opened 乔木封面设计.',
          },
        ],
        structuredContent: payload,
      };
    }

    if (name === 'cover_list_presets') {
      const res = listCoverPresets(args);
      const summary = `Listed ${res.platforms.length} platform presets and ${res.templates.length} cover templates (${res.bundledFontCount} bundled fonts).`;
      return {
        content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(res, null, 2)}` }],
        structuredContent: res,
      };
    }

    if (name === 'cover_workspace') {
      const action = args.action;
      let result;
      if (action === 'inventory') result = await host.inventory();
      else if (action === 'info') result = await host.info();
      else if (action === 'list_files') result = await host.fileList({ path: args.path || '' });
      else throw new Error(`Unsupported workspace action: ${action}`);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }

    if (name === 'host_rpc') {
      const method = String(args.method || '');
      if (!ALLOWED_RPC_SET.has(method)) {
        return {
          content: [{ type: 'text', text: `Unknown host_rpc method: ${method}` }],
          structuredContent: { ok: false, error: `Unknown host_rpc method: ${method}` },
        };
      }
      const rpcArgs = Array.isArray(args.args) ? args.args : [];
      try {
        let effectiveArgs = rpcArgs;
        if ((method === 'fileWrite' || method === 'exportFile') && rpcArgs[0]?.uploadId) {
          const preview = await ensurePreview();
          const uploaded = preview?.consumeUpload?.(rpcArgs[0].uploadId);
          if (!uploaded) {
            throw new Error('Preview upload expired or missing');
          }
          effectiveArgs = [{ ...rpcArgs[0], uploadId: undefined, base64: uploaded.toString('base64') }, ...rpcArgs.slice(1)];
        }
        const value = await host[method](...effectiveArgs);

        if (method === 'request' && typeof value?.base64 === 'string') {
          const bytes = Buffer.from(value.base64, 'base64');
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const contentType = String(value.headers?.['content-type'] || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
            const previewUrl = preview.registerBytes(bytes, contentType, 'response.bin');
            return {
              content: [{ type: 'text', text: 'ok' }],
              structuredContent: {
                ok: true,
                value: {
                  status: value.status,
                  headers: value.headers,
                  previewUrl,
                },
              },
            };
          }
        }

        if (method === 'fileRead' && typeof value?.base64 === 'string') {
          const bytes = Buffer.from(value.base64, 'base64');
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const previewUrl = preview.registerBytes(bytes, mimeForPath(value.path), path.basename(value.path));
            return {
              content: [{ type: 'text', text: 'ok' }],
              structuredContent: {
                ok: true,
                value: {
                  path: value.path,
                  previewUrl,
                  etag: value.etag,
                  stat: value.stat,
                },
              },
            };
          }
        }

        if (method === 'folderImageData' && typeof value?.base64 === 'string') {
          const bytes = Buffer.from(value.base64, 'base64');
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const imagePath = effectiveArgs[0]?.image?.path || effectiveArgs[0]?.image?.name || 'image.png';
            const mime = effectiveArgs[0]?.image?.type || mimeForPath(imagePath);
            const previewUrl = preview.registerBytes(bytes, mime, path.basename(imagePath));
            return {
              content: [{ type: 'text', text: 'ok' }],
              structuredContent: {
                ok: true,
                value: { previewUrl },
              },
            };
          }
        }

        if (method === 'exportFile' && typeof value === 'string') {
          let previewUrl;
          if (typeof effectiveArgs[0]?.base64 === 'string') {
            const bytes = Buffer.from(effectiveArgs[0].base64, 'base64');
            const preview = await ensurePreview();
            previewUrl = preview.registerBytes(bytes, mimeForPath(value), path.basename(value));
          }
          return {
            content: [{ type: 'text', text: 'ok' }],
            structuredContent: {
              ok: true,
              value,
              ...(previewUrl ? { previewUrl } : {}),
            },
          };
        }

        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true, value },
        };
      } catch (e) {
        const msg = e?.message || String(e);
        return {
          content: [{ type: 'text', text: msg }],
          structuredContent: { ok: false, error: msg },
        };
      }
    }

    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;
    const ok = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
    const err = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

    try {
      if (method === 'initialize') {
        const reqVer = params?.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(reqVer) ? reqVer : SUPPORTED_VERSIONS[0];
        return ok({
          protocolVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'qiaomu-cover-design-agy', version: pkg.version || '0.1.0' },
        });
      }
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }
      if (method === 'ping') return ok({});
      if (method === 'tools/list') return ok({ tools: TOOL_DEFINITIONS });
      if (method === 'tools/call') {
        try {
          return ok(await callTool(params?.name, params?.arguments || {}));
        } catch (e) {
          if (e.code) return err(e.code, e.message);
          return ok({ isError: true, content: [{ type: 'text', text: e?.message || String(e) }] });
        }
      }
      if (method === 'resources/list') {
        const preview = await ensurePreview();
        return ok({
          resources: [
            {
              uri: APP_URI,
              name: '乔木封面设计',
              description: 'Interactive cover design studio with 46 templates, 12 platform presets, 34 bundled fonts, and freeform Fabric canvas.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: buildResourceMeta(preview.origin),
            },
          ],
        });
      }
      if (method === 'resources/read') {
        if (params?.uri !== APP_URI) return err(-32002, `Resource not found: ${params?.uri}`);
        const preview = await ensurePreview();
        return ok({
          contents: [
            {
              uri: APP_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: readAppHtml(preview),
              _meta: buildResourceMeta(preview.origin),
            },
          ],
        });
      }
      return err(-32601, `Method not found: ${method}`);
    } catch (e) {
      return err(-32603, e?.message || String(e));
    }
  }

  async function close() {
    host.dispose();
    if (previewPromise) {
      const preview = await previewPromise.catch(() => null);
      await preview?.close();
      previewPromise = null;
    }
  }

  return { host, handleMessage, ensurePreview, close };
}

async function main() {
  const runtime = createMcpRuntime();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => {
    if (obj) process.stdout.write(JSON.stringify(obj) + '\n');
  };

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    send(await runtime.handleMessage(msg));
  });

  const shutdown = async () => {
    await runtime.close().catch(() => {});
    process.exit(0);
  };
  rl.on('close', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    process.stderr.write(`[qiaomu-cover-design-agy] fatal: ${e?.stack || e?.message || e}\n`);
    process.exit(1);
  });
}
