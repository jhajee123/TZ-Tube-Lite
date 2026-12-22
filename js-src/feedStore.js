import { getProfileKey } from './profileManager.js';
import { encodeQrMatrix } from './qr.js';

function bridge() {
  return typeof window !== 'undefined' ? window.tzBridge : null;
}

function parseBridgeJson(raw, fallback) {
  if (!raw) return fallback;
  const rawParse = (typeof window !== 'undefined' && window.__tzRawJsonParse) || JSON.parse;
  try {
    return rawParse(raw);
  } catch {
    return fallback;
  }
}

let _stateCacheBridge = null;
let _stateCache = null;
let _stateCacheAt = 0;
let _channelIdSet = null;
let _watchCacheBridge = null;
let _watchCacheKey = '';
let _watchCache = null;
let _watchCacheAt = 0;

export function invalidateFeedStoreCache() {
  _stateCacheBridge = null;
  _stateCache = null;
  _stateCacheAt = 0;
  _channelIdSet = null;
  _watchCacheBridge = null;
  _watchCache = null;
  _watchCacheAt = 0;
}

export function extractChannelId(raw) {
  if (!raw) return '';
  const m = String(raw).trim().match(/(UC[A-Za-z0-9_-]{20,26})/);
  return m ? m[1] : '';
}

export function getStoreState() {
  const b = bridge();
  if (b?.getStateJson) {
    const parsed = parseBridgeJson(b.getStateJson(), null);
    if (parsed && typeof parsed === 'object') {
      const channels = Array.isArray(parsed.channels) ? parsed.channels : [];
      const groups = Array.isArray(parsed.groups) ? parsed.groups : [];
      const channelGroups = {};
      const idSet = new Set();
      for (const ch of channels) {
        if (ch?.id) {
          idSet.add(ch.id);
          channelGroups[ch.id] = Array.isArray(ch.groups) ? ch.groups : [];
        }
      }
      if (parsed.channelGroups && typeof parsed.channelGroups === 'object') {
        for (const [k, v] of Object.entries(parsed.channelGroups)) {
          if (Array.isArray(v)) channelGroups[k] = v;
        }
      }
      _stateCacheBridge = b;
      _stateCache = { channels, groups, channelGroups };
      _stateCacheAt = Date.now();
      _channelIdSet = idSet;
      return _stateCache;
    }
  }
  return { channels: [], groups: [], channelGroups: {} };
}

export function hasChannel(channelId) {
  const cid = extractChannelId(channelId);
  if (!cid) return false;
  const b = bridge();
  const now = Date.now();
  if (!_channelIdSet || _stateCacheBridge !== b || now - _stateCacheAt > 2000) {
    getStoreState();
  }
  return !!_channelIdSet?.has(cid);
}

export function addChannel(channelIdOrUrl, name) {
  const b = bridge();
  if (!b?.addChannel) return false;
  const ok = !!b.addChannel(String(channelIdOrUrl || ''), String(name || ''));
  invalidateFeedStoreCache();
  return ok;
}

export function removeChannel(channelId) {
  const b = bridge();
  if (!b?.removeChannel) return false;
  const ok = !!b.removeChannel(String(channelId || ''));
  invalidateFeedStoreCache();
  return ok;
}

export function createGroup(name) {
  const b = bridge();
  if (!b?.createGroup) return '';
  const id = b.createGroup(String(name || '')) || '';
  invalidateFeedStoreCache();
  return id;
}

export function renameGroup(groupId, newName) {
  const b = bridge();
  if (!b?.renameGroup) return false;
  const ok = !!b.renameGroup(String(groupId || ''), String(newName || ''));
  invalidateFeedStoreCache();
  return ok;
}

export function deleteGroup(groupId) {
  const b = bridge();
  if (!b?.deleteGroup) return false;
  const ok = !!b.deleteGroup(String(groupId || ''));
  invalidateFeedStoreCache();
  return ok;
}

export function setChannelGroups(channelId, groupIds) {
  const b = bridge();
  if (!b?.setChannelGroups) return;
  b.setChannelGroups(String(channelId || ''), (groupIds || []).join(','));
  invalidateFeedStoreCache();
}

export function getWatchStates() {
  const b = bridge();
  const key = getProfileKey();
  const now = Date.now();
  if (_watchCache && _watchCacheBridge === b && _watchCacheKey === key && now - _watchCacheAt < 3000) {
    return _watchCache;
  }
  if (!b?.getWatchStatesJson) return {};
  const parsed = parseBridgeJson(b.getWatchStatesJson(key), {});
  _watchCacheBridge = b;
  _watchCacheKey = key;
  _watchCache = parsed && typeof parsed === 'object' ? parsed : {};
  _watchCacheAt = now;
  return _watchCache;
}

export function recordWatchProgress(videoId, progressSec, durationSec, completed) {
  const b = bridge();
  if (!b?.setWatchState || !videoId) return;
  const key = getProfileKey();
  const p = Math.max(0, Math.floor(progressSec || 0));
  const d = Math.max(0, Math.floor(durationSec || 0));
  const c = !!completed;
  try {
    b.setWatchState(key, String(videoId), p, d, c);
    if (_watchCache && _watchCacheKey === key) {
      _watchCache[String(videoId)] = { p, d, c: c ? 1 : 0 };
    }
  } catch {}
}

export function getCachedChannels(channelIds) {
  const b = bridge();
  if (!b?.getCachedFeedJson || !channelIds?.length) return {};
  return parseBridgeJson(b.getCachedFeedJson(channelIds.join(',')), {}) || {};
}

export function putCachedChannel(channelId, fetchedAt, payload) {
  const b = bridge();
  if (!b?.putCachedFeed || !channelId || !payload) return;
  try {
    b.putCachedFeed(channelId, fetchedAt, JSON.stringify(payload));
  } catch {}
}

export function clearFeedCache() {
  const b = bridge();
  try { b?.clearFeedCache?.(); } catch {}
}

export function exportNewPipeJson() {
  return bridge()?.exportNewPipeJson?.() || '{"app_version":"0.29.3","app_version_int":1017,"subscriptions":[]}';
}

export function exportBackupJson() {
  return bridge()?.exportBackupJson?.() || '{}';
}

export function saveExportToDownloads(fileName, content) {
  return bridge()?.saveExportToDownloads?.(fileName, content) || 'ERR:Bridge unavailable';
}

export function readImportFromAppStorage() {
  return bridge()?.readImportFromAppStorage?.() || '';
}

export function previewImport(raw) {
  try {
    return JSON.parse(bridge()?.previewImport?.(raw) || '{"ok":false}');
  } catch {
    return { ok: false, error: 'Failed to parse preview' };
  }
}

export function applyImport(mode, raw) {
  invalidateFeedStoreCache();
  return parseBridgeJson(bridge()?.applyImport?.(mode, raw), { ok: false, error: 'Import failed' });
}

export function createManualBackup(reason) {
  return parseBridgeJson(bridge()?.createManualBackup?.(reason || 'manual'), { ok: false });
}

export function listBackups() {
  return parseBridgeJson(bridge()?.listBackupsJson?.(), []);
}

export function restoreBackup(backupId) {
  invalidateFeedStoreCache();
  return parseBridgeJson(bridge()?.restoreBackup?.(backupId), { ok: false });
}

export function startWifiTransfer() {
  return parseBridgeJson(bridge()?.startWifiTransfer?.(), { running: false });
}

export function stopWifiTransfer() {
  try { bridge()?.stopWifiTransfer?.(); } catch {}
}

export function getWifiTransferStatus() {
  return parseBridgeJson(bridge()?.getWifiTransferStatusJson?.(), { running: false });
}

export function confirmPendingWifiImport(mode) {
  invalidateFeedStoreCache();
  return parseBridgeJson(bridge()?.confirmPendingWifiImport?.(mode), { ok: false });
}

export function discardPendingWifiImport() {
  try { bridge()?.discardPendingWifiImport?.(); } catch {}
}

export function getDiagnostics() {
  return parseBridgeJson(bridge()?.getDiagnosticsJson?.(), {});
}

export function clearAppCache() {
  try {
    return JSON.parse(bridge()?.clearAppCache?.() || '{}');
  } catch {
    return {};
  }
}

export function nativeShowQr(url, title = 'Scan QR on Phone') {
  try {
    const b = bridge();
    if (!b?.showQrDialog || !url) return false;
    const grid = encodeQrMatrix(String(url));
    let bits = '';
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        bits += grid[r][c] ? '1' : '0';
      }
    }
    return Boolean(b.showQrDialog(bits, grid.length, String(url), String(title)));
  } catch {
    return false;
  }
}

export function nativeDismissQr() {
  try {
    bridge()?.dismissQrDialog?.();
  } catch {}
}

export function confirmPickedImport(mode) {
  try {
    return JSON.parse(bridge()?.confirmPickedImport?.(mode) || '{"ok":false}');
  } catch {
    return { ok: false };
  }
}

export function nativePickImportFile() {
  return new Promise((resolve) => {
    const b = bridge();
    let started = false;
    try {
      if (b?.pickImportFile && b?.pollFilePickResult) {
        started = Boolean(b.pickImportFile());
      }
    } catch {}
    if (!started) {
      resolve({ status: 'no_picker' });
      return;
    }
    const deadline = Date.now() + 180000;
    const timer = setInterval(() => {
      try {
        const res = String(b.pollFilePickResult() || 'pending');
        if (res === 'pending') {
          if (Date.now() > deadline) {
            clearInterval(timer);
            resolve({ status: 'cancelled' });
          }
          return;
        }
        clearInterval(timer);
        if (res.startsWith('preview:')) {
          try {
            resolve({ status: 'preview', preview: JSON.parse(res.slice('preview:'.length)) });
          } catch {
            resolve({ status: 'error', error: 'Invalid preview data' });
          }
        } else if (res.startsWith('error:')) {
          resolve({ status: 'error', error: res.slice('error:'.length) });
        } else if (res === 'no_picker' || res === 'idle') {
          resolve({ status: 'no_picker' });
        } else {
          resolve({ status: 'cancelled' });
        }
      } catch {
        clearInterval(timer);
        resolve({ status: 'error', error: 'File picker error' });
      }
    }, 200);
  });
}

export function nativePromptText(title, hint = '', initialValue = '', multiline = false) {
  return new Promise((resolve) => {
    const b = bridge();
    let started = false;
    try {
      if (multiline && b?.promptTextWithOptions && b?.pollPromptResult) {
        started = Boolean(b.promptTextWithOptions(String(title || 'Enter value'), String(hint || ''), String(initialValue || ''), true));
      } else if (b?.promptText && b?.pollPromptResult) {
        started = Boolean(b.promptText(String(title || 'Enter value'), String(hint || ''), String(initialValue || '')));
      }
    } catch {}
    if (!started) {
      try {
        if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
          const val = window.prompt(String(title || 'Enter value'), String(initialValue || ''));
          resolve(val == null ? null : String(val));
          return;
        }
      } catch {}
      resolve(null);
      return;
    }

    const deadline = Date.now() + 120000;
    const timer = setInterval(() => {
      try {
        const res = String(b.pollPromptResult() || 'pending');
        if (res.startsWith('submitted:')) {
          clearInterval(timer);
          resolve(res.slice('submitted:'.length));
          return;
        }
        if (res === 'cancelled' || res === 'unavailable' || res === 'idle') {
          clearInterval(timer);
          resolve(null);
          return;
        }
      } catch {
        clearInterval(timer);
        resolve(null);
        return;
      }
      if (Date.now() > deadline) {
        clearInterval(timer);
        try { b.dismissPrompt?.(); } catch {}
        resolve(null);
      }
    }, 150);
  });
}
