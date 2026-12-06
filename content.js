/* 二维码显露 - Content Script
 * 1. 扫描页面中的图片 / canvas，挑出近似正方形的候选
 * 2. 交给 background 解码（绕开跨域限制）
 * 3. 解码成功 → 把二维码原地替换成文本卡片
 */
(() => {
  if (window.__qrRevealInjected) return;
  window.__qrRevealInjected = true;

  const MIN_SIDE = 40;          // 小于这个尺寸不考虑
  const MAX_SIDE = 900;         // 超大图缩放后再解码
  const CONCURRENCY = 3;
  const BATCH_LIMIT = 200;      // 单次扫描最多处理的候选数

  const state = {
    enabled: true,
    autoScan: true,
    items: [],                  // { el, text, kind, src }
    seen: new WeakSet(),
    results: new Map(),         // 图片地址 -> 解码文本（null 表示确认不是二维码）
    observer: null,
  };

  /* ---------------- 工具 ---------------- */

  const svgIcon = (path, size = 13) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

  function pageIsDark() {
    const pick = (el) => {
      if (!el) return null;
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg && bg.match(/[\d.]+/g);
      if (m && m.length >= 3) {
        const alpha = m.length >= 4 ? parseFloat(m[3]) : 1;
        if (alpha > 0.5) return m.slice(0, 3).map(Number);
      }
      return null;
    };
    const rgb =
      pick(document.body) ||
      pick(document.documentElement) ||
      [255, 255, 255];
    return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 128;
  }

  function classify(text) {
    if (/^https?:\/\//i.test(text)) return 'link';
    if (/^(weixin|alipays?):\/\//i.test(text)) return 'app';
    if (/^WIFI:/i.test(text)) return 'wifi';
    if (/^(mailto:|tel:|smsto:)/i.test(text)) return 'contact';
    return 'text';
  }

  const KIND_LABEL = { link: '链接', app: 'APP 链接', wifi: 'Wi-Fi', contact: '联系方式', text: '文本' };

  function sizeOf(el) {
    const r = el.getBoundingClientRect();
    let w = r.width, h = r.height;
    if ((!w || !h) && el.naturalWidth) {
      w = el.naturalWidth;
      h = el.naturalHeight;
    }
    return { w, h };
  }

  function looksLikeQr(el) {
    const { w, h } = sizeOf(el);
    if (w < MIN_SIDE || h < MIN_SIDE) return false;
    const ratio = w / h;
    return ratio > 0.62 && ratio < 1.6;
  }

  /* ---------------- 解码通信 ---------------- */

  function decodeRemote(url) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'qrrev:decode', url }, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res && res.ok ? res.text : null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function decodeElement(el) {
    let src = '';
    if (el.tagName === 'IMG') {
      src = el.currentSrc || el.src || '';
    } else if (el.tagName === 'CANVAS') {
      try {
        src = el.toDataURL('image/png');
      } catch (e) {
        return null; // 画布被污染
      }
      if (!src || src.length < 200) return null;
    }
    if (!src) return null;

    const isFetchable = /^(https?:|data:)/i.test(src);
    if (isFetchable) {
      const text = await decodeRemote(src);
      if (text) return { text, src };
    }

    // 兜底：在页面里画一遍再解码（应对防盗链 / blob: / 需要鉴权的图）
    if (el.tagName === 'IMG' && el.naturalWidth > 0) {
      const dataUrl = rasterize(el);
      if (dataUrl) {
        const text = await decodeRemote(dataUrl);
        if (text) return { text, src };
      }
    }
    return null;
  }

  function rasterize(img) {
    try {
      const side = Math.min(MAX_SIDE, Math.max(img.naturalWidth, img.naturalHeight));
      const scale = side / Math.max(img.naturalWidth, img.naturalHeight);
      const w = Math.max(24, Math.round(img.naturalWidth * scale));
      const h = Math.max(24, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const out = c.toDataURL('image/png');
      return out && out.length > 200 ? out : null;
    } catch (e) {
      return null; // canvas 跨域污染
    }
  }

  /* ---------------- 替换 UI ---------------- */

  function buildCard(text, kind, width, height, onRestore) {
    const dark = pageIsDark();
    const box = document.createElement('div');
    box.className = 'qrrev-box';
    box.setAttribute('data-qrrev', 'box');
    box.style.setProperty('--qrrev-fg', dark ? '#e8eaed' : '#1f2328');
    box.style.setProperty('--qrrev-sub', dark ? '#9aa0a6' : '#6b7280');
    box.style.setProperty('--qrrev-bg', dark ? 'rgba(32,33,36,.96)' : 'rgba(255,255,255,.98)');
    box.style.setProperty('--qrrev-border', dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.13)');
    box.style.setProperty('--qrrev-soft', dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.04)');
    box.style.setProperty('--qrrev-accent', dark ? '#8ab4f8' : '#1a73e8');
    box.style.width = Math.round(Math.min(Math.max(width || 200, 150), 460)) + 'px';
    if (height && height > 90) box.style.minHeight = Math.round(Math.min(height * 0.4, 120)) + 'px';

    const top = document.createElement('div');
    top.className = 'qrrev-top';

    const badge = document.createElement('span');
    badge.className = 'qrrev-badge';
    badge.textContent = KIND_LABEL[kind] || '文本';

    const tools = document.createElement('div');
    tools.className = 'qrrev-tools';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'qrrev-btn';
    copyBtn.innerHTML = svgIcon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>') + '<span>复制</span>';

    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'qrrev-btn';
    restoreBtn.title = '恢复显示原来的二维码';
    restoreBtn.innerHTML = svgIcon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>', 12);

    tools.append(copyBtn, restoreBtn);
    top.append(badge, tools);

    const body = document.createElement('div');
    body.className = 'qrrev-body';

    let contentEl;
    if (kind === 'link' || kind === 'app') {
      contentEl = document.createElement('a');
      contentEl.href = text;
      contentEl.target = '_blank';
      contentEl.rel = 'noopener noreferrer';
      if (kind === 'app') contentEl.removeAttribute('href');
    } else {
      contentEl = document.createElement('span');
    }
    contentEl.className = 'qrrev-text' + (kind === 'link' || kind === 'app' ? ' qrrev-text--link' : '');
    contentEl.textContent = text;

    body.append(contentEl);
    box.append(top, body);

    copyBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ok = await copyText(text);
      copyBtn.classList.toggle('qrrev-btn--ok', ok);
      copyBtn.querySelector('span').textContent = ok ? '已复制' : '复制失败';
      setTimeout(() => {
        copyBtn.classList.remove('qrrev-btn--ok');
        copyBtn.querySelector('span').textContent = '复制';
      }, 1400);
    });

    restoreBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRestore();
    });

    return box;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e2) {
        return false;
      }
    }
  }

  function replaceElement(el, text, src) {
    const { w, h } = sizeOf(el);
    const kind = classify(text);

    const restore = () => {
      const box = el.__qrrevBox;
      if (box) box.remove();
      delete el.__qrrevBox;
      const prev = el.getAttribute('data-qrrev-prev-display');
      el.removeAttribute('data-qrrev-hidden');
      el.removeAttribute('data-qrrev-prev-display');
      if (prev !== null && prev !== '') el.style.setProperty('display', prev);
      else el.style.removeProperty('display');
      state.items = state.items.filter((i) => i.el !== el);
    };

    const card = buildCard(text, kind, w, h, restore);

    el.setAttribute('data-qrrev-prev-display', el.style.getPropertyValue('display') || '');
    el.setAttribute('data-qrrev-hidden', '1');
    el.style.setProperty('display', 'none', 'important');
    if (el.parentNode) el.parentNode.insertBefore(card, el.nextSibling);
    el.__qrrevBox = card;

    state.items.push({ el, text, kind, src });
  }

  function restoreAll() {
    document.querySelectorAll('[data-qrrev="box"]').forEach((b) => b.remove());
    document.querySelectorAll('[data-qrrev-hidden]').forEach((el) => {
      const prev = el.getAttribute('data-qrrev-prev-display');
      el.removeAttribute('data-qrrev-hidden');
      el.removeAttribute('data-qrrev-prev-display');
      if (prev) el.style.setProperty('display', prev);
      else el.style.removeProperty('display');
      delete el.__qrrevBox;
    });
    state.items = [];
    state.seen = new WeakSet();
    state.results.clear();
  }

  /* ---------------- 扫描调度 ---------------- */

  const queue = [];
  let active = 0;

  function pump() {
    while (active < CONCURRENCY && queue.length) {
      const el = queue.shift();
      active++;
      handle(el).finally(() => {
        active--;
        pump();
      });
    }
  }

  async function handle(el) {
    if (!el.isConnected || !state.enabled) return;
    if (el.__qrrevBox) return;
    if (!looksLikeQr(el) && !looksLikeQrByNatural(el)) return;

    const key = el.tagName === 'IMG' ? el.currentSrc || el.src : '';
    // 同一张图在页面上出现多次时，复用解码结果（不解第二次，但一样要替换）
    if (key && state.results.has(key)) {
      const cached = state.results.get(key);
      if (cached) replaceElement(el, cached, key);
      return;
    }

    const hit = await decodeElement(el);
    if (key) state.results.set(key, hit ? hit.text : null);
    if (!hit) return;
    if (!state.enabled || !el.isConnected || el.__qrrevBox) return;
    replaceElement(el, hit.text, hit.src || key);
  }

  function looksLikeQrByNatural(el) {
    if (el.tagName !== 'IMG' || !el.naturalWidth) return false;
    const ratio = el.naturalWidth / el.naturalHeight;
    return el.naturalWidth >= MIN_SIDE && el.naturalHeight >= MIN_SIDE && ratio > 0.62 && ratio < 1.6;
  }

  function collect(root) {
    const out = [];
    const nodes = root.querySelectorAll ? root.querySelectorAll('img, canvas') : [];
    let n = 0;
    for (const el of nodes) {
      if (n >= BATCH_LIMIT) break;
      if (state.seen.has(el)) continue;
      state.seen.add(el);
      if (el.closest('[data-qrrev="box"]')) continue;
      if (el.hasAttribute('data-qrrev-hidden')) continue; // 已被替换过
      // 明确标记为装饰的小图标直接跳过
      const { w } = sizeOf(el);
      if (w && w < MIN_SIDE) continue;
      out.push(el);
      n++;
    }
    return out;
  }

  function scan(root = document) {
    if (!state.enabled) return;
    const list = collect(root);
    if (!list.length) return;
    queue.push(...list);
    pump();
  }

  let scanTimer = null;
  function scheduleScan() {
    if (!state.enabled || !state.autoScan) return;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => scan(document), 600);
  }

  function startObserver() {
    if (state.observer) return;
    state.observer = new MutationObserver((muts) => {
      let relevant = false;
      for (const m of muts) {
        if (m.type === 'attributes') {
          const t = m.target;
          if (t && t.tagName === 'IMG' && !t.hasAttribute('data-qrrev-hidden')) {
            relevant = true;
            break;
          }
          continue;
        }
        for (const node of m.addedNodes) {
          if (node.nodeType === 1) {
            if (node.tagName === 'IMG' || node.tagName === 'CANVAS') {
              relevant = true;
              break;
            }
            if (node.querySelector && node.querySelector('img, canvas')) {
              relevant = true;
              break;
            }
          }
        }
        if (relevant) break;
      }
      if (relevant) scheduleScan();
    });
    state.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset'],
    });
  }

  /* ---------------- 启动 & 消息 ---------------- */

  function boot() {
    chrome.storage.local.get({ enabled: true, autoScan: true }, (cfg) => {
      state.enabled = !!cfg.enabled;
      state.autoScan = !!cfg.autoScan;
      if (!state.enabled) return;
      // 首次扫描无条件执行，"跟随页面变化"只决定是否监听后续 DOM
      const kick = () => scan(document);
      if ('requestIdleCallback' in window) requestIdleCallback(kick, { timeout: 2500 });
      else setTimeout(kick, 800);
      if (state.autoScan) startObserver();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.enabled) {
        state.enabled = !!changes.enabled.newValue;
        if (!state.enabled) restoreAll();
        else scan(document);
      }
      if (changes.autoScan) {
        state.autoScan = !!changes.autoScan.newValue;
        if (state.autoScan) {
          startObserver();
          scan(document);
        }
      }
    });

    try {
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg) return false;
        if (msg.type === 'qrrev:rescan') {
          state.seen = new WeakSet();
          state.results.clear();
          scan(document);
          sendResponse({ ok: true, count: state.items.length });
          return false;
        }
        if (msg.type === 'qrrev:restore') {
          restoreAll();
          sendResponse({ ok: true, count: 0 });
          return false;
        }
        if (msg.type === 'qrrev:stats') {
          sendResponse({
            ok: true,
            enabled: state.enabled,
            autoScan: state.autoScan,
            pending: queue.length + active,
            items: state.items.map((i) => ({ text: i.text, kind: i.kind })),
          });
          return false;
        }
        return false;
      });
    } catch (e) {
      /* 扩展更新后旧上下文失效，忽略 */
    }
  }

  boot();
})();
