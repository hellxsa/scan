/* 二维码显露 - Service Worker
 * 负责把图片取回来解码（扩展有 host_permissions，可绕开页面 CORS 限制）
 */
importScripts('vendor/jsQR.js');

const cache = new Map(); // url -> { text } | { text: null }
const MAX_CACHE = 500;

function cacheSet(key, val) {
  if (cache.size >= MAX_CACHE) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, val);
}

async function toBitmap(url) {
  const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const blob = await res.blob();
  if (!blob.size) throw new Error('empty');
  return await createImageBitmap(blob);
}

/** 图像二值化预处理：轻微提升对比度，能明显改善低清二维码的识别率 */
function sharpen(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  }
  const avg = sum / (d.length / 4);
  const low = avg * 0.72;
  const high = avg * 1.28;
  const range = Math.max(1, high - low);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    let v = ((g - low) / range) * 255;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return img;
}

async function decodeWithNative(bitmap) {
  if (typeof BarcodeDetector === 'undefined') return null;
  try {
    const supported = await BarcodeDetector.getSupportedFormats();
    if (!supported.includes('qr_code')) return null;
    const det = new BarcodeDetector({ formats: ['qr_code'] });
    const codes = await det.detect(bitmap);
    if (codes && codes.length && codes[0].rawValue) return codes[0].rawValue;
  } catch (e) {
    /* 忽略，交给 jsQR */
  }
  return null;
}

async function decode(url) {
  if (!url) return null;
  if (cache.has(url)) return cache.get(url);

  let bitmap = null;
  try {
    bitmap = await toBitmap(url);
  } catch (e) {
    cacheSet(url, null);
    return null;
  }

  const maxSide = 1000;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  // 太小的图基本不可能是二维码
  if (w < 24 || h < 24) {
    cacheSet(url, null);
    return null;
  }

  let text = await decodeWithNative(bitmap);

  if (!text) {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bitmap, 0, 0, w, h);

    // 第一遍：原图
    let raw = ctx.getImageData(0, 0, w, h);
    let hit = jsQR(raw.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (hit && hit.data) {
      text = hit.data;
    } else {
      // 第二遍：增强对比度后再试
      try {
        raw = sharpen(ctx, w, h);
        hit = jsQR(raw.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (hit && hit.data) text = hit.data;
      } catch (e) {
        /* ignore */
      }
    }
  }

  if (bitmap.close) bitmap.close();

  const result = text ? { text } : null;
  cacheSet(url, result);
  return result;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'qrrev:decode') {
    decode(msg.url)
      .then((r) => sendResponse({ ok: true, text: r ? r.text : null }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message) }));
    return true; // 异步响应
  }
  if (msg && msg.type === 'qrrev:clearCache') {
    cache.clear();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});
