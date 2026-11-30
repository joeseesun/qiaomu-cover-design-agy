import path from "node:path";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { StateStore } from "./storage.js";
import { CoverWorkspace, writeSystemFile } from "./workspace-store.js";
import { SecureSettings } from "./secure-settings.js";
import { NativeJobs } from "./host-services/jobs.ts";
import { folderImages, folderImageData } from "./host-services/gallery-folders.ts";
import { magpieAddress } from "./host-services/magpie.ts";
import { CredentialStore } from "./credential-store.js";
import { boundedHttpRequest } from "./network.js";

/**
 * Host runtime for Qiaomu Cover Design in Antigravity:
 * manages workspace files, settings, OS credentials, HTTP proxy, OAuth/Codex jobs, and system exports.
 */
export class CoverDesignHost {
  constructor(options = {}) {
    const dataDir =
      options.dataDir ||
      path.join(homedir(), ".qiaomu-agy", "qiaomu-cover-design");
    this.dataDir = dataDir;
    this.store = new StateStore(dataDir);
    this.notes = new CoverWorkspace(
      options.notesDir || path.join(path.dirname(this.store.file), "workspace"),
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
        await folderImageData(request.folder, request.image),
      ).toString("base64"),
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
    if (!file || file !== path.basename(file) || file.startsWith(".") || !/\.(woff2|woff|ttf|otf)$/i.test(file)) {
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
        const res = await boundedHttpRequest({ url: fontUrl, method: "GET", timeoutMs: 60_000 }, { fetchImpl });
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = Buffer.from(res.base64, "base64");
        if (buf.byteLength !== bytes) {
          throw new Error(`Checksum size mismatch (${buf.byteLength} !== ${bytes})`);
        }
        const actualSha = createHash("sha256").update(buf).digest("hex");
        if (actualSha !== sha256) {
          throw new Error("Font SHA-256 mismatch");
        }
        await this.notes.mkdir(dir).catch(() => {});
        await this.notes.mkdir(`${dir}/fonts`).catch(() => {});
        await this.notes.write({ path: fontPath, base64: buf.toString("base64") });

        // Best-effort license text companion (non-fatal)
        try {
          const licUrl = `${base}licenses/${encodeURIComponent(id)}.txt`;
          const licRes = await boundedHttpRequest({ url: licUrl, method: "GET", timeoutMs: 15_000 }, { fetchImpl });
          if (licRes.status >= 200 && licRes.status < 300 && licRes.base64) {
            await this.notes.mkdir(`${dir}/fonts/licenses`).catch(() => {});
            await this.notes.write({ path: `${dir}/fonts/licenses/${id}.txt`, base64: licRes.base64 });
          }
        } catch {
          // Optional license sidecar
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
}

export default CoverDesignHost;
