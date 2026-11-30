import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { App } from '../native-app.jsx';
import { createNativeRuntime } from '../native-runtime';
import { Notice } from '../harness-ui';
import { installSafeStorageShim, mcpRemoteApi } from './mcp-bridge.js';
import { createAgyChatBridge } from './agy-chat-bridge.js';
import hostCss from '../harness-ui.css';
import originalCss from '../original/styles.css';
import agyCss from './agy.css';

installSafeStorageShim();

const styleEl = document.createElement('style');
styleEl.textContent = `${hostCss}\n${originalCss}\n${agyCss}`;
document.head.append(styleEl);

const HOST_METHODS = [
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

function applyThemeContext(ctx) {
  const theme = ctx?.theme === 'dark' ? 'dark' : 'light';
  applyDocumentTheme(theme);
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('theme-dark', dark);
  document.documentElement.classList.toggle('theme-light', !dark);
  document.body.classList.toggle('theme-dark', dark);
  document.body.classList.toggle('theme-light', !dark);
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function detectHostLanguage(ctx) {
  const loc = String(ctx?.locale || navigator.language || 'zh').toLowerCase();
  return loc.startsWith('en') ? 'en' : 'zh';
}

function createActionsBus() {
  let pending = null;
  let handler = null;
  return {
    changed() {},
    subscribe(fn) {
      handler = fn;
      if (pending) {
        const next = pending;
        pending = null;
        queueMicrotask(() => fn(next));
      }
      return () => {
        if (handler === fn) handler = null;
      };
    },
    send(action) {
      if (handler) void handler(action);
      else pending = action;
    },
  };
}

function showExportActionNotice({ path, previewUrl }, chatBridge, zh) {
  const box = document.createElement('div');
  box.className = 'qcover-agy-export-notice';

  const title = document.createElement('strong');
  title.textContent = zh ? '封面已导出' : 'Cover exported';
  box.append(title);

  const pathEl = document.createElement('div');
  pathEl.className = 'qcover-agy-export-path';
  pathEl.textContent = path;
  box.append(pathEl);

  const actions = document.createElement('div');
  actions.className = 'qcover-agy-export-actions';

  let notice;
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'qcover-agy-export-btn';
  openBtn.textContent = zh ? '在侧边栏打开' : 'Open in side pane';
  openBtn.onclick = async () => {
    const res = await chatBridge.openFileInSidePane(path);
    if (!res.ok) {
      const attachRes = await chatBridge.attachExportedFile(path, previewUrl);
      new Notice(
        attachRes.ok
          ? (zh ? '已将导出路径附加到对话' : 'Attached exported path to chat')
          : (zh ? '当前视图不支持侧边栏文件预览' : 'Side pane file preview is unavailable in this view'),
      );
      return;
    }
    notice?.hide();
  };
  actions.append(openBtn);

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'qcover-agy-export-btn';
  attachBtn.textContent = zh ? '附加到对话' : 'Attach to chat';
  attachBtn.onclick = async () => {
    const res = await chatBridge.attachExportedFile(path, previewUrl);
    if (res.ok) {
      new Notice(
        res.mode === 'clipboard'
          ? (zh ? '已复制导出文件路径' : 'Copied exported file path')
          : (zh ? '已将导出文件附加到对话上下文' : 'Attached exported file to chat context'),
      );
      notice?.hide();
    }
  };
  actions.append(attachBtn);

  box.append(actions);
  notice = new Notice(box, 14000);
}

function AgyRoot() {
  const actionsRef = useRef(createActionsBus());
  const runtimeRef = useRef(null);
  if (!runtimeRef.current) {
    runtimeRef.current = createNativeRuntime(actionsRef.current, undefined);
  }
  const [state, setState] = useState({
    ready: false,
    api: null,
    hostLanguage: 'zh',
    error: '',
  });

  useEffect(() => {
    let alive = true;
    const mcpApp = new McpApp(
      {
        name: 'qiaomu-cover-design',
        version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0',
      },
      {},
    );
    const chatBridge = createAgyChatBridge(mcpApp);
    let currentLang = 'zh';
    const api = mcpRemoteApi(mcpApp, HOST_METHODS, {
      onExportFile: ({ path, previewUrl }) => {
        setTimeout(() => {
          showExportActionNotice({ path, previewUrl }, chatBridge, currentLang === 'zh');
        }, 40);
      },
    });

    mcpApp.onhostcontextchanged = (ctx) => {
      applyThemeContext(ctx);
    };

    mcpApp.ontoolresult = (result) => {
      const sc = result?.structuredContent;
      if (!sc) return;
      const hasOpenArgs = Boolean(sc.title || sc.subtitle || sc.platform || sc.template || sc.notePath);
      if (hasOpenArgs) {
        actionsRef.current.send({
          kind: 'open-cover',
          title: sc.title || '',
          subtitle: sc.subtitle || '',
          platform: sc.platform || '',
          template: sc.template || '',
          notePath: sc.notePath || '',
        });
      }
    };

    mcpApp
      .connect()
      .then(() => {
        if (!alive) return;
        const ctx = mcpApp.getHostContext();
        applyThemeContext(ctx || { theme: 'light' });
        currentLang = detectHostLanguage(ctx);
        setState({
          ready: true,
          api,
          hostLanguage: currentLang,
          error: '',
        });
      })
      .catch((e) => {
        if (!alive) return;
        setState((prev) => ({
          ...prev,
          error: e?.message || String(e),
        }));
      });

    return () => {
      alive = false;
      void runtimeRef.current?.dispose();
    };
  }, []);

  let body;
  if (state.error) {
    body = <p role="alert" className="qcover-dsh-error">{state.error}</p>;
  } else if (!state.ready) {
    body = (
      <div className="qcover-dsh-error" style={{ color: 'var(--text-muted)' }}>
        Loading Qiaomu Cover Design…
      </div>
    );
  } else {
    body = (
      <App
        api={state.api}
        language={state.hostLanguage}
        runtime={runtimeRef.current}
      />
    );
  }

  return (
    <div className="qcover-dsh-host qcover-dsh-surface" data-plugin="qiaomu-cover-design-agy">
      {body}
    </div>
  );
}

const mount = document.getElementById('app') || document.body;
createRoot(mount).render(<AgyRoot />);
