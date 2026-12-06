/* 二维码显露 - Popup */

const $ = (id) => document.getElementById(id);
const KIND_LABEL = { link: '链接', app: 'APP', wifi: 'WiFi', contact: '联系', text: '文本' };

let activeTab = null;
let refreshTimer = null;
let latestItems = [];

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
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

function sendToTab(msg) {
  return new Promise((resolve) => {
    if (!activeTab || !activeTab.id) return resolve(null);
    try {
      chrome.tabs.sendMessage(activeTab.id, msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

function renderEmpty(text) {
  $('list').innerHTML = `<div class="empty">${text}</div>`;
}

function renderItems(items) {
  const list = $('list');
  if (!items || !items.length) {
    renderEmpty('还没有识别到二维码<br />打开含二维码的页面试试');
    return;
  }
  list.innerHTML = '';
  items.slice(0, 40).forEach((item) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.title = '点击复制';

    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = KIND_LABEL[item.kind] || '文本';

    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.textContent = item.text;

    row.append(tag, txt);
    row.addEventListener('click', async () => {
      await copyToClipboard(item.text);
      const old = txt.textContent;
      txt.textContent = '✓ 已复制到剪贴板';
      txt.style.color = '#0f9d58';
      setTimeout(() => {
        txt.textContent = old;
        txt.style.color = '';
      }, 1000);
    });
    list.appendChild(row);
  });
}

async function refresh() {
  const stats = await sendToTab({ type: 'qrrev:stats' });
  if (!stats) {
    renderEmpty('当前页面不支持扫描<br /><span style="opacity:.75">（浏览器设置页 / 应用商店等受保护页面）</span>');
    $('count').textContent = '0';
    return;
  }
  $('count').textContent = String(stats.items.length);
  latestItems = stats.items || [];
  $('copyAll').hidden = latestItems.length < 2;
  renderItems(stats.items);
  $('enabled').checked = !!stats.enabled;
  $('autoScan').checked = !!stats.autoScan;
  $('autoScan').disabled = !stats.enabled;
}

function scheduleRefresh(delay = 1200) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, delay);
}

document.addEventListener('DOMContentLoaded', async () => {
  const cfg = await chrome.storage.local.get({ enabled: true, autoScan: true });
  $('enabled').checked = !!cfg.enabled;
  $('autoScan').checked = !!cfg.autoScan;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  await refresh();

  $('enabled').addEventListener('change', async (e) => {
    const on = e.target.checked;
    await chrome.storage.local.set({ enabled: on });
    $('autoScan').disabled = !on;
    scheduleRefresh(on ? 2000 : 150);
  });

  $('autoScan').addEventListener('change', async (e) => {
    await chrome.storage.local.set({ autoScan: e.target.checked });
  });

  $('copyAll').addEventListener('click', async () => {
    if (!latestItems.length) return;
    const btn = $('copyAll');
    const ok = await copyToClipboard(latestItems.map((i) => i.text).join('\n'));
    const old = btn.textContent;
    btn.textContent = ok ? `已复制 ${latestItems.length} 条` : '复制失败';
    setTimeout(() => {
      btn.textContent = old;
    }, 1400);
  });

  $('rescan').addEventListener('click', async () => {
    const btn = $('rescan');
    btn.disabled = true;
    await sendToTab({ type: 'qrrev:rescan' });
    scheduleRefresh(3500);
    setTimeout(() => {
      btn.disabled = false;
    }, 1200);
  });

  $('restore').addEventListener('click', async () => {
    await sendToTab({ type: 'qrrev:restore' });
    $('count').textContent = '0';
    renderEmpty('已恢复全部二维码');
  });
});
