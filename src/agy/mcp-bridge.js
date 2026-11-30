function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  throw new TypeError('Unsupported buffer input');
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(input) {
  const bytes = toUint8Array(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out.buffer;
}

function sha1Bytes(input) {
  const bytes = toUint8Array(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rotl = (n, s) => ((n << s) | (n >>> (32 - s))) >>> 0;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i += 1) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f;
      let k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out.buffer;
}

export function sha256Hex(buffer) {
  return [...new Uint8Array(sha256Bytes(buffer))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function createSubtleDigestShim() {
  return {
    async digest(algorithm, data) {
      const name = String(typeof algorithm === 'string' ? algorithm : algorithm?.name || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      if (name === 'SHA256') return sha256Bytes(data);
      if (name === 'SHA1') return sha1Bytes(data);
      throw new Error(`Unsupported digest algorithm in opaque origin shim: ${algorithm}`);
    },
  };
}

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
  if (c && !c.subtle) {
    try {
      Object.defineProperty(c, 'subtle', { value: createSubtleDigestShim(), configurable: true });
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

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

async function uploadPreviewBase64(base64, preview, fetchImpl = fetch) {
  const bytes = base64ToBytes(base64);
  const url = `${preview.origin}/upload?token=${encodeURIComponent(preview.token)}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  if (!res.ok) {
    throw new Error(`Preview upload failed: HTTP ${res.status}`);
  }
  const parsed = await res.json();
  if (!parsed?.uploadId) {
    throw new Error('Preview upload returned no uploadId');
  }
  return parsed.uploadId;
}

export function mcpRemoteApi(
  app,
  methods,
  { toolName = 'host_rpc', maxConcurrent = 3, fetchImpl = fetch, onExportFile, preview } = {},
) {
  const enqueue = createConcurrencyQueue(maxConcurrent);
  return Object.fromEntries(
    methods.map((method) => [
      method,
      (...args) =>
        enqueue(async () => {
          let callArgs = args;
          const previewCfg = preview || globalThis.__QCOVER_PREVIEW__;
          if (
            (method === 'fileWrite' || method === 'exportFile') &&
            typeof args[0]?.base64 === 'string' &&
            args[0].base64.length > 650_000 &&
            previewCfg?.origin &&
            previewCfg?.token
          ) {
            const uploadId = await uploadPreviewBase64(args[0].base64, previewCfg, fetchImpl);
            callArgs = [{ ...args[0], base64: undefined, uploadId }, ...args.slice(1)];
          }
          const result = await app.callServerTool({
            name: toolName,
            arguments: { method, args: callArgs },
          });
          if (result?.isError) {
            const msg = result.content?.[0]?.text || `Host operation failed: ${method}`;
            throw new Error(msg);
          }
          const payload = result?.structuredContent;
          if (payload?.ok === true) {
            let value = payload.value;
            if (
              (method === 'fileRead' || method === 'folderImageData' || method === 'request') &&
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
