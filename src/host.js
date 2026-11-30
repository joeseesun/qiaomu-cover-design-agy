import path from "node:path";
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
