#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/agy/mcp-server.mjs
import { createServer } from "node:http";
import { randomBytes, randomUUID as randomUUID4, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path4 from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

// src/host.js
import path3 from "node:path";
import { createHash as createHash3 } from "node:crypto";
import { homedir as homedir2 } from "node:os";

// src/storage.js
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
var StateStore = class {
  constructor(directory) {
    this.file = path.join(directory, "state.json");
    this.queue = Promise.resolve();
  }
  async load() {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8"));
      if (!Number.isSafeInteger(raw.revision) || raw.revision < 0 || !raw.data || typeof raw.data !== "object" || Array.isArray(raw.data))
        throw Error("Invalid saved data");
      return raw;
    } catch (e) {
      if (e.code === "ENOENT") return { revision: 0, data: {} };
      throw Error("Saved data could not be read. Original file preserved.", {
        cause: e
      });
    }
  }
  save(input) {
    const task = this.queue.catch(() => {
    }).then(async () => {
      if (!input || !Number.isSafeInteger(input.revision) || !input.data || typeof input.data !== "object" || Array.isArray(input.data))
        throw Error("Invalid state");
      const current = await this.load();
      if (input.revision !== current.revision)
        throw Error(
          "Another window saved changes. Reopen this panel before saving."
        );
      const next = { revision: current.revision + 1, data: input.data };
      const text = JSON.stringify(next);
      if (Buffer.byteLength(text) > 8 * 1024 * 1024)
        throw Error(
          "Saved project exceeds 8 MB. Export it as a file instead."
        );
      await mkdir(path.dirname(this.file), { recursive: true, mode: 448 });
      const temp = this.file + "." + randomUUID() + ".tmp";
      await writeFile(temp, text, { mode: 384 });
      await rename(temp, this.file);
      return next;
    });
    this.queue = task;
    return task;
  }
};

// src/workspace-store.js
import { mkdir as mkdir2, readdir, lstat, readFile as readFile2, writeFile as writeFile2, rename as rename2, unlink, realpath, open, link } from "node:fs/promises";
import path2 from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID as randomUUID2 } from "node:crypto";
var LIMIT = 64 * 1024 * 1024;
var digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
var CoverWorkspace = class {
  constructor(root) {
    this.root = path2.resolve(root);
    this.lane = Promise.resolve();
    this.ready = mkdir2(this.root, { recursive: true, mode: 448 }).then(() => realpath(this.root)).then((value) => this.root = value);
  }
  async resolve(relative) {
    await this.ready;
    if (typeof relative !== "string" || relative.includes("\0") || path2.isAbsolute(relative) || relative.split(/[\\/]/).some((p) => p === ".." || p.startsWith("."))) throw Error("Choose a relative path within the cover workspace");
    const target = path2.resolve(this.root, relative);
    if (target !== this.root && !target.startsWith(this.root + path2.sep)) throw Error("Path outside workspace");
    let current = this.root;
    for (const part of path2.relative(this.root, target).split(path2.sep).filter(Boolean)) {
      current = path2.join(current, part);
      try {
        if ((await lstat(current)).isSymbolicLink()) throw Error("Symbolic links are not followed");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    return target;
  }
  serial(fn) {
    const task = this.lane.catch(() => {
    }).then(fn);
    this.lane = task;
    return task;
  }
  async stat(relative) {
    try {
      const stat = await lstat(await this.resolve(relative));
      return { type: stat.isDirectory() ? "folder" : "file", size: stat.size, mtime: stat.mtimeMs, ctime: stat.birthtimeMs };
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async list(relative = "") {
    const folder = await this.resolve(relative);
    const out = { files: [], folders: [] };
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const name = [relative, entry.name].filter(Boolean).join("/");
      if (entry.isDirectory()) out.folders.push(name);
      else if (entry.isFile()) out.files.push(name);
    }
    return out;
  }
  async inventory() {
    const files = [], folders = [];
    const visit = async (dir, depth) => {
      if (depth > 24) throw Error("Workspace nesting limit exceeded");
      const entries = await this.list(dir);
      for (const folder of entries.folders) {
        folders.push({ path: folder, stat: await this.stat(folder) });
        await visit(folder, depth + 1);
      }
      for (const file of entries.files) {
        if (files.length >= 2e4) throw Error("Workspace exceeds 20000 files");
        files.push({ path: file, stat: await this.stat(file) });
      }
    };
    await visit("", 0);
    return { root: this.root, files, folders };
  }
  async read(relative, binary = false) {
    const file = await this.resolve(relative), stat = await lstat(file);
    if (!stat.isFile() || stat.size > LIMIT) throw Error("File exceeds 64 MB or is not a regular file");
    const bytes = await readFile2(file);
    return { path: relative, ...binary ? { base64: bytes.toString("base64") } : { text: bytes.toString("utf8") }, etag: digest(bytes), stat: await this.stat(relative) };
  }
  write(request) {
    return this.serial(async () => {
      const { path: relative, etag, expected, exclusive = false } = request;
      const file = await this.resolve(relative);
      let bytes;
      if (typeof request.text === "string") bytes = Buffer.from(request.text);
      else if (typeof request.base64 === "string" && request.base64.length <= 90 * 1024 * 1024 && /^[A-Za-z0-9+/]*={0,2}$/.test(request.base64)) bytes = Buffer.from(request.base64, "base64");
      else throw Error("Invalid file data");
      if (bytes.length > LIMIT) throw Error("File exceeds 64 MB");
      let current;
      try {
        current = await readFile2(file);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (exclusive && current) throw Error("File already exists");
      if (etag !== void 0 && (current ? digest(current) : null) !== etag) throw Error("File changed in another editor");
      if (expected !== void 0 && current?.toString("utf8") !== expected) throw Error("File changed in another editor");
      await mkdir2(path2.dirname(file), { recursive: true, mode: 448 });
      await this.resolve(relative);
      const temp = path2.join(path2.dirname(file), ".qcover-" + randomUUID2());
      try {
        await writeFile2(temp, bytes, { flag: "wx", mode: 384 });
        if (exclusive) {
          await link(temp, file);
          await unlink(temp);
        } else await rename2(temp, file);
      } finally {
        await unlink(temp).catch(() => {
        });
      }
      return { path: relative, etag: digest(bytes), stat: await this.stat(relative) };
    });
  }
  mkdir(relative) {
    return this.serial(async () => {
      await mkdir2(await this.resolve(relative), { recursive: true, mode: 448 });
      return { path: relative, stat: await this.stat(relative) };
    });
  }
  rename(request) {
    return this.serial(async () => {
      const from = await this.resolve(request.path), to = await this.resolve(request.to);
      if (from === to) return { path: request.to, stat: await this.stat(request.to) };
      try {
        await lstat(to);
        throw Error("Destination already exists");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (request.etag !== void 0) {
        const current = await this.read(request.path);
        if (current.etag !== request.etag) throw Error("File changed before rename");
      }
      await mkdir2(path2.dirname(to), { recursive: true, mode: 448 });
      await this.resolve(request.to);
      if ((await lstat(from)).isFile()) {
        await link(from, to);
        try {
          await unlink(from);
        } catch (error) {
          await unlink(to).catch(() => {
          });
          throw error;
        }
      } else await rename2(from, to);
      return { path: request.to, stat: await this.stat(request.to) };
    });
  }
  trash(relative) {
    return this.serial(async () => {
      if (!relative) throw Error("Cannot remove workspace root");
      const source = await this.resolve(relative);
      const trash = path2.join(this.root, ".trash");
      await mkdir2(trash, { recursive: true, mode: 448 });
      if ((await lstat(trash)).isSymbolicLink()) throw Error("Invalid recovery directory");
      const target = path2.join(trash, Date.now() + "-" + randomUUID2() + "-" + path2.basename(source));
      await rename2(source, target);
      return { recoveryPath: target };
    });
  }
};
async function writeSystemFile(directory, filename, base64) {
  if (typeof directory === "string" && (directory === "~" || /^~[\\/]/.test(directory))) directory = path2.join(homedir(), directory.slice(2));
  if (typeof directory !== "string" || !path2.isAbsolute(directory) || typeof filename !== "string" || filename !== path2.basename(filename) || !filename || filename.startsWith(".")) throw Error("Choose an absolute directory and a filename");
  if (typeof base64 !== "string" || base64.length > 90 * 1024 * 1024) throw Error("Export exceeds limit");
  const data = Buffer.from(base64, "base64");
  if (data.length > LIMIT) throw Error("Export exceeds 64 MB");
  await mkdir2(directory, { recursive: true });
  const root = await realpath(directory), ext = path2.extname(filename), stem = path2.basename(filename, ext);
  for (let i = 0; i < 1e3; i++) {
    const target = path2.join(root, stem + (i ? " " + i : "") + ext);
    try {
      await writeFile2(target, data, { flag: "wx", mode: 384 });
      return target;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw Error("Too many duplicate export filenames");
}

// src/secure-settings.js
import { createHash as createHash2 } from "node:crypto";
var SecureSettings = class {
  constructor(store, credentials) {
    this.store = store;
    this.credentials = credentials;
    this.lane = Promise.resolve();
  }
  async transform(settings, restore = false) {
    const output = structuredClone(settings || {}), ai = output.ai;
    if (!ai) return output;
    const entries = [["active", ai], ...(ai.chats || []).map((p) => ["chat-" + p.id, p.snap]), ...(ai.images || []).map((p) => ["image-" + p.id, p.snap])];
    for (const [name, snap] of entries) {
      if (!snap) continue;
      for (const field of ["apiKey", "imageKey"]) {
        if (typeof snap[field] !== "string") continue;
        if (field === "apiKey" && snap.preset === "chatgpt") continue;
        const value = snap[field];
        if (restore) {
          if (value.startsWith("credential:")) snap[field] = await this.credentials.get(value.slice(11));
        } else if (value) {
          const id = "provider-" + createHash2("sha256").update(name + "-" + field + "-" + value).digest("hex").slice(0, 32);
          await this.credentials.set(id, value);
          snap[field] = "credential:" + id;
        }
      }
    }
    return output;
  }
  async load() {
    const saved = await this.store.load();
    const settings = await this.transform(saved.data.settings, true);
    const ids = /* @__PURE__ */ new Set([settings.unsplashSecret, "qiaomu-cover-design-oauth-host"]);
    for (const snap of [settings.ai, ...(settings.ai?.chats || []).map((p) => p.snap)]) if (snap?.preset === "chatgpt" && snap.apiKey) ids.add(snap.apiKey);
    const secrets = {};
    for (const id of ids) if (id) secrets[id] = await this.credentials.get(id);
    return { ...saved, data: { ...saved.data, settings }, secrets };
  }
  save(request) {
    const task = this.lane.catch(() => {
    }).then(async () => {
      const current = await this.store.load();
      if (request.revision !== current.revision) throw Error("Another window saved changes. Reopen the panel.");
      const settings = await this.transform(request.data?.settings);
      const result = await this.store.save({ revision: request.revision, data: { settings, workspace: { openFiles: Array.isArray(request.data?.workspace?.openFiles) ? request.data.workspace.openFiles.filter((p) => typeof p === "string").slice(0, 30) : [], activeFile: typeof request.data?.workspace?.activeFile === "string" ? request.data.workspace.activeFile : "" } } });
      return { revision: result.revision };
    });
    this.lane = task;
    return task;
  }
};

// src/host-services/jobs.ts
import { randomUUID as randomUUID3 } from "node:crypto";

// src/host-services/oauth-loopback.ts
import { createRequire } from "node:module";
var getRuntimeRequire = () => createRequire(import.meta.url);
var t = (key) => ({ complete: "Connected. You can return to Qiaomu Cover.", failed: "Account connection failed" })[key] || key;
async function listenOAuth(state, signal, tokenDance = false) {
  const require2 = getRuntimeRequire();
  if (!require2) throw new Error(t("desktop"));
  const http = require2("node:http");
  signal.throwIfAborted();
  let resolve, reject;
  const result = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  void result.catch(() => {
  });
  let redirect = "", settled = false;
  const close = () => {
    server?.close();
    server?.closeAllConnections();
    signal.removeEventListener("abort", abort);
  };
  const fail = (error) => {
    if (!settled) {
      settled = true;
      reject(error);
    }
    close();
  };
  const abort = () => fail(signal.reason);
  const server = http.createServer((req, res) => {
    const invalid = () => {
      res.writeHead(400, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Invalid callback");
    };
    if (!redirect) {
      invalid();
      return;
    }
    const expected = new URL(redirect);
    let url;
    try {
      url = new URL(req.url ?? "/", expected.origin);
    } catch {
      invalid();
      return;
    }
    if (req.method !== "GET" || req.headers.host !== expected.host || url.origin !== expected.origin || url.pathname !== expected.pathname || url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== state || settled) {
      invalid();
      return;
    }
    settled = true;
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'" });
    res.end(t("complete"));
    res.once("finish", close);
    if (url.searchParams.has("error") || url.searchParams.getAll("code").length !== 1) reject(new Error(t("failed")));
    else resolve(url);
  });
  await new Promise((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", rej);
      res();
    });
  }).catch((error) => {
    fail(error);
    throw error;
  });
  const port = server.address().port;
  redirect = `http://127.0.0.1:${port}/auth/callback${tokenDance ? `?state=${encodeURIComponent(state)}` : ""}`;
  server.on("error", fail);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  return { redirect, result, close };
}

// src/host-services/codex.ts
var codex_exports = {};
__export(codex_exports, {
  cancelCodexLogins: () => cancelCodexLogins,
  codexAccount: () => codexAccount,
  codexImage: () => codexImage,
  codexModels: () => codexModels,
  codexText: () => codexText,
  detectCodex: () => detectCodex,
  findCodex: () => findCodex,
  shutdownCodex: () => shutdownCodex,
  startCodexLogin: () => startCodexLogin,
  warmCodex: () => warmCodex
});
import { createRequire as createRequire2 } from "node:module";
var hostRequire = createRequire2(import.meta.url);
var nodeRequire = () => hostRequire;
function findCodex(custom) {
  const req = nodeRequire();
  const fs = req("fs");
  const os = req("os");
  const path5 = req("path");
  const home = os.homedir();
  const expand = (p) => p.replace(/^~(?=\/|\\|$)/, home);
  const candidates = [custom.trim() && expand(custom.trim()), path5.join(home, ".local/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex", path5.join(home, ".codex/bin/codex"), path5.join(home, ".npm-global/bin/codex"), path5.join(home, ".bun/bin/codex")].filter((x) => !!x);
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {
    }
  }
  try {
    const cp = req("child_process");
    const out = cp.execFileSync(process.env.SHELL || "/bin/zsh", ["-lc", "command -v codex"], { encoding: "utf8", timeout: 5e3 }).trim().split("\n").pop() ?? "";
    if (out && fs.existsSync(out)) return out;
  } catch {
  }
  throw new Error("codex-missing");
}
var Rpc = class {
  child;
  nextId = 1;
  buffer = "";
  err = "";
  closed = false;
  pending = /* @__PURE__ */ new Map();
  notes = /* @__PURE__ */ new Set();
  closers = /* @__PURE__ */ new Set();
  listen(fn) {
    this.notes.add(fn);
    return () => this.notes.delete(fn);
  }
  whenClosed(fn) {
    this.closers.add(fn);
    return () => this.closers.delete(fn);
  }
  constructor(bin, cwd) {
    const cp = nodeRequire()("child_process");
    this.child = cp.spawn(bin, ["app-server", "--listen", "stdio://"], { cwd, stdio: ["pipe", "pipe", "pipe"], env: process.env });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) this.handle(line);
    });
    this.child.stderr.on("data", (c) => {
      this.err = (this.err + c.toString()).slice(-600);
    });
    this.child.on("error", (e) => this.fail(new Error(`cannot start codex: ${e.message}`)));
    this.child.on("exit", (code) => this.fail(new Error(`codex exited (${code})${this.err ? `: ${this.err.trim()}` : ""}`)));
  }
  fail(e) {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    for (const f of [...this.closers]) f(e);
  }
  write(m) {
    if (!this.closed) this.child.stdin.write(`${JSON.stringify(m)}
`);
  }
  handle(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== void 0 && !msg.method && (msg.result !== void 0 || msg.error)) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || "codex request failed"));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method && msg.id !== void 0) {
      this.write({ id: msg.id, error: { code: -32601, message: "not supported" } });
      return;
    }
    if (msg.method) for (const f of [...this.notes]) f(msg.method, msg.params ?? {});
  }
  request(method, params, ms = 3e4) {
    if (this.closed) return Promise.reject(new Error("codex is not running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, ms);
      this.pending.set(id, { resolve: (v) => resolve(v), reject, timer });
      this.write({ id, method, params });
    });
  }
  notify(method) {
    this.write({ method, params: {} });
  }
  stop() {
    this.closed = true;
    try {
      this.child.kill("SIGTERM");
    } catch {
    }
  }
};
var IDLE_MS = 10 * 60 * 1e3;
var shared;
function session(bin) {
  if (shared && (shared.rpc.closed || shared.bin !== bin)) shutdownCodex();
  if (shared) return shared;
  const os = nodeRequire()("os");
  const rpc = new Rpc(bin, os.tmpdir());
  const ready = (async () => {
    await rpc.request("initialize", { clientInfo: { name: "qiaomu_cover_design", title: "Qiaomu Design", version: "0.2.4" } }, 2e4);
    rpc.notify("initialized");
  })();
  const entry = { bin, rpc, ready, busy: 0 };
  ready.catch(() => {
    if (shared === entry) shutdownCodex();
  });
  shared = entry;
  return entry;
}
function shutdownCodex() {
  if (shared) {
    clearTimeout(shared.idle);
    shared.rpc.stop();
    shared = void 0;
  }
}
function warmCodex(bin) {
  try {
    void session(bin).ready.catch(() => void 0);
  } catch {
  }
}
async function runTurn(o, instructions, text, cwd, write, references = []) {
  const sess = session(o.bin);
  const { rpc } = sess;
  clearTimeout(sess.idle);
  sess.busy++;
  const items = [];
  let error;
  let threadId = "";
  let offClose;
  let finish;
  const done = new Promise((res, rej) => {
    finish = res;
    offClose = rpc.whenClosed(rej);
  });
  const offNote = rpc.listen((method, params) => {
    if (!threadId || params.threadId !== threadId) return;
    if (method === "item/completed") items.push(params.item ?? {});
    else if (method === "turn/completed") finish();
    else if (method === "error" && params.error) error = params.error.message ?? JSON.stringify(params.error);
  });
  const ms = Math.max(30, o.timeoutSec ?? 300) * 1e3;
  const timer = setTimeout(() => finish("timeout"), ms);
  try {
    await sess.ready;
    const thread = await rpc.request("thread/start", { cwd, approvalPolicy: "never", sandbox: write ? "workspace-write" : "read-only", ephemeral: true, serviceName: "qiaomu_cover_design", ...o.model ? { model: o.model } : {}, developerInstructions: instructions });
    threadId = thread.thread?.id ?? "";
    if (!threadId) throw new Error("codex did not return a thread id");
    await rpc.request("turn/start", { threadId, cwd, approvalPolicy: "never", sandboxPolicy: write ? { type: "workspaceWrite", writableRoots: [cwd], networkAccess: false } : { type: "readOnly" }, ...o.model ? { model: o.model } : {}, input: [{ type: "text", text, text_elements: [] }, ...references.map((url) => ({ type: "image", url }))] });
    if (await done === "timeout") throw new Error(`codex timed out after ${ms / 1e3}s`);
  } finally {
    clearTimeout(timer);
    offNote();
    offClose?.();
    if (--sess.busy <= 0 && shared === sess) sess.idle = setTimeout(shutdownCodex, IDLE_MS);
  }
  return { items, error };
}
var PLAN_GUARD = "\n\n\u4F60\u662F\u7EAF\u6587\u672C\u52A9\u624B\uFF1A\u4E0D\u8981\u8FD0\u884C\u547D\u4EE4\u3001\u8BFB\u5199\u6587\u4EF6\u6216\u8054\u7F51\uFF0C\u76F4\u63A5\u6309\u4E0A\u9762\u7684\u683C\u5F0F\u56DE\u7B54\u3002";
async function codexText(o, system, user) {
  const os = nodeRequire()("os");
  const { items, error } = await runTurn(o, system + PLAN_GUARD, user, os.tmpdir(), false);
  const reply = [...items].reverse().find((i) => i.type === "agentMessage" && i.text)?.text;
  if (!reply) throw new Error(error || "empty-reply");
  return reply;
}
var RELAY = "You are an image-generation relay. Call the built-in image generation tool exactly once for the user's request, then reply with one short sentence. Do not run shell commands, write code, browse, or ask questions.";
async function codexImage(o, prompt, references = []) {
  const req = nodeRequire();
  const fs = req("fs");
  const os = req("os");
  const path5 = req("path");
  const dir = await fs.promises.mkdtemp(path5.join(os.tmpdir(), "qc-codex-"));
  try {
    const { items, error } = await runTurn({ ...o, timeoutSec: o.timeoutSec ?? 600 }, RELAY, `${references.length ? "Edit the provided reference image(s) according to this instruction" : "Generate this image"}:
${prompt}`, dir, true, references);
    const img = items.find((i) => i.type === "imageGeneration");
    if (img?.failure) throw new Error(img.failure.message || "image generation failed");
    let buf;
    if (typeof img?.savedPath === "string" && img.savedPath) {
      let p = img.savedPath.replace(/^file:\/\//, "");
      try {
        p = decodeURIComponent(p);
      } catch {
      }
      try {
        buf = await fs.promises.readFile(p);
      } catch {
      }
    }
    if (!buf && typeof img?.result === "string" && img.result) buf = Buffer.from(img.result.replace(/^data:[^;]+;base64,/, ""), "base64");
    if (!buf) throw new Error(error || items.find((i) => i.type === "agentMessage")?.text || "empty-image");
    const type = buf[0] === 255 ? "image/jpeg" : buf.toString("ascii", 8, 12) === "WEBP" ? "image/webp" : "image/png";
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), type };
  } finally {
    void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => void 0);
  }
}
async function detectCodex(custom) {
  const path5 = findCodex(custom);
  const cp = nodeRequire()("child_process");
  const version = await new Promise((resolve) => {
    cp.execFile(path5, ["--version"], { timeout: 6e3 }, (err, out) => resolve(err ? void 0 : String(out).trim().replace(/^codex(-cli)?\s*/i, "")));
  });
  return { path: path5, version };
}
async function accountRequest(custom, method, params) {
  const sess = session(findCodex(custom));
  clearTimeout(sess.idle);
  sess.busy++;
  try {
    await sess.ready;
    return await sess.rpc.request(method, params);
  } finally {
    if (--sess.busy <= 0 && shared === sess) sess.idle = setTimeout(shutdownCodex, IDLE_MS);
  }
}
async function codexAccount(custom) {
  const reply = await accountRequest(custom, "account/read", { refreshToken: false });
  const account = reply.account;
  return { signedIn: !!account, label: account?.type === "chatgpt" ? account.email || "ChatGPT" : account?.type === "apiKey" ? "API key" : "" };
}
async function codexModels(custom) {
  const reply = await accountRequest(custom, "model/list", { limit: 100 });
  return (reply.data ?? []).filter((m) => !m.hidden).map((m) => ({ id: m.model, name: m.displayName }));
}
var loginCancels = /* @__PURE__ */ new Set();
function cancelCodexLogins() {
  for (const cancel of loginCancels) cancel();
}
async function startCodexLogin(custom) {
  const os = nodeRequire()("os");
  const rpc = new Rpc(findCodex(custom), os.tmpdir());
  let loginId = "";
  let settled = false;
  let timer;
  let resolve;
  let reject;
  const result = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  void result.catch(() => void 0);
  const clean = () => {
    clearTimeout(timer);
    offNote();
    offClose();
    loginCancels.delete(cancel);
    rpc.stop();
  };
  const finish = (error) => {
    if (settled) return;
    settled = true;
    clean();
    if (error) reject(new Error(error));
    else resolve();
  };
  const cancel = () => {
    if (settled) return;
    if (loginId) void rpc.request("account/login/cancel", { loginId }, 1e3).catch(() => void 0);
    finish("login-cancelled");
  };
  const offNote = rpc.listen((method, params) => {
    if (method === "account/login/completed" && params.loginId === loginId) finish(params.success ? void 0 : "login-failed");
  });
  const offClose = rpc.whenClosed(() => finish("login-process-closed"));
  loginCancels.add(cancel);
  try {
    await rpc.request("initialize", { clientInfo: { name: "qiaomu_cover_design", title: "Qiaomu Cover Design", version: "0.2.1" } });
    rpc.notify("initialized");
    const started = await rpc.request("account/login/start", { type: "chatgpt" });
    loginId = String(started.loginId ?? "");
    const url = String(started.authUrl ?? "");
    if (!loginId || !url.startsWith("https://auth.openai.com/")) throw new Error("login-invalid-url");
    timer = setTimeout(() => finish("login-timeout"), 5 * 6e4);
    return { url, result, cancel };
  } catch (error) {
    finish("login-failed");
    throw error;
  }
}

// src/host-services/jobs.ts
var NativeJobs = class {
  jobs = /* @__PURE__ */ new Map();
  add(promise, cancel) {
    if (this.jobs.size >= 20) throw Error("Too many pending operations");
    const id = randomUUID3();
    const job = { state: "pending", cancel };
    this.jobs.set(id, job);
    const timer = setTimeout(() => {
      cancel();
      this.jobs.delete(id);
    }, 11 * 6e4);
    timer.unref?.();
    job.timer = timer;
    promise.then((value) => {
      job.state = "done";
      job.value = value;
    }, (error) => {
      job.state = "error";
      job.error = error?.message || "Operation failed";
    });
    return id;
  }
  poll(id) {
    const job = this.jobs.get(id);
    if (!job) throw Error("Operation expired");
    if (job.state === "pending") return { state: "pending" };
    clearTimeout(job.timer);
    this.jobs.delete(id);
    return { state: job.state, value: job.value, error: job.error };
  }
  cancel(id) {
    const job = this.jobs.get(id);
    if (job) {
      clearTimeout(job.timer);
      job.cancel();
      this.jobs.delete(id);
    }
    return null;
  }
  async oauth(request) {
    if (this.jobs.size >= 20) throw Error("Too many pending operations");
    if (typeof request.state !== "string" || request.state.length > 200 || !request.state) throw Error("Invalid OAuth state");
    const controller = new AbortController();
    const listener = await listenOAuth(request.state, controller.signal, !!request.tokenDance);
    const id = this.add(listener.result.then((url) => url.href), () => {
      controller.abort();
      listener.close();
    });
    return { id, redirect: listener.redirect };
  }
  async login(request) {
    if (this.jobs.size >= 20) throw Error("Too many pending operations");
    const login = await startCodexLogin(String(request.bin || ""));
    const id = this.add(login.result, () => login.cancel());
    return { id, url: login.url };
  }
  async call(request) {
    const { method, args = [] } = request;
    const allowed = ["detectCodex", "codexAccount", "codexModels", "codexText", "codexImage", "warmCodex", "shutdownCodex"];
    if (!allowed.includes(method) || !Array.isArray(args)) throw Error("Unknown Codex operation");
    if (["codexText", "codexImage"].includes(method)) args[0] = { ...args[0], bin: findCodex(String(args[0]?.bin || "")) };
    if (method === "warmCodex") args[0] = findCodex(String(args[0] || ""));
    const result = await codex_exports[method](...args);
    if (method === "codexImage") return { base64: Buffer.from(result.data).toString("base64"), type: result.type };
    return result ?? null;
  }
  dispose() {
    for (const id of this.jobs.keys()) this.cancel(id);
    cancelCodexLogins();
    shutdownCodex();
  }
};

// src/host-services/gallery-folders.ts
async function runtime() {
  const req = typeof window === "undefined" ? void 0 : window.require;
  if (req) return { fs: req("fs"), path: req("path") };
  return { fs: await import("node:fs"), path: await import("node:path") };
}
var types = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
async function folderImages(folder) {
  const { fs: module, path: path5 } = await runtime(), fs = module.promises;
  if (!path5.isAbsolute(folder)) throw Error("Choose an absolute folder");
  const dir = await fs.realpath(folder), entries = await fs.readdir(dir, { withFileTypes: true }), out = [];
  for (const e of entries) {
    const type = types[path5.extname(e.name).toLowerCase()];
    if (!e.isFile() || !type) continue;
    const file = path5.join(dir, e.name), stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 30 * 1024 * 1024 || !stat.size) continue;
    out.push({ name: e.name, path: file, type, size: stat.size, modified: stat.mtimeMs });
  }
  return out.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
}
async function folderImageData(folder, image) {
  const { fs: module, path: path5 } = await runtime(), fs = module.promises;
  const dir = await fs.realpath(folder), file = path5.resolve(image.path);
  if (path5.dirname(file) !== dir || !types[path5.extname(file).toLowerCase()]) throw Error("Image outside folder");
  const handle = await fs.open(file, module.constants.O_RDONLY | module.constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > 30 * 1024 * 1024) throw Error("Image too large");
    const data = await handle.readFile();
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  } finally {
    await handle.close();
  }
}

// src/host-services/magpie.ts
import { createRequire as createRequire3 } from "node:module";
var getRuntimeRequire2 = () => createRequire3(import.meta.url);
var accountObject = (value) => value && typeof value === "object" ? value : {};
var MAGPIE_BASE = "http://127.0.0.1:3425/v1";
async function magpieAddress() {
  const require2 = getRuntimeRequire2();
  if (!require2) return MAGPIE_BASE;
  try {
    const fs = require2("node:fs/promises");
    const os = require2("node:os");
    const path5 = require2("node:path");
    const runtime2 = require2("node:process");
    const root = runtime2.env.XDG_CONFIG_HOME || path5.join(os.homedir(), ".config");
    const config = accountObject(JSON.parse(await fs.readFile(path5.join(root, "magpie", "settings.json"), "utf8")));
    if (typeof config.port === "number" && Number.isInteger(config.port) && config.port > 0 && config.port < 65536) return `http://127.0.0.1:${config.port}/v1`;
  } catch {
  }
  return MAGPIE_BASE;
}

// src/platform-credentials.js
import { spawn } from "node:child_process";
var WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
try {
 Add-Type -AssemblyName System.Security
 $request=[Console]::In.ReadToEnd() | ConvertFrom-Json
 if ($request.id -notmatch '^[a-z0-9-]{1,100}$') {throw 'Invalid credential identifier'}
 $directory=Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Qiaomu/Antigravity/CoverDesign/Credentials'
 $path=Join-Path $directory ($request.id+'.bin')
 if ($request.operation -eq 'get') {
  if (Test-Path -LiteralPath $path) {
   $encrypted=[IO.File]::ReadAllBytes($path)
   $plain=[Security.Cryptography.ProtectedData]::Unprotect($encrypted,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
   [Console]::Out.Write([Convert]::ToBase64String($plain))
  }
 } elseif ($request.operation -eq 'set') {
  if ($request.value -eq '') {if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path -Force}} else {
   [IO.Directory]::CreateDirectory($directory) | Out-Null
   $plain=[Text.Encoding]::UTF8.GetBytes($request.value)
   $encrypted=[Security.Cryptography.ProtectedData]::Protect($plain,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
   $temp=$path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
   [IO.File]::WriteAllBytes($temp,$encrypted)
   Move-Item -LiteralPath $temp -Destination $path -Force
  }
 } else {throw 'Invalid operation'}
 exit 0
} catch {exit 1}
`;
function executeCredentialCommand(command, args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let output = "";
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(Error(message));
    };
    const timer = setTimeout(() => fail("Credential operation timed out"), 15e3);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.length > 65536) fail("Credential response exceeds limit");
    });
    child.stderr.resume();
    child.once("error", () => fail("System credential storage is unavailable"));
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output });
    });
    child.stdin.on("error", () => {
    });
    child.stdin.end(input);
  });
}
function platformCredentials(platform, execute = executeCredentialCommand) {
  const service = "ai.qiaomu.cover.agy";
  if (platform === "win32") return {
    async get(id) {
      const r = await execute("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64")], JSON.stringify({ operation: "get", id }));
      if (r.code !== 0) throw Error("Could not read Windows protected credential");
      return Buffer.from(r.output.trim(), "base64").toString("utf8");
    },
    async set(id, value) {
      const r = await execute("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64")], JSON.stringify({ operation: "set", id, value }));
      if (r.code !== 0) throw Error("Could not store Windows protected credential");
    }
  };
  if (platform === "linux") return {
    async get(id) {
      const r = await execute("secret-tool", ["lookup", "service", service, "account", id]);
      if (r.code === 1 && !r.output) return "";
      if (r.code !== 0) throw Error("Could not read Secret Service credential");
      return r.output.replace(/\r?\n$/, "");
    },
    async set(id, value) {
      const r = value ? await execute("secret-tool", ["store", "--label=Qiaomu Cover Design for Antigravity", "service", service, "account", id], value) : await execute("secret-tool", ["clear", "service", service, "account", id]);
      if (r.code !== 0 && !(r.code === 1 && !value)) throw Error("Could not store Secret Service credential");
    }
  };
  throw Error("System credential storage is unavailable on this platform");
}

// src/credential-store.js
import { spawn as spawn2 } from "node:child_process";
var SERVICE = "ai.qiaomu.cover.agy";
var validId = (id) => typeof id === "string" && /^[a-z0-9-]{1,100}$/.test(id);
function run(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn2("/usr/bin/security", args, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(Error("Keychain operation timed out"));
    }, 15e3);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.length > 131072) child.kill();
    });
    child.stderr.resume();
    child.once("error", () => {
      clearTimeout(timer);
      reject(Error("Keychain is unavailable"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
    child.stdin.on("error", () => {
    });
    child.stdin.end(input);
  });
}
function isUnavailableError(error) {
  const msg = String(error?.message || "");
  return /unavailable|Secret Service|Keychain is unavailable/i.test(msg);
}
var CredentialStore = class {
  constructor({ platform = process.platform, execute = run, executePlatform, allowMemoryFallback = false } = {}) {
    this.platform = platform;
    this.execute = execute;
    this.backend = platform === "darwin" ? null : platformCredentials(platform, executePlatform);
    this.allowMemoryFallback = allowMemoryFallback;
    this.memory = /* @__PURE__ */ new Map();
    this.lane = Promise.resolve();
  }
  validate(id) {
    if (!validId(id)) throw Error("Invalid credential identifier");
  }
  async get(id) {
    this.validate(id);
    if (this.memory.has(id)) return this.memory.get(id);
    try {
      if (this.backend) return await this.backend.get(id);
      const result = await this.execute(["find-generic-password", "-a", id, "-s", SERVICE, "-w"]);
      if (result.code === 44) return "";
      if (result.code !== 0) throw Error("Could not read credential from Keychain");
      const value = result.output.trim();
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw Error("Invalid credential encoding");
      return Buffer.from(value, "base64").toString("utf8");
    } catch (error) {
      if (this.allowMemoryFallback && isUnavailableError(error)) {
        return this.memory.get(id) ?? "";
      }
      throw error;
    }
  }
  set(id, value) {
    this.validate(id);
    if (typeof value !== "string" || Buffer.byteLength(value) > 65536) throw Error("Invalid credential");
    const task = this.lane.then(async () => {
      try {
        if (this.backend) {
          await this.backend.set(id, value);
          if (await this.backend.get(id) !== value) throw Error("System credential storage did not retain credential");
          this.memory.delete(id);
          return;
        }
        if (!value) {
          const r = await this.execute(["delete-generic-password", "-a", id, "-s", SERVICE]);
          if (r.code !== 0 && r.code !== 44) throw Error("Could not remove credential");
          this.memory.delete(id);
          return;
        }
        const encoded = Buffer.from(value, "utf8").toString("base64");
        await this.execute(["-i"], `add-generic-password -U -a ${id} -s ${SERVICE} -w ${encoded}
`);
        if (await this.get(id) !== value) throw Error("Keychain did not retain credential");
        this.memory.delete(id);
      } catch (error) {
        if (this.allowMemoryFallback && isUnavailableError(error)) {
          if (value) this.memory.set(id, value);
          else this.memory.delete(id);
          return;
        }
        throw error;
      }
    });
    this.lane = task.catch(() => {
    });
    return task;
  }
};

// src/network.js
var LIMIT2 = 32 * 1024 * 1024;
var SENSITIVE_HEADERS = ["authorization", "proxy-authorization", "x-api-key", "api-key", "x-goog-api-key", "cookie"];
var SENSITIVE_QUERY_KEYS = ["key", "api_key", "apikey", "token", "access_token", "secret", "signature", "x-amz-signature"];
function hasRequestCredentials(url, headers) {
  for (const name of SENSITIVE_HEADERS) {
    if (headers.has(name)) return true;
  }
  for (const key of url.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.includes(key.toLowerCase())) return true;
  }
  return false;
}
async function boundedHttpRequest(request, { fetchImpl = fetch } = {}) {
  if (!request || typeof request.url !== "string") throw Error("Invalid HTTP request");
  let url = new URL(request.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw Error("HTTP(S) URLs without embedded credentials are required");
  }
  const method = String(request.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(method)) {
    throw Error("Unsupported HTTP method");
  }
  const headers = new Headers(request.headers || {});
  if (request.contentType) headers.set("content-type", request.contentType);
  let body = request.base64 ? Buffer.from(request.base64, "base64") : request.body;
  if (body != null && typeof body !== "string" && !Buffer.isBuffer(body)) {
    throw Error("Invalid request body");
  }
  if (body && Buffer.byteLength(body) > LIMIT2) throw Error("HTTP request exceeds 32 MB");
  const authenticated = hasRequestCredentials(url, headers);
  const timeoutMs = Number.isFinite(Number(request.timeoutMs)) ? Math.max(1e3, Math.min(18e4, Number(request.timeoutMs))) : 18e4;
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop < 5; hop++) {
    const response = await fetchImpl(url, {
      method,
      headers,
      body: ["GET", "HEAD"].includes(method) ? void 0 : body,
      redirect: "manual",
      signal
    });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get("location")) {
      await response.body?.cancel();
      const target = new URL(response.headers.get("location"), url);
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) {
        throw Error("Cross-origin HTTP redirect refused");
      }
      if (target.origin !== url.origin) {
        if (authenticated || method !== "GET" && method !== "HEAD") {
          throw Error("Cross-origin HTTP redirect refused");
        }
        headers.delete("authorization");
        headers.delete("proxy-authorization");
        headers.delete("cookie");
      }
      if (method !== "GET" && method !== "HEAD") throw Error("Provider request redirect refused");
      url = target;
      continue;
    }
    if (Number(response.headers.get("content-length")) > LIMIT2) {
      await response.body?.cancel();
      throw Error("HTTP response exceeds 32 MB");
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body || []) {
      total += chunk.length;
      if (total > LIMIT2) throw Error("HTTP response exceeds 32 MB");
      chunks.push(chunk);
    }
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      base64: Buffer.concat(chunks).toString("base64")
    };
  }
  throw Error("Too many HTTP redirects");
}

// src/host.js
var CoverDesignHost = class {
  constructor(options = {}) {
    const dataDir = options.dataDir || path3.join(homedir2(), ".qiaomu-agy", "qiaomu-cover-design");
    this.dataDir = dataDir;
    this.store = new StateStore(dataDir);
    this.notes = new CoverWorkspace(
      options.notesDir || path3.join(path3.dirname(this.store.file), "workspace")
    );
    this.credentials = new CredentialStore({ allowMemoryFallback: true });
    this.settings = new SecureSettings(this.store, this.credentials);
    this.jobs = new NativeJobs();
  }
  dispose() {
    this.jobs.dispose();
  }
  load() {
    return this.settings.load();
  }
  save(request) {
    return this.settings.save(request);
  }
  info() {
    return { platform: process.platform, workspaceRoot: this.notes.root };
  }
  inventory() {
    return this.notes.inventory();
  }
  fileRead(request) {
    return this.notes.read(request.path, request.binary);
  }
  fileWrite(request) {
    return this.notes.write(request);
  }
  fileRename(request) {
    return this.notes.rename(request);
  }
  fileStat(request) {
    return this.notes.stat(request.path);
  }
  fileList(request) {
    return this.notes.list(request?.path || "");
  }
  fileMkdir(request) {
    return this.notes.mkdir(request.path);
  }
  fileTrash(request) {
    return this.notes.trash(request.path);
  }
  exportFile(request) {
    return writeSystemFile(request.directory, request.filename, request.base64);
  }
  folderImages(request) {
    return folderImages(request.folder);
  }
  async folderImageData(request) {
    return {
      base64: Buffer.from(
        await folderImageData(request.folder, request.image)
      ).toString("base64")
    };
  }
  magpie() {
    return magpieAddress();
  }
  request(request) {
    return boundedHttpRequest(request);
  }
  /** Download and verify a bundled font on the host, bypassing the MCP 1 MiB JSON-RPC payload cap. */
  async downloadBundledFont(request = {}, { fetchImpl } = {}) {
    const id = String(request.id || "").trim();
    const file = String(request.file || "").trim();
    const bytes = Number(request.bytes);
    const sha256 = String(request.sha256 || "").trim().toLowerCase();
    const dir = String(request.dir || "QiaomuCoverData").replace(/^\/+|\/+$/g, "") || "QiaomuCoverData";
    const mirrors = Array.isArray(request.mirrors) ? request.mirrors : [];
    if (!/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(id)) {
      throw new Error("Invalid font id");
    }
    if (!file || file !== path3.basename(file) || file.startsWith(".") || !/\.(woff2|woff|ttf|otf)$/i.test(file)) {
      throw new Error("Invalid font filename");
    }
    if (!Number.isInteger(bytes) || bytes <= 0 || bytes > 32 * 1024 * 1024) {
      throw new Error("Invalid font byte size");
    }
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error("Invalid font SHA-256");
    }
    if (dir.split(/[\\/]/).some((p) => p === ".." || p.startsWith("."))) {
      throw new Error("Invalid font directory");
    }
    const validMirrors = mirrors.filter((m) => typeof m === "string" && /^https?:\/\//i.test(m));
    if (validMirrors.length === 0) {
      throw new Error("No valid font mirrors");
    }
    const fontPath = `${dir}/fonts/${file}`;
    const existing = await this.notes.stat(fontPath).catch(() => null);
    if (existing?.type === "file" && existing.size === bytes) {
      return { ok: true, id, path: fontPath, bytes, cached: true };
    }
    let lastError = new Error("Font download failed");
    for (const mirror of validMirrors) {
      const base = mirror.endsWith("/") ? mirror : `${mirror}/`;
      const fontUrl = `${base}fonts/${encodeURIComponent(file)}`;
      try {
        const res = await boundedHttpRequest({ url: fontUrl, method: "GET", timeoutMs: 6e4 }, { fetchImpl });
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = Buffer.from(res.base64, "base64");
        if (buf.byteLength !== bytes) {
          throw new Error(`Checksum size mismatch (${buf.byteLength} !== ${bytes})`);
        }
        const actualSha = createHash3("sha256").update(buf).digest("hex");
        if (actualSha !== sha256) {
          throw new Error("Font SHA-256 mismatch");
        }
        await this.notes.mkdir(dir).catch(() => {
        });
        await this.notes.mkdir(`${dir}/fonts`).catch(() => {
        });
        await this.notes.write({ path: fontPath, base64: buf.toString("base64") });
        try {
          const licUrl = `${base}licenses/${encodeURIComponent(id)}.txt`;
          const licRes = await boundedHttpRequest({ url: licUrl, method: "GET", timeoutMs: 15e3 }, { fetchImpl });
          if (licRes.status >= 200 && licRes.status < 300 && licRes.base64) {
            await this.notes.mkdir(`${dir}/fonts/licenses`).catch(() => {
            });
            await this.notes.write({ path: `${dir}/fonts/licenses/${id}.txt`, base64: licRes.base64 });
          }
        } catch {
        }
        return { ok: true, id, path: fontPath, bytes: buf.byteLength };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError;
  }
  secretGet(request) {
    return this.credentials.get(request.id);
  }
  secretSet(request) {
    return this.credentials.set(request.id, request.value);
  }
  oauthStart(request) {
    return this.jobs.oauth(request);
  }
  oauthPoll(request) {
    return this.jobs.poll(request.id);
  }
  oauthCancel(request) {
    return this.jobs.cancel(request.id);
  }
  codexCall(request) {
    return this.jobs.call(request);
  }
  codexLoginStart(request) {
    return this.jobs.login(request);
  }
  codexLoginPoll(request) {
    return this.jobs.poll(request.id);
  }
  codexLoginCancel(request) {
    return this.jobs.cancel(request.id);
  }
};

// src/agy/presets.generated.json
var presets_generated_default = {
  defaultPlatform: "xhs",
  groups: [
    {
      id: "social",
      zh: "\u56FE\u6587\u5E73\u53F0",
      en: "Social"
    },
    {
      id: "video",
      zh: "\u89C6\u9891\u5E73\u53F0",
      en: "Video"
    },
    {
      id: "general",
      zh: "\u901A\u7528\u6BD4\u4F8B",
      en: "General"
    }
  ],
  platforms: [
    {
      id: "xhs",
      zh: "\u5C0F\u7EA2\u4E66 \xB7 3:4",
      en: "Xiaohongshu \xB7 3:4",
      icon: "book-heart",
      group: "social",
      width: 1080,
      height: 1440,
      margin: 0.06,
      avoid: [],
      zhHint: "\u56FE\u6587\u7B14\u8BB0\u5C01\u9762\uFF0C3:4 \u7AD6\u7248\u6700\u5E38\u7528",
      enHint: "Note cover, 3:4 portrait is the standard"
    },
    {
      id: "xhs-square",
      zh: "\u5C0F\u7EA2\u4E66 \xB7 1:1",
      en: "Xiaohongshu \xB7 1:1",
      icon: "square",
      group: "social",
      width: 1080,
      height: 1080,
      margin: 0.07,
      avoid: [],
      zhHint: "\u65B9\u5F62\u5C01\u9762\uFF0C\u4FE1\u606F\u6D41\u4E2D\u66F4\u7D27\u51D1",
      enHint: "Square cover, more compact in the feed"
    },
    {
      id: "youtube",
      zh: "YouTube \u7F29\u7565\u56FE",
      en: "YouTube thumbnail",
      icon: "play",
      group: "video",
      width: 1280,
      height: 720,
      margin: 0.04,
      maxBytes: 2097152,
      avoid: [
        {
          x: 0.82,
          y: 0.86,
          w: 0.18,
          h: 0.14,
          zh: "\u65F6\u957F\u6807\u7B7E",
          en: "Duration"
        }
      ],
      zhHint: "1280\xD7720\uFF0C\u6587\u4EF6\u4E0D\u8D85\u8FC7 2MB\uFF0C\u53F3\u4E0B\u89D2\u4F1A\u88AB\u65F6\u957F\u906E\u6321",
      enHint: "1280\xD7720, under 2MB; the duration badge covers the bottom-right corner"
    },
    {
      id: "bilibili",
      zh: "B \u7AD9\u5C01\u9762 \xB7 16:10",
      en: "Bilibili cover \xB7 16:10",
      icon: "tv",
      group: "video",
      width: 1146,
      height: 717,
      margin: 0.04,
      avoid: [
        {
          x: 0,
          y: 0.84,
          w: 1,
          h: 0.16,
          zh: "\u64AD\u653E\u6570\u636E\u6761",
          en: "Stats bar"
        }
      ],
      zhHint: "1146\xD7717\uFF0C\u4FE1\u606F\u6D41\u5E95\u90E8\u4F1A\u53E0\u52A0\u64AD\u653E\u4E0E\u5F39\u5E55\u6570\u636E",
      enHint: "1146\xD7717; the feed overlays play counts along the bottom"
    },
    {
      id: "bilibili-43",
      zh: "B \u7AD9\u6295\u7A3F \xB7 4:3",
      en: "Bilibili upload \xB7 4:3",
      icon: "tv",
      group: "video",
      width: 1200,
      height: 900,
      margin: 0.05,
      avoid: [
        {
          x: 0,
          y: 0,
          w: 1,
          h: 0.08,
          zh: "\u4FE1\u606F\u6D41\u88C1\u5207",
          en: "Cropped in feed"
        },
        {
          x: 0,
          y: 0.78,
          w: 1,
          h: 0.22,
          zh: "\u88C1\u5207 + \u64AD\u653E\u6570\u636E\u6761",
          en: "Crop + stats bar"
        }
      ],
      zhHint: "1200\xD7900 \u6295\u7A3F\u5C01\u9762\uFF1B\u4FE1\u606F\u6D41\u91CC\u6309 16:10 \u88C1\u5207\uFF0C\u6587\u5B57\u653E\u5728\u4E2D\u95F4 80% \u5185",
      enHint: "1200\xD7900 upload cover; the feed crops it to 16:10, keep type in the middle band"
    },
    {
      id: "bilibili-hd",
      zh: "B \u7AD9 \xB7 16:9 \u9AD8\u6E05",
      en: "Bilibili \xB7 16:9 HD",
      icon: "tv",
      group: "video",
      width: 1920,
      height: 1080,
      margin: 0.04,
      avoid: [
        {
          x: 0,
          y: 0.86,
          w: 1,
          h: 0.14,
          zh: "\u64AD\u653E\u6570\u636E\u6761",
          en: "Stats bar"
        }
      ],
      zhHint: "1920\xD71080\uFF0C\u6A2A\u7248\u9AD8\u6E05\u5C01\u9762",
      enHint: "1920\xD71080 widescreen cover"
    },
    {
      id: "vertical",
      zh: "\u6296\u97F3 / \u89C6\u9891\u53F7 \xB7 9:16",
      en: "Douyin / Shorts \xB7 9:16",
      icon: "smartphone",
      group: "video",
      width: 1080,
      height: 1920,
      margin: 0.06,
      avoid: [
        {
          x: 0,
          y: 0.78,
          w: 0.8,
          h: 0.22,
          zh: "\u6807\u9898\u4E0E\u8D26\u53F7",
          en: "Caption"
        },
        {
          x: 0.84,
          y: 0.5,
          w: 0.16,
          h: 0.4,
          zh: "\u4E92\u52A8\u6309\u94AE",
          en: "Buttons"
        }
      ],
      zhHint: "\u7AD6\u5C4F\u77ED\u89C6\u9891\u5C01\u9762\uFF0C\u5E95\u90E8\u548C\u53F3\u4FA7\u4F1A\u88AB\u754C\u9762\u906E\u6321",
      enHint: "Vertical video; captions and buttons cover the bottom and right"
    },
    {
      id: "wechat",
      zh: "\u516C\u4F17\u53F7\u5934\u56FE \xB7 2.35:1",
      en: "WeChat banner \xB7 2.35:1",
      icon: "message-circle",
      group: "social",
      width: 1410,
      height: 600,
      margin: 0.05,
      avoid: [],
      zhHint: "\u6587\u7AE0\u5934\u56FE\uFF0C\u5217\u8868\u4E2D\u4F1A\u88AB\u88C1\u4E3A 1:1 \u5C0F\u56FE\uFF0C\u4E3B\u4F53\u653E\u4E2D\u95F4",
      enHint: "Article banner; the feed crops a square from the centre"
    },
    {
      id: "x",
      zh: "X \u5C01\u9762 \xB7 5:2",
      en: "X header \xB7 5:2",
      icon: "at-sign",
      group: "social",
      width: 1500,
      height: 600,
      margin: 0.05,
      avoid: [
        {
          x: 0,
          y: 0.55,
          w: 0.3,
          h: 0.45,
          zh: "\u5934\u50CF",
          en: "Avatar"
        }
      ],
      zhHint: "\u4E2A\u4EBA\u4E3B\u9875\u6A2A\u5E45\uFF0C\u5934\u50CF\u4F1A\u906E\u4F4F\u5DE6\u4E0B\u89D2",
      enHint: "Profile header; the avatar covers the lower-left"
    },
    {
      id: "square",
      zh: "\u65B9\u5F62 \xB7 1:1",
      en: "Square \xB7 1:1",
      icon: "square",
      group: "general",
      width: 1080,
      height: 1080,
      margin: 0.06,
      avoid: [],
      zhHint: "\u901A\u7528\u65B9\u5F62",
      enHint: "General square"
    },
    {
      id: "wide",
      zh: "\u6A2A\u7248 \xB7 16:9",
      en: "Landscape \xB7 16:9",
      icon: "rectangle-horizontal",
      group: "general",
      width: 1920,
      height: 1080,
      margin: 0.05,
      avoid: [],
      zhHint: "\u901A\u7528\u6A2A\u7248",
      enHint: "General landscape"
    },
    {
      id: "portrait",
      zh: "\u7AD6\u7248 \xB7 3:4",
      en: "Portrait \xB7 3:4",
      icon: "rectangle-vertical",
      group: "general",
      width: 1200,
      height: 1600,
      margin: 0.06,
      avoid: [],
      zhHint: "\u901A\u7528\u7AD6\u7248",
      enHint: "General portrait"
    }
  ],
  bundledFontCount: 34,
  jobs: {
    opinion: "\u89C2\u70B9",
    list: "\u6E05\u5355",
    number: "\u6570\u5B57\u699C\u5355",
    howto: "\u6559\u7A0B",
    review: "\u6D4B\u8BC4",
    compare: "\u5BF9\u6BD4",
    quote: "\u91D1\u53E5",
    story: "\u6545\u4E8B / Vlog",
    lifestyle: "\u751F\u6D3B\u79CD\u8349",
    news: "\u8D44\u8BAF / \u8BC4\u8BBA",
    series: "\u7CFB\u5217\u680F\u76EE",
    launch: "\u53D1\u5E03 / \u4EA7\u54C1",
    qa: "\u95EE\u7B54",
    event: "\u6D3B\u52A8 / \u8BFE\u7A0B"
  },
  templates: [
    {
      id: "folio",
      zh: "\u7F16\u8F91\u5927\u6807\u9898",
      en: "Editorial headline",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u7EB8\u9762\u7F16\u8F91\u7248\u5F0F\uFF1A\u9876\u90E8\u7C97\u7EBF + \u680F\u76EE\u540D\u4E0E\u671F\u53F7\u3001\u8D34\u5DE6\u9ED1\u4F53\u5927\u6807\u9898\u3001\u5B8B\u4F53\u5BFC\u8BED\u3001\u5E95\u90E8\u7EC6\u7EBF\u6536\u8FB9\uFF1B\u53EA\u6709\u4E00\u4E2A\u7126\u70B9\uFF0C\u7559\u767D\u5360\u4E00\u534A",
      enUse: "An editorial page: a heavy top rule with section and issue, a flush-left heavy headline, a serif standfirst and a hairline foot; one focal point, half the page left empty",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "story",
        "news"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u8D34\u5DE6\u5927\u6807\u9898\u3001\u4E00\u6761\u7EC6\u7EBF\u3001\u8FC7\u534A\u7559\u767D",
      tone: "light"
    },
    {
      id: "brush",
      zh: "\u7B14\u5237\u6536\u85CF",
      en: "Brush highlight",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u767D\u5E95\u7C97\u9ED1\u6807\u9898 + \u6700\u540E\u4E00\u884C\u538B\u4E00\u9053\u7EFF\u8272\u7B14\u5237 + \u6B6A\u8D34\u7684\u201C\u5EFA\u8BAE\u6536\u85CF!\u201D\u6807\u7B7E + \u5E95\u90E8 \u2713 \u6E05\u5355\uFF08points\uFF09\uFF1B\u526F\u4E1A\u3001\u907F\u5751\u3001\u5E72\u8D27\uFF0C\u6700\u50CF\u5C0F\u7EA2\u4E66\u7206\u6B3E\u7B14\u8BB0",
      enUse: "Heavy black type on white, a green brush stroke under the last line, a tilted \u201Csave this\u201D tag and a check row from the points; tips and side hustles",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "list",
        "howto",
        "opinion"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u672B\u884C\u4E0B\u7684\u7EFF\u8272\u7B14\u5237\u3001\u6B6A\u8D34\u7684\u201C\u5EFA\u8BAE\u6536\u85CF\u201D\u6807\u7B7E\u3001\u2713 \u6E05\u5355\u884C",
      tone: "light"
    },
    {
      id: "keyword",
      zh: "\u4E00\u8BCD\u51B2\u51FB",
      en: "Keyword punch",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u7F29\u7565\u56FE\u5F0F\u4E09\u8BCD\u6807\u9898\uFF1A\u9971\u548C\u84DD\u5E95 + \u8D85\u7C97\u767D\u5B57 + \u4E00\u5757\u9EC4\u8272\u5173\u952E\u8BCD\u6807\u7B7E\uFF08\u526F\u6807\u9898\uFF09+ \u4E3B\u4F53\u4F4D\u4E0A\u4E00\u679A\u6D45\u8272\u5706\u76D8\uFF08\u6709\u56FE\u65F6\u4E3B\u4F53\u7AD9\u5728\u4E0A\u9762\uFF09\uFF1B\u4E0D\u9760\u63CF\u8FB9\u548C\u7206\u70B8\u661F\u4E5F\u62A2\u773C",
      enUse: "A three-word thumbnail: saturated blue, heavy white type, one yellow keyword tag (the subtitle) and a pale disc where the subject stands; loud without outlines or bursts",
      photo: true,
      visibleInGallery: true,
      jobs: [
        "review",
        "howto",
        "launch"
      ],
      titleRange: [
        3,
        10
      ],
      keep: "\u9971\u548C\u7EAF\u8272\u5E95\u3001\u8D85\u7C97\u767D\u5B57\u3001\u503E\u659C\u7684\u9EC4\u8272\u5173\u952E\u8BCD\u6807\u7B7E",
      tone: "dark"
    },
    {
      id: "regeng",
      zh: "\u70ED\u6897\u5361",
      en: "Daily drop",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat"
      ],
      zhUse: "\u9ED1\u8272\u8BDD\u9898\u6761\uFF08#\u6807\u7B7E#\uFF09+ \u4E09\u5C42\u9519\u4F4D\u63CF\u8FB9\u5361\u7247\u91CC\u7684\u7C97\u9ED1\u5927\u5B57 + \u5DE6\u4E0B\u201CNo.\u671F\u53F7\u201D\uFF1B\u6BCF\u65E5\u70ED\u6897\u3001\u8D44\u8BAF\u901F\u9012\u3001\u7CFB\u5217\u7B14\u8BB0\uFF0C\u5C0F\u7EA2\u4E66\u8FA8\u8BC6\u5EA6\u5F88\u9AD8",
      enUse: "A black hashtag bar, a heavy headline in a stack of three offset outlined cards and an issue number; daily drops, news and series notes",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "news",
        "series",
        "list"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u9ED1\u8272\u8BDD\u9898\u6761\u3001\u4E09\u5C42\u9519\u4F4D\u63CF\u8FB9\u5361\u7247\u3001\u5DE6\u4E0B No. \u671F\u53F7",
      tone: "light"
    },
    {
      id: "highlight",
      zh: "\u8367\u5149\u6807\u9898",
      en: "Highlighter",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical",
        "wechat"
      ],
      zhUse: "\u767D\u7EB8\u9ED1\u5B57 + \u6BCF\u884C\u6807\u9898\u4E0B\u4E00\u9053\u5706\u5934\u8367\u5149\u7B14\uFF08\u6BCF\u884C\u5FAE\u5FAE\u4E0D\u540C\u7684\u503E\u659C\uFF09\uFF0C\u50CF\u5728\u7B14\u8BB0\u4E0A\u5212\u91CD\u70B9\uFF1B\u5E72\u8D27\u3001\u89C2\u70B9\u3001\u6559\u7A0B\u90FD\u7A33",
      enUse: "Black type on white with a round-ended highlighter stroke under every line, each at its own slight tilt; tips, opinions and tutorials",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "howto",
        "list",
        "opinion"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u6BCF\u884C\u6807\u9898\u4E0B\u7684\u8367\u5149\u7B14\u6761",
      tone: "light"
    },
    {
      id: "frame",
      zh: "\u6846\u7EBF\u5927\u5B57",
      en: "Framed type",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u7EAF\u8272\u5E95 + \u4E00\u5708\u7EC6\u5185\u6846 + \u6491\u6EE1\u6846\u7684\u8D85\u5927\u6807\u9898 + \u4E00\u89D2\u51FA\u8840\u7684\u592A\u9633\u5706\uFF1B\u62DB\u8058\u3001\u5F00\u5B66\u3001\u901A\u77E5\u3001\u6D3B\u52A8\uFF0C\u6700\u7B80\u5355\u4E5F\u6700\u9192\u76EE",
      enUse: "Flat colour, a thin inset frame, a headline that fills it and a sun disc bleeding off a corner; hiring, launches and notices",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "event",
        "news",
        "launch"
      ],
      titleRange: [
        2,
        8
      ],
      keep: "\u7EAF\u8272\u5E95\u3001\u4E00\u5708\u7EC6\u5185\u6846\u3001\u6491\u6EE1\u6846\u7684\u8D85\u5927\u6807\u9898\u3001\u89D2\u843D\u592A\u9633\u5706",
      tone: "light"
    },
    {
      id: "sage",
      zh: "\u7EB8\u8D28\u5361\u7247",
      en: "Paper card",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u4F4E\u9971\u548C\u9F20\u5C3E\u8349\u5E95 + \u4E00\u5F20\u7C73\u767D\u7EB8\u5361\uFF0C\u6807\u9898\u843D\u5728\u5361\u7247\u4E0A\uFF1B\u6E29\u548C\u3001\u5E72\u51C0\u3001\u6709\u8D28\u611F",
      enUse: "A muted sage ground with one warm paper card carrying the headline; gentle, clean and tactile",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "lifestyle",
        "story"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u9F20\u5C3E\u8349\u5E95\u4E0A\u7684\u4E00\u5F20\u7C73\u767D\u7EB8\u5361\uFF0C\u5B57\u90FD\u5728\u5361\u4E0A",
      tone: "light"
    },
    {
      id: "notes",
      zh: "\u5907\u5FD8\u5F55",
      en: "Notes app",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u624B\u673A\u5907\u5FD8\u5F55\u622A\u56FE\uFF1A\u9EC4\u8272\u8FD4\u56DE\u952E + \u65E5\u671F + \u9ED1\u8272\u5927\u6807\u9898 + \u52FE\u9009\u6E05\u5355\uFF08\u8981\u70B9\u5199\u5728 points \u91CC\uFF09\uFF1B\u5C0F\u7EA2\u4E66\u201C\u622A\u56FE\u578B\u201D\uFF0C\u4EB2\u5207\u53EF\u4FE1",
      enUse: "A phone notes screenshot: yellow back button, date, bold headline and a checklist from the points; personal and trustworthy",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "list",
        "howto",
        "lifestyle"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u5907\u5FD8\u5F55\u754C\u9762\uFF1A\u8FD4\u56DE\u952E\u3001\u65E5\u671F\u3001\u52FE\u9009\u6E05\u5355\uFF08points\uFF09",
      tone: "light"
    },
    {
      id: "interview",
      zh: "\u9ED1\u9EC4\u7BAD\u5934",
      en: "Black & yellow",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u9ED1\u5E95 + \u9EC4\u8272\u8D85\u7C97\u6807\u9898 + \u4E00\u6761\u624B\u7ED8\u5927\u7BAD\u5934\u6307\u5411\u6807\u9898 + \u767D\u6846\u82F1\u6587\u6807\u7B7E + \u89D2\u843D\u7B11\u8138\uFF1B\u9762\u8BD5\u3001\u8003\u8BD5\u3001\u5E72\u8D27\u6E05\u5355\uFF0C\u5F3A\u5BF9\u6BD4\u53C8\u4E0D\u571F",
      enUse: "Black, a heavy yellow headline, one big hand-drawn arrow pointing at it, a boxed label and a corner smiley; interviews, exams and checklists",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "howto",
        "list",
        "opinion"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u9ED1\u5E95\u9EC4\u5B57\u3001\u6307\u5411\u6807\u9898\u7684\u624B\u7ED8\u5927\u7BAD\u5934\u3001\u767D\u6846\u82F1\u6587\u6807\u7B7E",
      tone: "dark"
    },
    {
      id: "riso",
      zh: "\u5B54\u7248\u5370\u5237",
      en: "Risograph",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u518D\u751F\u7EB8 + \u8367\u5149\u7C89\u4E0E\u84DD\u4E24\u79CD\u4E13\u8272\u53E0\u5370 + \u8F7B\u5FAE\u9519\u7248 + \u9897\u7C92\uFF1B\u72EC\u7ACB\u6742\u5FD7\u3001\u5C55\u89C8\u3001\u6587\u827A\u4E0E\u6F6E\u6D41\u8BDD\u9898",
      enUse: "Recycled paper, fluorescent pink and blue overprinting with slight misregistration and grain; zines, shows and culture",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "story",
        "event",
        "lifestyle"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u7C89\u4E0E\u84DD\u4E24\u79CD\u4E13\u8272\u3001\u8F7B\u5FAE\u9519\u7248\u7684\u6807\u9898\u3001\u9897\u7C92",
      tone: "light"
    },
    {
      id: "kicker",
      zh: "\u7C97\u7EC6\u5F15\u9898",
      en: "Kicker headline",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u6D45\u7070\u5E95\uFF1A\u526F\u6807\u9898\u5F53\u7EC6\u5B57\u5F15\u9898\u5199\u5728\u4E0A\u9762\uFF0C\u6807\u9898\u7C97\u9ED1\u653E\u5927 + \u53CC\u7EBF\u80F6\u56CA\u6807\u7B7E + \u5E95\u90E8\u201C\u53F3\u6ED1\u67E5\u770B \u203A\u203A\u203A\u203A\u201D\uFF1B\u7ECF\u9A8C\u3001\u95EE\u7B54\u3001\u804C\u573A\uFF0C\u4FE1\u606F\u611F\u5F3A",
      enUse: "Light grey: the subtitle as a thin kicker above a heavy headline, a double-ring pill tag and a \u201Cswipe\u201D cue; experience posts, Q&A, work",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "qa",
        "opinion",
        "story"
      ],
      titleRange: [
        4,
        10
      ],
      keep: "\u7EC6\u5B57\u5F15\u9898 + \u7C97\u9ED1\u4E3B\u6807\u9898\u3001\u53CC\u7EBF\u80F6\u56CA\u6807\u7B7E\u3001\u53F3\u6ED1\u67E5\u770B",
      tone: "light"
    },
    {
      id: "numeral",
      zh: "\u5355\u8272\u5927\u6570\u5B57",
      en: "Big numeral",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat",
        "x"
      ],
      zhUse: "\u4E00\u4E2A\u5DE8\u578B\u6570\u5B57\u505A\u94A9\u5B50 + \u5176\u4E0B\u5C0F\u6807\u9898\uFF1B\u5355\u4E00\u5F3A\u8C03\u8272\uFF0C\u9002\u5408\u6E05\u5355\u3001\u6559\u7A0B\u3001\u6570\u5B57\u5E72\u8D27",
      enUse: "One oversized numeral as the hook, a quiet headline beneath; a single accent colour for lists, tutorials and number posts",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "number",
        "list",
        "howto"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u6807\u9898\u91CC\u7684\u6570\u5B57\u653E\u6210\u5DE8\u578B\u5355\u8272\u6570\u5B57",
      tone: "light"
    },
    {
      id: "calendar",
      zh: "\u65E5\u5386\u9875",
      en: "Calendar page",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u7EAF\u84DD\u5E95 + \u4E00\u5F20\u5E26\u88C5\u8BA2\u73AF\u7684\u767D\u8272\u65E5\u5386\u9875 + \u9875\u91CC\u7684\u7C97\u9ED1\u5927\u5B57\uFF1B\u6BCF\u65E5\u4E00\u53E5\u3001\u6253\u5361\u3001\u5F85\u529E\u3001\u8282\u65E5\uFF0C\u5E72\u51C0\u6709\u4EEA\u5F0F\u611F",
      enUse: "Flat blue with a white calendar page and binding rings, a heavy headline on the page; daily lines, check-ins and to-dos",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "quote",
        "series",
        "event"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u7EAF\u8272\u5E95\u4E0A\u5E26\u88C5\u8BA2\u73AF\u7684\u767D\u8272\u65E5\u5386\u9875",
      tone: "light"
    },
    {
      id: "ticket",
      zh: "\u7968\u6839",
      en: "Ticket stub",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u4E00\u5F20\u5E26\u7F3A\u53E3\u548C\u9F7F\u5B54\u7684\u5165\u573A\u5238\uFF1A\u4E3B\u5238\u5199\u6807\u9898\uFF0C\u5B58\u6839\u653E\u6807\u7B7E\u4E0E\u6761\u7801\uFF1B\u6D3B\u52A8\u3001\u8BFE\u7A0B\u3001\u5C55\u89C8\u3001\u65C5\u884C",
      enUse: "An admission ticket with notches and perforation: headline on the main part, label and barcode on the stub; events, courses, travel",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "event",
        "story",
        "series"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u7F3A\u53E3\u4E0E\u9F7F\u5B54\u3001\u5B58\u6839\u4E0A\u7684\u6807\u7B7E\u548C\u6761\u7801",
      tone: "light"
    },
    {
      id: "corner",
      zh: "\u659C\u89D2\u8272\u5757",
      en: "Corner wedge",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat"
      ],
      zhUse: "\u767D\u5E95 + \u53F3\u4E0B\u4E00\u5927\u5757\u659C\u5207\u8584\u8377\u8272 + \u5DE6\u4E0A\u7C97\u9ED1\u5927\u5B57 + \u9ED1\u8272\u80F6\u56CA\u526F\u6807\u9898 + \u4E00\u6761\u5F2F\u7BAD\u5934\uFF1B\u8BA1\u5212\u3001\u6E05\u5355\u3001\u81EA\u5F8B\u3001\u5B66\u4E60\uFF0C\u6E05\u723D\u6709\u8282\u594F",
      enUse: "White with a big mint wedge from the lower right, a heavy headline top left, a black pill subtitle and a curved arrow; plans, lists and study",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "list",
        "howto",
        "lifestyle"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u53F3\u4E0B\u659C\u5207\u7684\u8584\u8377\u8272\u5757\u3001\u9ED1\u8272\u80F6\u56CA\u526F\u6807\u9898\u3001\u5F2F\u7BAD\u5934",
      tone: "light"
    },
    {
      id: "polaroid",
      zh: "\u62CD\u7ACB\u5F97",
      en: "Polaroid",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat"
      ],
      zhUse: "\u4E00\u5F20\u8D34\u7740\u80F6\u5E26\u7684\u62CD\u7ACB\u5F97\u76F8\u7EB8\uFF08\u76F8\u7EB8\u91CC\u662F\u56FE\u4F4D\uFF09+ \u6807\u7B7E\u5199\u5728\u76F8\u7EB8\u4E0B\u6CBF + \u65C1\u8FB9\u5927\u6807\u9898\uFF1B\u65C5\u884C\u3001Vlog\u3001\u751F\u6D3B\u8BB0\u5F55",
      enUse: "A taped instant photo (the print is a picture slot), the label on its lip and a big headline beside it; travel, vlogs, everyday life",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "story",
        "lifestyle"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u8D34\u80F6\u5E26\u7684\u62CD\u7ACB\u5F97\u76F8\u7EB8\uFF08\u56FE\u4F4D\uFF09\u548C\u76F8\u7EB8\u4E0B\u6CBF\u7684\u6807\u7B7E",
      tone: "light"
    },
    {
      id: "serial",
      zh: "\u680F\u76EE\u5934\u56FE",
      en: "Column header",
      fit: [
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u6DF1\u7EFF\u680F\u76EE\u6761\uFF08\u680F\u76EE\u540D + \u5927\u671F\u53F7\uFF0C\u6807\u7B7E\u5199\u201C\u5468\u520A 12\u201D\uFF09+ \u6807\u9898\uFF1B\u516C\u4F17\u53F7\u7CFB\u5217\u6587\u7AE0\u3001\u5468\u520A\u3001\u64AD\u5BA2\u7684\u56FA\u5B9A\u5934\u56FE\uFF0C\u8F6C\u53D1\u88C1\u6210\u65B9\u56FE\u65F6\u6807\u9898\u4ECD\u5728\u4E2D\u95F4",
      enUse: "A dark column band with the series name and a big issue number (label like \u201CWeekly 12\u201D) beside the headline; recurring newsletters and podcasts",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "series",
        "news"
      ],
      titleRange: [
        6,
        18
      ],
      keep: "\u6DF1\u7EFF\u680F\u76EE\u6761\uFF1A\u680F\u76EE\u540D\u4E0E\u5927\u671F\u53F7",
      tone: "light"
    },
    {
      id: "chat",
      zh: "\u804A\u5929\u622A\u56FE",
      en: "Chat bubbles",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u4E00\u95EE\u4E00\u7B54\u7684\u804A\u5929\u6C14\u6CE1\uFF1A\u526F\u6807\u9898\u662F\u63D0\u95EE\uFF0C\u6807\u9898\u662F\u56DE\u7B54\uFF1B\u5BF9\u8BDD\u611F\u5F3A\uFF0C\u9002\u5408\u95EE\u7B54\u3001AI\u3001\u60C5\u611F\u3001\u804C\u573A",
      enUse: "A chat exchange: the subtitle asks, the headline answers; Q&A, AI, relationships and work",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "qa",
        "opinion"
      ],
      titleRange: [
        4,
        16
      ],
      keep: "\u4E00\u95EE\u4E00\u7B54\u4E24\u4E2A\u6C14\u6CE1\uFF1A\u526F\u6807\u9898\u662F\u95EE\uFF0C\u6807\u9898\u662F\u7B54",
      tone: "light"
    },
    {
      id: "window",
      zh: "\u7A97\u53E3\u6559\u7A0B",
      en: "App window",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x"
      ],
      zhUse: "\u67D4\u548C\u6E10\u53D8\u5E95\u4E0A\u4E00\u6247 macOS \u98CE\u683C\u7A97\u53E3\uFF1A\u7EA2\u9EC4\u7EFF\u4E09\u70B9 + \u6587\u4EF6\u540D\u6807\u7B7E + \u7A97\u53E3\u91CC\u7684\u5927\u6807\u9898\uFF1B\u6559\u7A0B\u3001\u5DE5\u5177\u3001\u7F16\u7A0B\u3001\u6548\u7387",
      enUse: "A macOS-style window on a soft gradient: traffic lights, a file tab and the headline inside; tutorials, tools and code",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "howto",
        "review",
        "launch"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "macOS \u7A97\u53E3\uFF1A\u7EA2\u9EC4\u7EFF\u4E09\u70B9\u4E0E\u6587\u4EF6\u540D\u6807\u7B7E",
      tone: "light"
    },
    {
      id: "newspaper",
      zh: "\u62A5\u7EB8\u5934\u7248",
      en: "Front page",
      fit: [
        "wechat",
        "x",
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u65B0\u95FB\u7EB8 + \u886C\u7EBF\u62A5\u5934\uFF08\u6807\u7B7E\u505A\u62A5\u540D\uFF09+ \u53CC\u7EBF + \u671F\u53F7\u680F + \u5206\u680F\u7070\u6761\uFF1B\u628A\u89C2\u70B9\u505A\u6210\u201C\u5934\u7248\u5934\u6761\u201D\uFF0C\u8BC4\u8BBA\u3001\u6DF1\u5EA6\u3001\u5E74\u5EA6\u76D8\u70B9",
      enUse: "Newsprint, a serif masthead (the label), double rules, a dateline and greeked columns; opinion, analysis, annual reviews",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "news",
        "opinion",
        "series"
      ],
      titleRange: [
        8,
        20
      ],
      keep: "\u886C\u7EBF\u62A5\u5934\u3001\u53CC\u7EBF\u3001\u671F\u53F7\u680F\u4E0E\u5206\u680F\u7070\u6761",
      tone: "light"
    },
    {
      id: "stack",
      zh: "\u53E0\u5B57\u6D77\u62A5",
      en: "Echo stack",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "vertical",
        "wechat",
        "x"
      ],
      zhUse: "\u540C\u4E00\u53E5\u6807\u9898\u4E0A\u4E0B\u91CD\u590D\u3001\u9010\u5C42\u53D8\u6DE1\uFF0C\u4E2D\u95F4\u4E00\u884C\u662F\u7EA2\u8272\u5B9E\u5B57\uFF1B\u5B57\u4F53\u6D77\u62A5\u7684\u8282\u594F\u611F\uFF0C\u9002\u5408\u77ED\u6807\u9898\u3001\u53E3\u53F7\u3001\u91D1\u53E5",
      enUse: "The headline repeated in fading layers around one solid red line; a rhythmic type poster for short titles and slogans",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "quote",
        "opinion"
      ],
      titleRange: [
        2,
        8
      ],
      keep: "\u540C\u4E00\u53E5\u6807\u9898\u91CD\u590D\u6E10\u6DE1\uFF0C\u4E2D\u95F4\u4E00\u884C\u7EA2\u8272\u5B9E\u5B57",
      tone: "light"
    },
    {
      id: "bili",
      zh: "B \u7AD9\u77E5\u8BC6\u533A",
      en: "Bilibili explainer",
      fit: [
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "youtube",
        "wide",
        "vertical",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u6D45\u7070\u5E95 + B \u7AD9\u7C89\u84DD\u53CC\u8272 + \u7C89\u8272\u5206\u533A\u6807\u7B7E + \u9ED1\u8272\u5927\u6807\u9898 + \u5C0F\u7535\u89C6\u753B\u6846\uFF08\u5C4F\u5E55\u662F\u56FE\u4F4D\uFF09\uFF1B\u77E5\u8BC6\u533A\u3001\u79D1\u666E\u3001\u6D4B\u8BC4\u7684\u5E72\u51C0\u4FE1\u606F\u611F",
      enUse: "Light grey with Bilibili pink and blue, a section tag, a bold headline and a little-TV frame whose screen takes a picture; explainers and reviews",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "howto",
        "review",
        "news"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u7C89\u84DD\u53CC\u8272\u3001\u5206\u533A\u6807\u7B7E\u3001\u5C0F\u7535\u89C6\u753B\u6846\uFF08\u56FE\u4F4D\uFF09",
      tone: "light"
    },
    {
      id: "pop",
      zh: "\u8D34\u7EB8\u6CE2\u666E",
      en: "Pop sticker",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u660E\u9EC4\u5E95 + \u9ED1\u8272\u7C97\u6807\u9898 + \u51E0\u679A\u6B6A\u8D34\u7684\u7C89\u3001\u84DD\u3001\u7EFF\u8272\u5757\u8D34\u7EB8 + \u767D\u8272\u80F6\u56CA\u526F\u6807\u9898\uFF1B\u5E74\u8F7B\u597D\u73A9\uFF0C\u4F46\u4E0D\u9760\u63CF\u8FB9\u3001\u786C\u6295\u5F71\u548C\u7206\u70B8\u661F",
      enUse: "Yellow, heavy black type, a few tilted pink, blue and green stickers and a white pill subtitle; playful without outlines, hard shadows or bursts",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "lifestyle",
        "list",
        "launch"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u660E\u9EC4\u5E95\u3001\u6B6A\u8D34\u7684\u5F69\u8272\u8D34\u7EB8\u3001\u767D\u8272\u80F6\u56CA\u526F\u6807\u9898",
      tone: "light"
    },
    {
      id: "swiss",
      zh: "\u745E\u58EB\u7F51\u683C",
      en: "Swiss grid",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u7C73\u767D\u5E95 + \u7EA2\u5706 + \u6781\u7C97\u65E0\u886C\u7EBF + \u7F51\u683C\u7EC6\u7EBF\uFF0C\u56FD\u9645\u4E3B\u4E49\u98CE\u683C",
      enUse: "Off-white, a red disc, ultra-bold sans and grid hairlines",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "event",
        "news"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u7EA2\u5706\u3001\u6781\u7C97\u65E0\u886C\u7EBF\u3001\u7F51\u683C\u7EC6\u7EBF",
      tone: "light"
    },
    {
      id: "collage",
      zh: "\u62FC\u8D34\u624B\u8D26",
      en: "Paper collage",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "bilibili",
        "wechat"
      ],
      zhUse: "\u725B\u76AE\u7EB8 + \u6495\u7EB8\u8272\u5757 + \u80F6\u5E26 + \u8D34\u7EB8\uFF0C\u751F\u6D3B\u3001\u624B\u8D26\u3001\u79CD\u8349",
      enUse: "Kraft paper, torn colour blocks, tape and stickers; lifestyle and journaling",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "lifestyle",
        "story"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u725B\u76AE\u7EB8\u3001\u6495\u7EB8\u8272\u5757\u3001\u80F6\u5E26\u4E0E\u8D34\u7EB8",
      tone: "light"
    },
    {
      id: "mega",
      zh: "\u5927\u5B57\u6EE1\u7248",
      en: "Mega type",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "vertical",
        "youtube"
      ],
      zhUse: "\u6807\u9898\u653E\u5927\u5230\u6491\u6EE1\u753B\u9762\uFF0C\u9AD8\u9971\u548C\u7EAF\u8272\u5E95\uFF0C\u6700\u5F3A\u7684\u4FE1\u606F\u6D41\u51B2\u51FB\u529B",
      enUse: "The headline fills the artboard on a saturated colour; maximum scroll-stopping force",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "quote",
        "review"
      ],
      titleRange: [
        2,
        10
      ],
      keep: "\u6807\u9898\u6491\u6EE1\u753B\u9762\u7684\u9AD8\u9971\u548C\u7EAF\u8272\u5E95",
      tone: "dark"
    },
    {
      id: "ticker",
      zh: "\u8DD1\u9A6C\u706F",
      en: "Ticker",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u5976\u9EC4\u5E95 + \u659C\u5411\u6EDA\u52A8\u5B57\u5E26 + \u786C\u9634\u5F71\u5927\u5B57\uFF0CB \u7AD9 / YouTube \u7684\u4FE1\u606F\u6D41\u5229\u5668",
      enUse: "Cream with diagonal ticker bands and hard-shadow type; built for video feeds",
      photo: false,
      visibleInGallery: false,
      jobs: [
        "review",
        "launch"
      ],
      titleRange: [
        3,
        10
      ],
      keep: "\u659C\u5411\u6EDA\u52A8\u5B57\u5E26",
      tone: "light"
    },
    {
      id: "memo",
      zh: "\u4FBF\u7B7E\u7B14\u8BB0",
      en: "Memo paper",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat"
      ],
      zhUse: "\u6A2A\u7EBF\u7B14\u8BB0\u7EB8 + \u7EA2\u8272\u9875\u8FB9\u7EBF + \u8367\u5149\u7B14\u5212\u91CD\u70B9\uFF0C\u5B66\u4E60\u3001\u7B14\u8BB0\u3001\u5E72\u8D27",
      enUse: "Ruled notebook paper with a margin line and a highlighter; study notes and tips",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "howto",
        "list"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u6A2A\u7EBF\u7EB8\u3001\u7EA2\u8272\u9875\u8FB9\u7EBF\u3001\u8367\u5149\u7B14",
      tone: "light"
    },
    {
      id: "mag",
      zh: "\u6742\u5FD7\u5C01\u9762",
      en: "Magazine",
      fit: [
        "wechat",
        "x",
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "bilibili"
      ],
      zhUse: "\u7EB8\u8D28\u5E95 + \u886C\u7EBF\u5DE8\u6807\u9898 + \u5DE8\u578B\u865A\u5F71\u671F\u53F7 + \u62A5\u5934\u7EC6\u7EBF\uFF0C\u50CF\u4E00\u672C\u771F\u6742\u5FD7",
      enUse: "Paper, a huge serif headline, a ghost issue numeral and masthead rules; a real magazine cover",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "story",
        "news",
        "series"
      ],
      titleRange: [
        6,
        16
      ],
      keep: "\u886C\u7EBF\u5DE8\u6807\u9898\u3001\u5DE8\u578B\u865A\u5F71\u671F\u53F7\u3001\u62A5\u5934\u7EC6\u7EBF",
      tone: "light"
    },
    {
      id: "print",
      zh: "\u5370\u5237\u6D77\u62A5",
      en: "Print poster",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u9ED1 + \u7C73\u767D + \u4E00\u62B9\u6731\u7EA2\uFF0C\u88C1\u5207\u7EBF\u3001\u5957\u51C6\u6807\u3001\u6CBF\u8FB9\u6587\u5B57\u3001\u6761\u7801\uFF0C\u6B27\u6D32\u5B57\u4F53\u6D77\u62A5\u7684\u8BED\u6C47",
      enUse: "Black, paper and one vermilion; crop marks, registration target, edge text and barcode: the European typographic poster vocabulary",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "event"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u9ED1\u3001\u7C73\u767D\u4E0E\u4E00\u62B9\u6731\u7EA2\uFF0C\u88C1\u5207\u7EBF\u3001\u5957\u51C6\u6807\u3001\u6761\u7801",
      tone: "light"
    },
    {
      id: "bento",
      zh: "\u4FBF\u5F53\u6E05\u5355",
      en: "Bento list",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat"
      ],
      zhUse: "\u6DF1\u8272\u6807\u9898\u5361 + \u4E09\u5F20\u5F69\u8272\u8981\u70B9\u5361\u62FC\u6210\u4FBF\u5F53\u683C\uFF0C\u4FE1\u606F\u5BC6\u5EA6\u9AD8\u53C8\u597D\u770B",
      enUse: "A dark headline card and three colour cards in a bento grid; dense and good looking",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "list",
        "howto"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u6DF1\u8272\u6807\u9898\u5361\u52A0\u4E09\u5F20\u5F69\u8272\u8981\u70B9\u5361\uFF08points\uFF09",
      tone: "light"
    },
    {
      id: "calm",
      zh: "\u677E\u5F1B\u7559\u767D",
      en: "Calm paper",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x"
      ],
      zhUse: "\u4E91\u821E\u767D\u7EB8 + \u5927\u53F7\u886C\u7EBF\u6807\u9898 + \u7AD6\u7EBF\u4E0E\u5F27\u7EBF + \u6CBF\u8FB9\u5C0F\u5B57\uFF0C\u514B\u5236\u7684\u201C\u51B7\u9759\u98CE\u201D",
      enUse: "Cloud-white paper, a large serif headline, a vertical rule, an arc and edge text; quiet and restrained",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "story",
        "lifestyle"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u5927\u53F7\u886C\u7EBF\u6807\u9898\u3001\u7AD6\u7EBF\u4E0E\u5F27\u7EBF\u3001\u6CBF\u8FB9\u5C0F\u5B57",
      tone: "light"
    },
    {
      id: "seal",
      zh: "\u4E66\u6CD5\u5370\u7AE0",
      en: "Ink & seal",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x",
        "vertical"
      ],
      zhUse: "\u5BA3\u7EB8\u5E95 + \u6DE1\u58A8\u5DE8\u5706 + \u5927\u53F7\u886C\u7EBF\u6807\u9898 + \u7EA2\u5370\u7AE0\uFF1B\u7EAF\u4E2D\u6587\u77ED\u6807\u9898\u81EA\u52A8\u6539\u7AD6\u6392",
      enUse: "Rice paper, a huge ink wash disc, a big serif headline and a red seal; short Chinese titles run vertically",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "quote",
        "story"
      ],
      titleRange: [
        2,
        10
      ],
      keep: "\u5BA3\u7EB8\u3001\u6DE1\u58A8\u5DE8\u5706\u3001\u7EA2\u5370\u7AE0\uFF1B\u77ED\u4E2D\u6587\u6807\u9898\u7AD6\u6392",
      tone: "light"
    },
    {
      id: "compare",
      zh: "\u5BF9\u6BD4",
      en: "Versus",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide"
      ],
      zhUse: "\u659C\u5207\u5206\u5C4F\uFF1A\u5DE6\u8FB9\u9EEF\u6DE1\u7684\u201C\u4E4B\u524D\u201D\uFF0C\u53F3\u8FB9\u9C9C\u4EAE\u7684\u201C\u4E4B\u540E\u201D\uFF0C\u4E2D\u95F4\u4E00\u679A VS\uFF1B\u526F\u6807\u9898\u5199\u6210\u300CA | B\u300D",
      enUse: "A slanted split: dull \u201Cbefore\u201D against vivid \u201Cafter\u201D with a VS burst; write the subtitle as \u201CA | B\u201D",
      photo: false,
      visibleInGallery: false,
      jobs: [
        "compare",
        "review"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u659C\u5207\u5206\u5C4F\u4E0E VS\uFF0C\u526F\u6807\u9898\u5199\u6210\u300CA | B\u300D",
      tone: "light"
    },
    {
      id: "split",
      zh: "\u5DE6\u6587\u53F3\u56FE",
      en: "Arch split",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat",
        "x",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u5DE6\u6587\u6848\u53F3\u62F1\u95E8\uFF1A\u5976\u6CB9\u5E95 + \u6A59\u8272\u62F1\u95E8\u7A97 + \u592A\u9633\u5706 + \u7EC6\u7EBF\uFF0C\u53F3\u4FA7\u653E\u4EBA\u50CF\u6216\u4EA7\u54C1\u6700\u597D\u770B",
      enUse: "Copy on the left, an orange arch window on the right for a portrait or product; cream paper, a sun disc and fine rules",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "review",
        "launch",
        "story"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u53F3\u4FA7\u6A59\u8272\u62F1\u95E8\u7A97\uFF08\u56FE\u4F4D\uFF09\u4E0E\u592A\u9633\u5706",
      tone: "light"
    },
    {
      id: "impact",
      zh: "\u6CB9\u7BA1\u51B2\u51FB",
      en: "Thumbnail punch",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u6DF1\u84DD\u653E\u5C04\u5149 + \u9EC4\u5B57\u9ED1\u63CF\u8FB9\u786C\u9634\u5F71 + \u7EA2\u8272\u89D2\u6807\uFF0C\u53F3\u4FA7\u7559\u4E3B\u4F53\u4F4D\uFF1B\u77ED\u6807\u9898\u6548\u679C\u6700\u597D",
      enUse: "Blue sunburst, yellow type with a black outline and hard shadow, a red arrow and burst badge; room for a subject on the right",
      photo: true,
      visibleInGallery: false,
      jobs: [
        "review",
        "launch"
      ],
      titleRange: [
        2,
        8
      ],
      keep: "\u653E\u5C04\u5149\u4E0E\u7EA2\u8272\u89D2\u6807\uFF0C\u53F3\u4FA7\u4E3B\u4F53\u4F4D",
      tone: "dark"
    },
    {
      id: "neon",
      zh: "\u9713\u8679\u7F51\u683C",
      en: "Neon grid",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat",
        "x",
        "xhs",
        "xhs-square",
        "portrait",
        "square"
      ],
      zhUse: "\u6DF1\u8272\u900F\u89C6\u7F51\u683C + \u9713\u8679\u53D1\u5149\u5B57 + \u53D6\u666F\u6846\u89D2\u6807\uFF0CAI\u3001\u7F16\u7A0B\u3001\u8D5B\u535A",
      enUse: "Dark perspective grid, neon glow type and viewfinder corners; AI, code, cyber",
      photo: false,
      visibleInGallery: false,
      jobs: [
        "launch",
        "howto"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u900F\u89C6\u7F51\u683C\u3001\u9713\u8679\u5B57\u3001\u53D6\u666F\u6846\u89D2\u6807",
      tone: "dark"
    },
    {
      id: "quote",
      zh: "\u91D1\u53E5\u6D77\u62A5",
      en: "Quote poster",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x"
      ],
      zhUse: "\u58A8\u9ED1\u5E95 + \u5DE8\u578B\u91D1\u8272\u5F15\u53F7 + \u886C\u7EBF\u91D1\u53E5\uFF0C\u4E00\u53E5\u8BDD\u6491\u6EE1\u4E00\u5F20\u6D77\u62A5",
      enUse: "Ink black, a giant gold quotation mark and a serif statement; one line carries the poster",
      photo: false,
      visibleInGallery: false,
      jobs: [
        "quote"
      ],
      titleRange: [
        6,
        20
      ],
      keep: "\u5DE8\u578B\u91D1\u8272\u5F15\u53F7\u4E0E\u886C\u7EBF\u91D1\u53E5",
      tone: "dark"
    },
    {
      id: "cinema",
      zh: "\u7535\u5F71\u611F",
      en: "Cinematic",
      fit: [
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat",
        "x"
      ],
      zhUse: "\u9752\u6A59\u8C03\u5149 + \u955C\u5934\u5149\u6655 + \u91D1\u8272\u53D6\u666F\u89D2 + \u5B57\u8DDD\u62C9\u5F00\u7684\u886C\u7EBF\u7247\u540D\uFF0C\u7EAA\u5F55\u7247\u3001Vlog\u3001\u6DF1\u5EA6\u5185\u5BB9",
      enUse: "Teal-and-orange light, lens flare, gold viewfinder corners and a wide-tracked serif title; documentary and vlog",
      photo: true,
      visibleInGallery: false,
      jobs: [
        "story"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u9752\u6A59\u8C03\u5149\u3001\u53D6\u666F\u89D2\u3001\u5B57\u8DDD\u62C9\u5F00\u7684\u886C\u7EBF\u7247\u540D",
      tone: "dark"
    },
    {
      id: "minimal",
      zh: "\u7B80\u7EA6\u767D",
      en: "Minimal",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "wechat",
        "x"
      ],
      zhUse: "\u5E72\u51C0\u514B\u5236\uFF0C\u9002\u5408\u89C2\u70B9\u3001\u8BFB\u4E66\u3001\u77E5\u8BC6\u7C7B",
      enUse: "Clean and restrained; opinions, reading, knowledge",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "news"
      ],
      titleRange: [
        6,
        18
      ],
      keep: "\u53EA\u6709\u5B57\u548C\u4E00\u6761\u5F3A\u8C03\u77ED\u7EBF",
      tone: "light"
    },
    {
      id: "bold",
      zh: "\u9192\u76EE\u9EC4",
      en: "Loud yellow",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u9AD8\u9971\u548C\u7EAF\u8272 + \u9ED1\u5B57\uFF0C\u4FE1\u606F\u6D41\u91CC\u6700\u62A2\u773C",
      enUse: "Saturated flat colour with black type; stops the scroll",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "opinion",
        "review",
        "howto"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u9AD8\u9971\u548C\u7EAF\u8272\u4E0E\u9ED1\u8272\u7C97\u5B57",
      tone: "light"
    },
    {
      id: "poster",
      zh: "\u5927\u5B57\u62A5",
      en: "Poster",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "vertical"
      ],
      zhUse: "\u6EE1\u5C4F\u5C45\u4E2D\u5927\u5B57\uFF0C\u60C5\u7EEA\u5F3A\uFF0C\u9002\u5408\u91D1\u53E5\u3001\u907F\u5751\u3001\u8B66\u544A",
      enUse: "Full-bleed centred type; punchy statements",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "quote",
        "opinion"
      ],
      titleRange: [
        2,
        10
      ],
      keep: "\u6EE1\u5C4F\u5C45\u4E2D\u5927\u5B57",
      tone: "dark"
    },
    {
      id: "number",
      zh: "\u6570\u5B57\u5E72\u8D27",
      en: "Big number",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "vertical",
        "youtube",
        "bilibili",
        "bilibili-43"
      ],
      zhUse: "\u8D85\u5927\u6570\u5B57\u505A\u94A9\u5B50\uFF087 \u4E2A\u6280\u5DE7 / 3 \u6B65\uFF09\uFF0C\u70B9\u51FB\u7387\u9AD8\u7684\u699C\u5355\u4F53",
      enUse: "A huge numeral as the hook; listicles",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "number",
        "list"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u6807\u9898\u91CC\u7684\u6570\u5B57\u505A\u8D85\u5927\u94A9\u5B50",
      tone: "light"
    },
    {
      id: "neo",
      zh: "\u65B0\u7C97\u91CE",
      en: "Neo-brutal",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u9ED1\u7C97\u6846 + \u786C\u9634\u5F71 + \u8367\u5149\u5E95\uFF0C\u5E74\u8F7B\u3001\u6709\u8DA3\u3001\u8FA8\u8BC6\u5EA6\u9AD8",
      enUse: "Thick black borders, hard shadows, bright backdrop",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "lifestyle",
        "howto",
        "launch"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u9ED1\u7C97\u6846\u3001\u786C\u9634\u5F71\u5361\u7247\u3001\u8367\u5149\u5E95",
      tone: "light"
    },
    {
      id: "acid",
      zh: "\u9178\u6027\u6E10\u53D8",
      en: "Acid mesh",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "vertical"
      ],
      zhUse: "\u6D45\u7C89\u7D2B\u5F25\u6563\u5149\u6591 + \u9897\u7C92 + \u5C45\u4E2D\u6DF1\u7D2B\u5927\u5B57 + \u4E00\u679A\u95EA\u5149\uFF1B\u6F6E\u6D41\u3001\u97F3\u4E50\u3001AI \u8BDD\u9898",
      enUse: "Pastel mesh glows and grain, a centred deep-violet headline and one sparkle; trendy, music, AI",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "launch",
        "lifestyle"
      ],
      titleRange: [
        4,
        12
      ],
      keep: "\u7C89\u7D2B\u5F25\u6563\u5149\u3001\u9897\u7C92\u4E0E\u4E00\u679A\u95EA\u5149",
      tone: "light"
    },
    {
      id: "glass",
      zh: "\u73BB\u7483\u5361\u7247",
      en: "Glass card",
      fit: [
        "xhs",
        "xhs-square",
        "portrait",
        "square",
        "youtube",
        "bilibili",
        "bilibili-43",
        "bilibili-hd",
        "wide",
        "wechat",
        "x"
      ],
      zhUse: "\u7C89\u84DD\u5F25\u6563\u80CC\u666F + \u5927\u5E45\u78E8\u7802\u73BB\u7483\u5361\u7247 + \u60AC\u6D6E\u5C0F\u80F6\u56CA\uFF0C\u73B0\u4EE3\u3001\u4EA7\u54C1\u3001App \u611F",
      enUse: "Pastel mesh background, a large frosted glass card and floating pills; modern, product, app",
      photo: false,
      visibleInGallery: true,
      jobs: [
        "launch",
        "howto"
      ],
      titleRange: [
        4,
        14
      ],
      keep: "\u78E8\u7802\u73BB\u7483\u5361\u7247\u4E0E\u60AC\u6D6E\u80F6\u56CA",
      tone: "light"
    }
  ]
};

// src/agy/mcp-server.mjs
var APP_URI = "ui://qiaomu-cover-design/app.html";
var SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
var BINARY_PREVIEW_THRESHOLD = 500 * 1024;
var PREVIEW_MAX_ENTRIES = 64;
var PREVIEW_MAX_BYTES = 200 * 1024 * 1024;
var HERE = path4.dirname(fileURLToPath(import.meta.url));
var ROOT = path4.resolve(HERE, "..", "..");
var ALLOWED_RPC_METHODS = [
  "load",
  "save",
  "info",
  "inventory",
  "fileRead",
  "fileWrite",
  "fileRename",
  "fileStat",
  "fileList",
  "fileMkdir",
  "fileTrash",
  "exportFile",
  "folderImages",
  "folderImageData",
  "magpie",
  "request",
  "downloadBundledFont",
  "secretGet",
  "secretSet",
  "oauthStart",
  "oauthPoll",
  "oauthCancel",
  "codexCall",
  "codexLoginStart",
  "codexLoginPoll",
  "codexLoginCancel"
];
var ALLOWED_RPC_SET = new Set(ALLOWED_RPC_METHODS);
var MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".gz": "application/gzip",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8"
};
function mimeForPath(filePath) {
  const ext = path4.extname(String(filePath || "")).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}
function tokensEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
async function startPreviewServer() {
  const token = randomBytes(24).toString("hex");
  const entries = /* @__PURE__ */ new Map();
  const uploads = /* @__PURE__ */ new Map();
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
  let origin = "";
  const server = createServer((req, res) => {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
      res.writeHead(405, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }
    let parsed;
    try {
      parsed = new URL(req.url || "/", origin || "http://127.0.0.1");
    } catch {
      res.writeHead(400, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    const reqToken = parsed.searchParams.get("token");
    if (!tokensEqual(reqToken, token)) {
      res.writeHead(401, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unauthorized");
      return;
    }
    if (req.method === "POST" && parsed.pathname === "/upload") {
      const declared = Number(req.headers["content-length"] || "0");
      if (Number.isFinite(declared) && declared > UPLOAD_MAX_BYTES) {
        res.writeHead(413, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
        res.end("Upload exceeds 64 MB");
        return;
      }
      const chunks = [];
      let total = 0;
      let aborted = false;
      req.on("data", (chunk) => {
        if (aborted) return;
        total += chunk.length;
        if (total > UPLOAD_MAX_BYTES) {
          aborted = true;
          res.writeHead(413, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
          res.end("Upload exceeds 64 MB");
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (aborted) return;
        const buf = Buffer.concat(chunks, total);
        const uploadId = randomUUID4();
        uploads.set(uploadId, buf);
        uploadBytes += buf.length;
        evictUploadsIfNeeded();
        res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ uploadId }));
      });
      req.on("error", () => {
        if (!aborted && !res.headersSent) {
          res.writeHead(400, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
          res.end("Upload failed");
        }
      });
      return;
    }
    if (req.method === "POST") {
      res.writeHead(404, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const match = /^\/blob\/([a-zA-Z0-9-]+)$/.exec(parsed.pathname);
    if (!match) {
      res.writeHead(404, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const entry = entries.get(match[1]);
    if (!entry) {
      res.writeHead(404, { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Expired");
      return;
    }
    res.writeHead(200, {
      ...corsHeaders,
      "Content-Type": entry.mimeType,
      "Content-Length": String(entry.bytes.length)
    });
    if (req.method === "HEAD") res.end();
    else res.end(entry.bytes);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    token,
    registerBytes(bytes, mimeType = "application/octet-stream", filename = "") {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
      const id = randomUUID4();
      entries.set(id, { bytes: buf, mimeType, filename });
      totalBytes += buf.length;
      evictIfNeeded();
      return `${origin}/blob/${id}?token=${token}`;
    },
    consumeUpload(uploadId) {
      if (typeof uploadId !== "string" || !uploads.has(uploadId)) return null;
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
    }
  };
}
function resolveDataDir(argv = process.argv.slice(2)) {
  for (const arg of argv) {
    if (arg.startsWith("--data-dir=")) {
      const val = arg.slice("--data-dir=".length).trim();
      if (val) return path4.resolve(val);
    }
  }
  if (process.env.PLUGIN_DATA?.trim()) {
    return path4.resolve(process.env.PLUGIN_DATA.trim());
  }
  return void 0;
}
function readPackageMeta() {
  const candidates = [
    path4.join(HERE, "..", "package.json"),
    path4.join(ROOT, "package.json")
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
      }
    }
  }
  return { name: "qiaomu-cover-design-agy", version: "0.1.0" };
}
function readAppHtml(preview) {
  let html;
  if (process.env.QIAOMU_COVER_DESIGN_APP_HTML && existsSync(process.env.QIAOMU_COVER_DESIGN_APP_HTML)) {
    html = readFileSync(process.env.QIAOMU_COVER_DESIGN_APP_HTML, "utf8");
  } else {
    const candidates = [
      path4.join(HERE, "app.html"),
      path4.join(ROOT, "dist", "app.html")
    ];
    for (const file of candidates) {
      if (existsSync(file)) {
        html = readFileSync(file, "utf8");
        break;
      }
    }
  }
  if (!html) {
    throw new Error("MCP App bundle missing (expected dist/app.html). Run: npm run build");
  }
  if (!preview?.origin || !preview?.token) return html;
  const payload = JSON.stringify({ origin: preview.origin, token: preview.token }).replace(/</g, "\\u003c");
  const scriptTag = `<script>window.__QCOVER_PREVIEW__=${payload};</script>`;
  if (html.includes("</head>")) {
    return html.replace("</head>", `${scriptTag}</head>`);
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
          "https://radio.qiaomu.ai",
          "https://images.unsplash.com"
        ],
        connectDomains: [previewOrigin]
      }
    }
  };
}
function listCoverPresets({ platform = "", query = "" } = {}) {
  const platFilter = String(platform || "").trim().toLowerCase();
  const q = String(query || "").trim().toLowerCase();
  let platforms = presets_generated_default.platforms || [];
  if (platFilter) {
    const exact = platforms.filter((p) => p.id.toLowerCase() === platFilter);
    if (exact.length) platforms = exact;
  }
  let templates = [...presets_generated_default.templates || []];
  if (q) {
    templates = templates.filter((t2) => {
      const hay = `${t2.id} ${t2.zh} ${t2.en} ${t2.zhUse} ${t2.enUse} ${(t2.jobs || []).join(" ")} ${t2.keep || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }
  if (platFilter) {
    templates.sort((a, b) => Number((b.fit || []).includes(platFilter)) - Number((a.fit || []).includes(platFilter)));
  }
  return {
    defaultPlatform: presets_generated_default.defaultPlatform || "xhs",
    platformCount: (presets_generated_default.platforms || []).length,
    templateCount: (presets_generated_default.templates || []).length,
    bundledFontCount: presets_generated_default.bundledFontCount || 34,
    platforms,
    templates
  };
}
var TOOL_DEFINITIONS = [
  {
    name: "open_cover_design",
    title: "\u4E54\u6728\u5C01\u9762\u8BBE\u8BA1",
    description: "Open the Qiaomu Cover Design studio in the Antigravity side pane or full page. Optionally initialize a new cover with title, subtitle, platform preset, template, or linked notePath.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "Optional cover headline text." },
        subtitle: { type: "string", description: "Optional cover subtitle text." },
        platform: { type: "string", description: "Optional platform preset ID (e.g. xhs, youtube, bilibili, wechat, x, vertical)." },
        template: { type: "string", description: "Optional template ID (e.g. folio, brush, keyword, regeng, bento, window)." },
        notePath: { type: "string", description: "Optional workspace .qcover or .md path to open or design from." }
      }
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "\u4E54\u6728\u5C01\u9762\u8BBE\u8BA1" },
          { type: "global", title: "\u4E54\u6728\u5C01\u9762\u8BBE\u8BA1" }
        ]
      }
    }
  },
  {
    name: "cover_list_presets",
    title: "List Qiaomu Cover Presets",
    description: "List all 46 cover templates, 12 platform aspect-ratio presets (dimensions, safe margins, platform avoid zones, size caps), and font library summary from src/original/.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        platform: { type: "string", description: "Optional platform preset ID to filter/sort fitting templates first." },
        query: { type: "string", description: "Optional keyword to filter templates by name, job, or usage." }
      }
    }
  },
  {
    name: "cover_workspace",
    title: "Qiaomu Cover Workspace",
    description: "Inspect saved .qcover projects and files in the plugin workspace directory.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["inventory", "info", "list_files"] },
        path: { type: "string", description: "Optional relative folder path for list_files." }
      }
    }
  },
  {
    name: "host_rpc",
    title: "Cover Design Host RPC",
    description: "Internal bridge used by the Qiaomu Cover Design MCP App.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["method"],
      properties: {
        method: { type: "string", enum: ALLOWED_RPC_METHODS },
        args: { type: "array" }
      }
    },
    _meta: {
      ui: { visibility: ["app"] }
    }
  }
];
function createMcpRuntime(options = {}) {
  const pkg = readPackageMeta();
  const host = new CoverDesignHost({
    dataDir: options.dataDir ?? resolveDataDir(),
    notesDir: options.notesDir
  });
  let previewPromise = options.preview === false ? null : startPreviewServer();
  const ensurePreview = async () => {
    if (!previewPromise) previewPromise = startPreviewServer();
    return previewPromise;
  };
  async function callTool(name, args = {}) {
    if (name === "open_cover_design") {
      const payload = {
        title: typeof args.title === "string" ? args.title.trim() : "",
        subtitle: typeof args.subtitle === "string" ? args.subtitle.trim() : "",
        platform: typeof args.platform === "string" ? args.platform.trim() : "",
        template: typeof args.template === "string" ? args.template.trim() : "",
        notePath: typeof args.notePath === "string" ? args.notePath.trim() : ""
      };
      const details = [payload.platform, payload.template, payload.title].filter(Boolean).join(", ");
      return {
        content: [
          {
            type: "text",
            text: details ? `Opened \u4E54\u6728\u5C01\u9762\u8BBE\u8BA1 (${details}).` : "Opened \u4E54\u6728\u5C01\u9762\u8BBE\u8BA1."
          }
        ],
        structuredContent: payload
      };
    }
    if (name === "cover_list_presets") {
      const res = listCoverPresets(args);
      const summary = `Listed ${res.platforms.length} platform presets and ${res.templates.length} cover templates (${res.bundledFontCount} bundled fonts).`;
      return {
        content: [{ type: "text", text: `${summary}

${JSON.stringify(res, null, 2)}` }],
        structuredContent: res
      };
    }
    if (name === "cover_workspace") {
      const action = args.action;
      let result;
      if (action === "inventory") result = await host.inventory();
      else if (action === "info") result = await host.info();
      else if (action === "list_files") result = await host.fileList({ path: args.path || "" });
      else throw new Error(`Unsupported workspace action: ${action}`);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result
      };
    }
    if (name === "host_rpc") {
      const method = String(args.method || "");
      if (!ALLOWED_RPC_SET.has(method)) {
        return {
          content: [{ type: "text", text: `Unknown host_rpc method: ${method}` }],
          structuredContent: { ok: false, error: `Unknown host_rpc method: ${method}` }
        };
      }
      const rpcArgs = Array.isArray(args.args) ? args.args : [];
      try {
        let effectiveArgs = rpcArgs;
        if ((method === "fileWrite" || method === "exportFile") && rpcArgs[0]?.uploadId) {
          const preview = await ensurePreview();
          const uploaded = preview?.consumeUpload?.(rpcArgs[0].uploadId);
          if (!uploaded) {
            throw new Error("Preview upload expired or missing");
          }
          effectiveArgs = [{ ...rpcArgs[0], uploadId: void 0, base64: uploaded.toString("base64") }, ...rpcArgs.slice(1)];
        }
        const value = await host[method](...effectiveArgs);
        if (method === "request" && typeof value?.base64 === "string") {
          const bytes = Buffer.from(value.base64, "base64");
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const contentType = String(value.headers?.["content-type"] || "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
            const previewUrl = preview.registerBytes(bytes, contentType, "response.bin");
            return {
              content: [{ type: "text", text: "ok" }],
              structuredContent: {
                ok: true,
                value: {
                  status: value.status,
                  headers: value.headers,
                  previewUrl
                }
              }
            };
          }
        }
        if (method === "fileRead" && typeof value?.base64 === "string") {
          const bytes = Buffer.from(value.base64, "base64");
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const previewUrl = preview.registerBytes(bytes, mimeForPath(value.path), path4.basename(value.path));
            return {
              content: [{ type: "text", text: "ok" }],
              structuredContent: {
                ok: true,
                value: {
                  path: value.path,
                  previewUrl,
                  etag: value.etag,
                  stat: value.stat
                }
              }
            };
          }
        }
        if (method === "folderImageData" && typeof value?.base64 === "string") {
          const bytes = Buffer.from(value.base64, "base64");
          if (bytes.length > BINARY_PREVIEW_THRESHOLD) {
            const preview = await ensurePreview();
            const imagePath = effectiveArgs[0]?.image?.path || effectiveArgs[0]?.image?.name || "image.png";
            const mime = effectiveArgs[0]?.image?.type || mimeForPath(imagePath);
            const previewUrl = preview.registerBytes(bytes, mime, path4.basename(imagePath));
            return {
              content: [{ type: "text", text: "ok" }],
              structuredContent: {
                ok: true,
                value: { previewUrl }
              }
            };
          }
        }
        if (method === "exportFile" && typeof value === "string") {
          let previewUrl;
          if (typeof effectiveArgs[0]?.base64 === "string") {
            const bytes = Buffer.from(effectiveArgs[0].base64, "base64");
            const preview = await ensurePreview();
            previewUrl = preview.registerBytes(bytes, mimeForPath(value), path4.basename(value));
          }
          return {
            content: [{ type: "text", text: "ok" }],
            structuredContent: {
              ok: true,
              value,
              ...previewUrl ? { previewUrl } : {}
            }
          };
        }
        return {
          content: [{ type: "text", text: "ok" }],
          structuredContent: { ok: true, value }
        };
      } catch (e) {
        const msg = e?.message || String(e);
        return {
          content: [{ type: "text", text: msg }],
          structuredContent: { ok: false, error: msg }
        };
      }
    }
    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
  }
  async function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return null;
    const { id, method, params } = msg;
    const isNotification = id === void 0 || id === null;
    const ok = (result) => isNotification ? null : { jsonrpc: "2.0", id, result };
    const err = (code, message) => isNotification ? null : { jsonrpc: "2.0", id, error: { code, message } };
    try {
      if (method === "initialize") {
        const reqVer = params?.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(reqVer) ? reqVer : SUPPORTED_VERSIONS[0];
        return ok({
          protocolVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "qiaomu-cover-design-agy", version: pkg.version || "0.1.0" }
        });
      }
      if (method === "notifications/initialized" || method === "notifications/cancelled") {
        return null;
      }
      if (method === "ping") return ok({});
      if (method === "tools/list") return ok({ tools: TOOL_DEFINITIONS });
      if (method === "tools/call") {
        try {
          return ok(await callTool(params?.name, params?.arguments || {}));
        } catch (e) {
          if (e.code) return err(e.code, e.message);
          return ok({ isError: true, content: [{ type: "text", text: e?.message || String(e) }] });
        }
      }
      if (method === "resources/list") {
        const preview = await ensurePreview();
        return ok({
          resources: [
            {
              uri: APP_URI,
              name: "\u4E54\u6728\u5C01\u9762\u8BBE\u8BA1",
              description: "Interactive cover design studio with 46 templates, 12 platform presets, 34 bundled fonts, and freeform Fabric canvas.",
              mimeType: "text/html;profile=mcp-app",
              _meta: buildResourceMeta(preview.origin)
            }
          ]
        });
      }
      if (method === "resources/read") {
        if (params?.uri !== APP_URI) return err(-32002, `Resource not found: ${params?.uri}`);
        const preview = await ensurePreview();
        return ok({
          contents: [
            {
              uri: APP_URI,
              mimeType: "text/html;profile=mcp-app",
              text: readAppHtml(preview),
              _meta: buildResourceMeta(preview.origin)
            }
          ]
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
  const runtime2 = createMcpRuntime();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => {
    if (obj) process.stdout.write(JSON.stringify(obj) + "\n");
  };
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    send(await runtime2.handleMessage(msg));
  });
  const shutdown = async () => {
    await runtime2.close().catch(() => {
    });
    process.exit(0);
  };
  rl.on("close", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    process.stderr.write(`[qiaomu-cover-design-agy] fatal: ${e?.stack || e?.message || e}
`);
    process.exit(1);
  });
}
export {
  ALLOWED_RPC_METHODS,
  TOOL_DEFINITIONS,
  createMcpRuntime,
  listCoverPresets,
  startPreviewServer
};
