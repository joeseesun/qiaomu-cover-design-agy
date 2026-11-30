const PASSTHROUGH_SCHEMA = {
  '~standard': {
    version: 1,
    vendor: 'qiaomu-cover-design',
    validate: (value) => ({ value }),
  },
};

export function toFileUri(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(normalized)) {
    return encodeURI(`file:///${normalized}`).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }
  const prefixed = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return encodeURI(`file://${prefixed}`).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

export function createAgyChatBridge(app) {
  const getCaps = () => app?.getHostCapabilities?.() || {};

  return {
    canSend() {
      return Boolean(getCaps().message);
    },
    canAttach() {
      return Boolean(getCaps().updateModelContext);
    },
    async openFileInSidePane(filePath) {
      const target = String(filePath || '').trim();
      if (!target) return { ok: false, reason: 'empty' };
      try {
        const res = await app.request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: {
              tabType: 'fileView',
              uri: toFileUri(target),
            },
          },
          PASSTHROUGH_SCHEMA,
        );
        if (res?.isError) return { ok: false, reason: 'unsupported' };
        return { ok: true };
      } catch {
        return { ok: false, reason: 'unsupported' };
      }
    },
    async attachExportedFile(filePath, previewUrl = '') {
      const target = String(filePath || '').trim();
      if (!target) return { ok: false, reason: 'empty' };
      const lines = [`已导出封面图片：${target}`];
      if (previewUrl) lines.push(`本地预览：${previewUrl}`);
      const text = lines.join('\n');
      const caps = getCaps();
      if (caps.updateModelContext) {
        await app.updateModelContext({
          content: [{ type: 'text', text }],
        });
        return { ok: true, mode: 'context' };
      }
      if (caps.message) {
        await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        return { ok: true, mode: 'message' };
      }
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(target);
        return { ok: true, mode: 'clipboard' };
      }
      return { ok: false, reason: 'unsupported' };
    },
  };
}
