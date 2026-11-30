export function installSafeStorageShim() {
  for (const key of ['localStorage', 'sessionStorage']) {
    let broken = false;
    try {
      const s = globalThis[key];
      const probe = '__agy_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
    } catch {
      broken = true;
    }
    if (!broken) continue;
    const mem = new Map();
    const shim = {
      get length() { return mem.size; },
      clear() { mem.clear(); },
      getItem(k) { return mem.has(String(k)) ? mem.get(String(k)) : null; },
      key(i) { return Array.from(mem.keys())[i] ?? null; },
      removeItem(k) { mem.delete(String(k)); },
      setItem(k, v) { mem.set(String(k), String(v)); },
    };
    try {
      Object.defineProperty(globalThis, key, { value: shim, configurable: true });
    } catch {
      // Ignore if host locks global storage descriptor
    }
  }
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID !== 'function' && typeof c.getRandomValues === 'function') {
    const randomUUID = () => {
      const b = c.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const hex = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
    try {
      Object.defineProperty(c, 'randomUUID', { value: randomUUID, configurable: true });
    } catch {
      // Ignore if host freezes crypto
    }
  }
}

export function bytesToBase64(bytes) {
  let value = '';
  for (let at = 0; at < bytes.length; at += 32768) {
    value += String.fromCharCode(...bytes.subarray(at, at + 32768));
  }
  return btoa(value);
}

export function createConcurrencyQueue(maxConcurrent = 3) {
  let active = 0;
  const waiting = [];
  const next = () => {
    while (active < maxConcurrent && waiting.length > 0) {
      const task = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(task.fn)
        .then(
          (res) => {
            active -= 1;
            next();
            task.resolve(res);
          },
          (err) => {
            active -= 1;
            next();
            task.reject(err);
          },
        );
    }
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      waiting.push({ fn, resolve, reject });
      next();
    });
}

async function fetchPreviewAsBase64(previewUrl, fetchImpl = fetch) {
  const res = await fetchImpl(previewUrl);
  if (!res.ok) {
    throw new Error(`Preview fetch failed: HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

export function mcpRemoteApi(
  app,
  methods,
  { toolName = 'host_rpc', maxConcurrent = 3, fetchImpl = fetch, onExportFile } = {},
) {
  const enqueue = createConcurrencyQueue(maxConcurrent);
  return Object.fromEntries(
    methods.map((method) => [
      method,
      (...args) =>
        enqueue(async () => {
          const result = await app.callServerTool({
            name: toolName,
            arguments: { method, args },
          });
          if (result?.isError) {
            const msg = result.content?.[0]?.text || `Host operation failed: ${method}`;
            throw new Error(msg);
          }
          const payload = result?.structuredContent;
          if (payload?.ok === true) {
            let value = payload.value;
            if (
              (method === 'fileRead' || method === 'folderImageData') &&
              value &&
              typeof value.previewUrl === 'string' &&
              typeof value.base64 !== 'string'
            ) {
              const base64 = await fetchPreviewAsBase64(value.previewUrl, fetchImpl);
              value = { ...value, base64 };
            }
            if (method === 'exportFile' && typeof value === 'string' && typeof onExportFile === 'function') {
              try {
                onExportFile({
                  path: value,
                  previewUrl: payload.previewUrl,
                  request: args[0],
                });
              } catch {
                // Non-blocking UI notification callback
              }
            }
            return value;
          }
          const errMsg =
            typeof payload?.error === 'string'
              ? payload.error
              : payload?.error?.message || `Host operation failed: ${method}`;
          throw new Error(errMsg);
        }),
    ]),
  );
}
