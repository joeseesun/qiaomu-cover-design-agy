import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));

// 1. Extract template & platform preset metadata from src/original/ at build time
//    so dist/mcp-server.mjs has zero runtime dependency on fabric/jsdom.
const presetExtractor = await build({
  stdin: {
    contents: `
      import { JSDOM } from 'jsdom';
      import { setEnv } from 'fabric';
      const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
      setEnv({
        document: dom.window.document,
        window: dom.window,
        isTouchSupported: false,
        WebGLProbe: { queryWebGL() {}, isSupported: () => false },
        dispose() {},
        copyPasteData: {},
      });
      const { TEMPLATES } = await import('./src/original/templates.ts');
      const { PLATFORMS, DEFAULT_PLATFORM, GROUPS } = await import('./src/original/platforms.ts');
      const { CONTRACTS, JOB_ZH } = await import('./src/original/contracts.ts');
      const { BUNDLED_FONTS } = await import('./src/original/fontmanifest.ts');
      const HIDDEN = new Set(['impact', 'neon', 'cinema', 'quote', 'compare', 'ticker']);
      const payload = {
        defaultPlatform: DEFAULT_PLATFORM,
        groups: GROUPS,
        platforms: PLATFORMS,
        bundledFontCount: BUNDLED_FONTS.length,
        jobs: JOB_ZH,
        templates: TEMPLATES.map((t) => {
          const c = CONTRACTS[t.id];
          return {
            id: t.id,
            zh: t.zh,
            en: t.en,
            fit: t.fit,
            zhUse: t.zhUse,
            enUse: t.enUse,
            photo: Boolean(t.photo),
            visibleInGallery: !HIDDEN.has(t.id),
            ...(c ? { jobs: c.jobs, titleRange: c.title, keep: c.keep, tone: c.tone } : {}),
          };
        }),
      };
      dom.window.close();
      process.stdout.write(JSON.stringify(payload, null, 2) + '\\n');
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  packages: 'external',
});

const presetsJson = execFileSync(process.execPath, ['--input-type=module'], {
  cwd: ROOT,
  input: presetExtractor.outputFiles[0].text,
  encoding: 'utf8',
  maxBuffer: 10 * 1024 * 1024,
});
await writeFile(path.join(ROOT, 'src/agy/presets.generated.json'), presetsJson, 'utf8');

await mkdir(DIST, { recursive: true });

// 2. Bundle self-contained MCP server (only node:* externals)
await build({
  entryPoints: [path.join(ROOT, 'src/agy/mcp-server.mjs')],
  outfile: path.join(DIST, 'mcp-server.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['node:*'],
  legalComments: 'eof',
});

// 3. Bundle single-file MCP App HTML
const appBundle = await build({
  entryPoints: [path.join(ROOT, 'src/agy/app-entry.jsx')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  minify: true,
  loader: { '.css': 'text', '.gz': 'binary', '.svg': 'text' },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  legalComments: 'eof',
});

const safeScript = appBundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>乔木封面设计 · Qiaomu Cover Design</title>
</head>
<body>
<div id="app"></div>
<script>${safeScript}</script>
</body>
</html>
`;

await writeFile(path.join(DIST, 'app.html'), html, 'utf8');
console.log(
  `Built ${pkg.name}@${pkg.version} -> dist/mcp-server.mjs + dist/app.html (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB)`,
);
