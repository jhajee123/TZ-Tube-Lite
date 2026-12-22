import { SEVEN_DAYS_SEC, BATCH_SIZE, configRead, configWrite } from './config.js';
import { transformJson, isShortItem } from './adblock.js';
import {
  captureInnerTubeRequest,
  inspectAccountResponse,
  getAuthenticatedClientConfig,
  getRestrictionStatus
} from './profileManager.js';
import {
  getCachedChannels,
  putCachedChannel,
  getWatchStates,
  extractChannelId,
  getStoreState
} from './feedStore.js';
import { showToast } from './ytUI.js';

export const FEED_REFRESH_TTL_MS = 15 * 60 * 1000;
export { SEVEN_DAYS_SEC, BATCH_SIZE };
const VIDEOS_TAB_PARAMS = 'EgZ2aWRlb3PyBgQKAjoA';
const LIVE_TAB_PARAMS = 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D';

function decodeBodyToString(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  try {
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return new TextDecoder('utf-8').decode(body);
    }
  } catch {}
  return '';
}

function isMyFeedBrowsePayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  if (parsed.browseId === 'FEtt_myfeed') return true;
  return typeof parsed.continuation === 'string' && parsed.continuation.startsWith('TZMF_');
}

function isHistoryAliasPayload(parsed) {
  return parsed?.browseId === 'FEtt_history';
}

function shouldCancelMyFeedOnBrowse(bodyStr) {
  try {
    const p = JSON.parse(bodyStr || '{}');
    return Boolean(p?.browseId && p.browseId !== 'FEtt_myfeed' && p.browseId !== 'FEhistory' && !String(p.browseId).startsWith('UC'));
  } catch {
    return false;
  }
}

const origFetch = typeof window !== 'undefined' ? window.fetch?.bind(window) : null;
if (typeof window !== 'undefined' && origFetch && !window.__tzFetchHooked) {
  window.__tzFetchHooked = true;
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input?.url || String(input || ''));
    if (url.includes('/youtubei/v1/')) {
      try {
        let bodyStr = decodeBodyToString(init?.body);
        if (!bodyStr && typeof Request !== 'undefined' && input instanceof Request) {
          bodyStr = await input.clone().text().catch(() => '');
        }
        const hdrs = init?.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : null);
        captureInnerTubeRequest(url, hdrs, bodyStr);

        if (url.includes('/youtubei/v1/browse') && (bodyStr.includes('FEtt_myfeed') || bodyStr.includes('TZMF_') || bodyStr.includes('FEtt_history'))) {
          const parsed = JSON.parse(bodyStr);
          if (isMyFeedBrowsePayload(parsed) || isHistoryAliasPayload(parsed)) {
            let payload;
            try {
              payload = isHistoryAliasPayload(parsed)
                ? await handleHistoryBrowseRequest()
                : await handleMyFeedBrowseRequest(parsed);
            } catch (err) {
              console.error('TZ-TubeLite browse handler error:', err);
              payload = buildMyFeedErrorBrowse('Unable to load feed right now');
            }
            return new Response(JSON.stringify(payload), {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=UTF-8' }
            });
          }
        }
        if (url.includes('/youtubei/v1/browse') && shouldCancelMyFeedOnBrowse(bodyStr)) {
          cancelActiveMyFeedSession();
        }
      } catch {}
    }

    const resp = await origFetch(input, init);
    if (url.includes('/youtubei/v1/guide') || url.includes('/youtubei/v1/account/')) {
      try {
        const txt = await resp.clone().text();
        const data = transformJson(JSON.parse(txt));
        inspectAccountResponse(url, data);
        return new Response(JSON.stringify(data), {
          status: resp.status,
          statusText: resp.statusText,
          headers: resp.headers
        });
      } catch {}
    }
    return resp;
  };
}

if (typeof XMLHttpRequest !== 'undefined' && !XMLHttpRequest.prototype.__tzHooked) {
  XMLHttpRequest.prototype.__tzHooked = true;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origAbort = XMLHttpRequest.prototype.abort;
  const origSetHdr = XMLHttpRequest.prototype.setRequestHeader;
  const origGetRespHdr = XMLHttpRequest.prototype.getResponseHeader;
  const origGetAllRespHdrs = XMLHttpRequest.prototype.getAllResponseHeaders;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__tzUrl = String(url || '');
    this.__tzHeaders = {};
    this.__tzAborted = false;
    this.__tzMockHeaders = null;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.abort = function () {
    this.__tzAborted = true;
    return origAbort.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (this.__tzHeaders && k) this.__tzHeaders[k] = v;
    return origSetHdr.apply(this, arguments);
  };
  XMLHttpRequest.prototype.getResponseHeader = function (name) {
    if (this.__tzMockHeaders) {
      const k = String(name || '').toLowerCase();
      return k in this.__tzMockHeaders ? this.__tzMockHeaders[k] : null;
    }
    return origGetRespHdr ? origGetRespHdr.apply(this, arguments) : null;
  };
  XMLHttpRequest.prototype.getAllResponseHeaders = function () {
    if (this.__tzMockHeaders) {
      return Object.entries(this.__tzMockHeaders).map(([k, v]) => `${k}: ${v}\r\n`).join('');
    }
    return origGetAllRespHdrs ? origGetAllRespHdrs.apply(this, arguments) : '';
  };
  XMLHttpRequest.prototype.send = function (body) {
    const url = this.__tzUrl || '';
    const bodyStr = url.includes('/youtubei/v1/') ? decodeBodyToString(body) : '';
    if (bodyStr) {
      captureInnerTubeRequest(url, this.__tzHeaders, bodyStr);
      if (url.includes('/youtubei/v1/browse') && (bodyStr.includes('FEtt_myfeed') || bodyStr.includes('TZMF_') || bodyStr.includes('FEtt_history'))) {
        try {
          const parsed = JSON.parse(bodyStr);
          if (isMyFeedBrowsePayload(parsed) || isHistoryAliasPayload(parsed)) {
            const xhr = this;
            const job = isHistoryAliasPayload(parsed)
              ? handleHistoryBrowseRequest()
              : handleMyFeedBrowseRequest(parsed);
            job
              .catch((err) => {
                console.error('TZ-TubeLite browse XHR handler error:', err);
                return buildMyFeedErrorBrowse('Unable to load feed right now');
              })
              .then((data) => {
                if (xhr.__tzAborted) return;
                const str = JSON.stringify(data);
                xhr.__tzMockHeaders = { 'content-type': 'application/json; charset=UTF-8' };
                let respVal = str;
                if (xhr.responseType === 'json') respVal = data;
                else if (xhr.responseType === 'arraybuffer') respVal = new TextEncoder().encode(str).buffer;
                try {
                  Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
                  Object.defineProperty(xhr, 'status', { value: 200, configurable: true });
                  Object.defineProperty(xhr, 'statusText', { value: 'OK', configurable: true });
                  Object.defineProperty(xhr, 'responseURL', { value: xhr.__tzUrl || 'https://www.youtube.com/youtubei/v1/browse', configurable: true });
                  Object.defineProperty(xhr, 'responseText', { value: str, configurable: true });
                  Object.defineProperty(xhr, 'response', { value: respVal, configurable: true });
                } catch {}
                if (typeof XMLHttpRequest !== 'undefined' && xhr instanceof XMLHttpRequest) {
                  try { xhr.dispatchEvent(new Event('readystatechange')); } catch {}
                  try { xhr.dispatchEvent(new ProgressEvent('load')); } catch {}
                  try { xhr.dispatchEvent(new ProgressEvent('loadend')); } catch {}
                } else {
                  try { xhr.onreadystatechange?.(); } catch {}
                  try { xhr.onload?.(); } catch {}
                }
              });
            return;
          }
        } catch {}
      }
      if (url.includes('/youtubei/v1/browse') && shouldCancelMyFeedOnBrowse(bodyStr)) {
        cancelActiveMyFeedSession();
      }
    }
    return origSend.apply(this, arguments);
  };
}

async function innertubePost(path, payload, { forceWeb = true, signal = null, timeoutMs = 6500 } = {}) {
  const fetchImpl = origFetch || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) return null;
  const cfg = getAuthenticatedClientConfig(forceWeb);
  const qs = cfg.apiKey ? `?key=${encodeURIComponent(cfg.apiKey)}` : '';

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) return null;
    const reqAc = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onAbort = () => reqAc?.abort();
    if (signal && reqAc) signal.addEventListener('abort', onAbort, { once: true });
    const timer = reqAc ? setTimeout(() => reqAc.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(`https://www.youtube.com${path}${qs}`, {
        method: 'POST',
        credentials: 'include',
        headers: cfg.headers,
        body: JSON.stringify({ context: cfg.context, ...payload }),
        signal: reqAc ? reqAc.signal : (signal || undefined)
      });
      if (res.ok) return await res.json();
      if (res.status < 500 && res.status !== 429) return null;
    } catch (e) {
      if (signal?.aborted) throw e;
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && reqAc) signal.removeEventListener('abort', onAbort);
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return null;
}

export function parseRelativeTimeToSec(text, anchorMs = Date.now()) {
  if (!text) return 0;
  const nowSec = Math.floor(anchorMs / 1000);
  const lower = String(text).toLowerCase().trim();
  if (lower.includes('watching') || lower === 'live' || lower.includes('started streaming')) {
    return nowSec;
  }
  const m = lower.match(/(\d+)\s*(mo|months?|yr|years?|wk|weeks?|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|w|y)\b.*\bago\b/)
    || lower.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  const u = m[2];
  let mult = 0;
  if (u.startsWith('mo')) mult = 2592000;
  else if (u.startsWith('s')) mult = 1;
  else if (u.startsWith('m')) mult = 60;
  else if (u.startsWith('h')) mult = 3600;
  else if (u.startsWith('d')) mult = 86400;
  else if (u.startsWith('w')) mult = 604800;
  else if (u.startsWith('y')) mult = 31536000;
  return mult ? nowSec - n * mult : 0;
}

export function parseDurationToSec(text) {
  if (!text) return 0;
  const parts = String(text).trim().split(':').map((x) => parseInt(x, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function formatRelativeAge(tsSec, nowMs = Date.now()) {
  if (!tsSec) return '';
  const diff = Math.max(0, Math.floor(nowMs / 1000) - tsSec);
  if (diff < 120) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`;
  if (diff < 31536000) return `${Math.floor(diff / 2592000)}mo ago`;
  return `${Math.floor(diff / 31536000)}y ago`;
}

export function getDateBucketLabel(tsSec, nowMs = Date.now()) {
  if (!tsSec) return 'Earlier';
  const now = new Date(nowMs);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  const startYesterday = startToday - 86400;
  if (tsSec >= startToday) return 'Today';
  if (tsSec >= startYesterday) return 'Yesterday';
  if (tsSec >= startToday - 6 * 86400) return 'Earlier This Week';
  const d = new Date(tsSec * 1000);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

function parseLockupViewModel(lvm, cid, channelName, anchorMs) {
  if (!lvm || !lvm.contentId) return null;
  if (lvm.contentType === 'LOCKUP_CONTENT_TYPE_SHORT') return null;
  const tapUrl = lvm.rendererContext?.commandContext?.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata?.url || '';
  if (tapUrl.includes('/shorts/') || lvm.rendererContext?.commandContext?.onTap?.innertubeCommand?.reelWatchEndpoint) {
    return null;
  }

  const title = lvm.metadata?.lockupMetadataViewModel?.title?.content || '';
  if (!title) return null;

  let publishedText = '';
  const rows = lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
  for (const row of rows) {
    for (const part of row.metadataParts || []) {
      const txt = part?.text?.content || '';
      if (!txt) continue;
      if (txt.includes('ago') || txt.includes('Streamed') || txt.includes('watching') || txt.includes('Scheduled')) {
        publishedText = txt;
      }
    }
  }

  let durationText = '';
  let isLive = false;
  let isUpcoming = false;
  let progressPct = 0;

  const overlays = lvm.contentImage?.thumbnailViewModel?.overlays || [];
  for (const ov of overlays) {
    const badges = ov?.thumbnailBottomOverlayViewModel?.badges || [];
    for (const b of badges) {
      const bm = b?.thumbnailBadgeViewModel;
      if (!bm) continue;
      const t = (bm.text || '').trim();
      const style = bm.badgeStyle || '';
      if (style.includes('LIVE') || t.toUpperCase() === 'LIVE') {
        isLive = true;
        durationText = 'LIVE';
      } else if (style.includes('UPCOMING') || t.toUpperCase() === 'UPCOMING') {
        isUpcoming = true;
      } else if (t) {
        durationText = t;
      }
    }
    const bar = ov?.thumbnailBottomOverlayViewModel?.progressBar?.thumbnailOverlayProgressBarViewModel;
    if (bar?.startPercent) {
      progressPct = Math.max(progressPct, Number(bar.startPercent) || 0);
    }
  }

  if (publishedText.toLowerCase().includes('watching')) isLive = true;
  if (isUpcoming) return null; // Exclude unstarted scheduled premieres if no playable video yet

  return {
    id: lvm.contentId,
    title,
    cid,
    author: channelName || cid,
    publishedText,
    publishedTs: isLive ? Math.floor(anchorMs / 1000) : parseRelativeTimeToSec(publishedText, anchorMs),
    durationText,
    durationSec: isLive ? 0 : parseDurationToSec(durationText),
    isLive,
    progressPct
  };
}

function parseVideoRenderer(vr, cid, channelName, anchorMs) {
  if (!vr || !vr.videoId) return null;
  if (isShortItem({ videoRenderer: vr }) || vr.navigationEndpoint?.reelWatchEndpoint) return null;
  const navUrl = vr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
  if (navUrl.includes('/shorts/')) return null;

  const title = vr.title?.simpleText || vr.title?.runs?.map((r) => r.text).join('') || '';
  if (!title) return null;

  const publishedText = vr.publishedTimeText?.simpleText || '';
  let durationText = vr.lengthText?.simpleText || '';
  let isLive = false;
  let progressPct = 0;

  for (const b of vr.badges || []) {
    const style = b?.metadataBadgeRenderer?.style || '';
    const label = (b?.metadataBadgeRenderer?.label || '').toUpperCase();
    if (style.includes('LIVE') || label === 'LIVE') isLive = true;
  }
  for (const ov of vr.thumbnailOverlays || []) {
    if (ov?.thumbnailOverlayTimeStatusRenderer?.style === 'SHORTS') return null;
    if (ov?.thumbnailOverlayTimeStatusRenderer?.style === 'LIVE') {
      isLive = true;
      durationText = 'LIVE';
    }
    if (!durationText && ov?.thumbnailOverlayTimeStatusRenderer?.text?.simpleText) {
      durationText = ov.thumbnailOverlayTimeStatusRenderer.text.simpleText;
    }
    if (ov?.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched) {
      progressPct = ov.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched;
    }
  }
  if (vr.upcomingEventData) return null;

  return {
    id: vr.videoId,
    title,
    cid,
    author: channelName || vr.ownerText?.runs?.[0]?.text || cid,
    publishedText,
    publishedTs: isLive ? Math.floor(anchorMs / 1000) : parseRelativeTimeToSec(publishedText, anchorMs),
    durationText: isLive ? 'LIVE' : durationText,
    durationSec: isLive ? 0 : parseDurationToSec(durationText),
    isLive,
    progressPct
  };
}

function parseTileRenderer(tr, cid, channelName, anchorMs) {
  const vid = tr?.onSelectCommand?.watchEndpoint?.videoId;
  if (!vid || tr?.onSelectCommand?.reelWatchEndpoint) return null;
  if (isShortItem({ tileRenderer: tr })) return null;

  const title = tr?.metadata?.tileMetadataRenderer?.title?.simpleText
    || tr?.metadata?.tileMetadataRenderer?.title?.runs?.map((r) => r.text).join('')
    || '';
  if (!title) return null;

  let durationText = '';
  let isLive = false;
  let progressPct = 0;
  for (const ov of tr?.header?.tileHeaderRenderer?.thumbnailOverlays || []) {
    const ts = ov?.thumbnailOverlayTimeStatusRenderer;
    if (ts) {
      if (ts.style === 'SHORTS') return null;
      if (ts.style === 'LIVE') {
        isLive = true;
        durationText = 'LIVE';
      } else if (ts.style === 'UPCOMING') {
        return null;
      } else if (!durationText) {
        durationText = ts.text?.simpleText || ts.text?.runs?.map((r) => r.text).join('') || '';
      }
    }
    if (ov?.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched) {
      progressPct = ov.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched;
    }
  }

  let publishedText = '';
  const lineTexts = [];
  for (const ln of tr?.metadata?.tileMetadataRenderer?.lines || []) {
    for (const it of ln?.lineRenderer?.items || []) {
      const a11y = it?.lineItemRenderer?.text?.accessibility?.accessibilityData?.label || '';
      const txt = a11y
        || it?.lineItemRenderer?.text?.simpleText
        || it?.lineItemRenderer?.text?.runs?.map((r) => r.text).join('')
        || '';
      if (txt && txt.trim()) lineTexts.push(txt.trim());
    }
  }
  for (const s of lineTexts) {
    if (/\bago\b|streamed|premiered/i.test(s)) publishedText = s;
  }

  return {
    id: vid,
    title,
    cid,
    author: channelName || cid,
    publishedText,
    publishedTs: isLive ? Math.floor(anchorMs / 1000) : parseRelativeTimeToSec(publishedText, anchorMs),
    durationText: isLive ? 'LIVE' : durationText,
    durationSec: isLive ? 0 : parseDurationToSec(durationText),
    isLive,
    progressPct
  };
}

function extractContinuationToken(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const direct =
    entry?.continuationEndpoint?.continuationCommand?.token ||
    entry?.nextContinuationData?.continuation;
  if (direct) return direct;
  const cmds = entry?.continuationEndpoint?.commandExecutorCommand?.commands;
  if (Array.isArray(cmds)) {
    for (const c of cmds) {
      if (c?.continuationCommand?.token) return c.continuationCommand.token;
    }
  }
  return null;
}

export function parseChannelTabItems(rawItems, cid, channelName, anchorMs = Date.now(), externalCont = null) {
  const items = [];
  let continuation = externalCont || null;
  for (const entry of rawItems || []) {
    if (entry?.continuationItemRenderer) {
      continuation = extractContinuationToken(entry.continuationItemRenderer) || continuation;
      continue;
    }
    const content = entry?.richItemRenderer?.content || entry;
    if (isShortItem(content)) continue;
    let parsed = null;
    if (content?.lockupViewModel) {
      parsed = parseLockupViewModel(content.lockupViewModel, cid, channelName, anchorMs);
    } else if (content?.videoRenderer || content?.gridVideoRenderer) {
      parsed = parseVideoRenderer(content.videoRenderer || content.gridVideoRenderer, cid, channelName, anchorMs);
    } else if (content?.tileRenderer) {
      parsed = parseTileRenderer(content.tileRenderer, cid, channelName, anchorMs);
    }
    if (parsed) items.push(parsed);
  }
  return { items, continuation };
}

function extractGridFromBrowseResponse(res, preferTab = 'videos') {
  if (!res) return { rawItems: [], channelTitle: '', continuation: null };
  if (Array.isArray(res.onResponseReceivedActions)) {
    const merged = [];
    for (const act of res.onResponseReceivedActions) {
      const cont =
        act?.appendContinuationItemsAction?.continuationItems ||
        act?.reloadContinuationItemsCommand?.continuationItems;
      if (Array.isArray(cont)) merged.push(...cont);
    }
    if (merged.length > 0) return { rawItems: merged, channelTitle: '', continuation: null };
  }
  const hlc = res?.continuationContents?.horizontalListContinuation || res?.continuationContents?.gridContinuation;
  if (hlc?.items) {
    return {
      rawItems: hlc.items,
      channelTitle: '',
      continuation: hlc.continuations?.[0]?.nextContinuationData?.continuation || null
    };
  }
  const sl = res?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content?.sectionListRenderer;
  if (sl?.contents) {
    const channelTitle = res?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.header?.channelHeaderRenderer?.title?.simpleText || '';
    const shelfMeta = [];
    for (const sec of sl.contents) {
      const shelf = sec?.shelfRenderer;
      const list = shelf?.content?.horizontalListRenderer || shelf?.content?.gridRenderer;
      if (!list?.items?.length) continue;
      const hdr = shelf?.headerRenderer?.shelfHeaderRenderer?.avatarLockup?.avatarLockupRenderer?.title;
      const title = (hdr?.simpleText || hdr?.runs?.map((x) => x.text).join('') || '').trim().toLowerCase();
      shelfMeta.push({
        title,
        rawItems: list.items,
        continuation: list.continuations?.[0]?.nextContinuationData?.continuation || null
      });
    }
    if (shelfMeta.length > 0) {
      let picked = null;
      if (preferTab === 'live') {
        picked = shelfMeta.find((s) => s.title.includes('live'));
        if (!picked) return { rawItems: [], channelTitle, continuation: null };
      } else {
        picked = shelfMeta.find((s) => s.title === 'videos')
          || shelfMeta.find((s) => s.title.includes('video') && !s.title.includes('short'))
          || shelfMeta.find((s) => !s.title.includes('for you') && !s.title.includes('short') && !s.title.includes('channel'))
          || shelfMeta[0];
      }
      return {
        rawItems: picked.rawItems,
        channelTitle,
        continuation: picked.continuation
      };
    }
    return { rawItems: [], channelTitle, continuation: null };
  }
  const tabs = res?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const sel = tabs.find((t) => t?.tabRenderer?.selected)?.tabRenderer;
  const channelTitle = res?.metadata?.channelMetadataRenderer?.title || '';
  const rg = sel?.content?.richGridRenderer;
  if (rg?.contents) {
    return {
      rawItems: rg.contents,
      channelTitle,
      continuation: rg.continuations?.[0]?.nextContinuationData?.continuation || null
    };
  }
  const webSl = sel?.content?.sectionListRenderer?.contents || [];
  for (const sec of webSl) {
    const gr = sec?.itemSectionRenderer?.contents?.[0]?.gridRenderer;
    if (gr?.items) {
      return {
        rawItems: gr.items,
        channelTitle,
        continuation: gr.continuations?.[0]?.nextContinuationData?.continuation || null
      };
    }
  }
  return { rawItems: [], channelTitle, continuation: null };
}

async function fetchRssTimestamps(channelIds, signal) {
  const { supervised, restricted } = getRestrictionStatus();
  // Never bypass Google parental/restricted filters via unauthenticated RSS
  if (supervised || restricted) return {};
  const b = typeof window !== 'undefined' ? window.tzBridge : null;
  if (!b?.startRssFetch || !channelIds?.length) return {};

  const jobId = b.startRssFetch(channelIds.join(','));
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      b.cancelRssFetch?.(jobId);
      return {};
    }
    const res = b.pollRssFetch(jobId);
    if (res) {
      try { return JSON.parse(res) || {}; } catch { return {}; }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  b.cancelRssFetch?.(jobId);
  return {};
}

function normalizeChannelChronology(items, rssList) {
  const rssMap = new Map();
  for (const r of rssList || []) {
    if (r?.id && r?.ts) rssMap.set(r.id, r.ts);
  }
  // Anchor RSS timestamps first, then enforce monotonic descending order along channel tab items
  let prevTs = Math.floor(Date.now() / 1000) + 60;
  for (const it of items) {
    if (rssMap.has(it.id)) {
      it.publishedTs = rssMap.get(it.id);
    }
    if (!it.publishedTs || it.publishedTs > prevTs) {
      it.publishedTs = it.isLive ? prevTs : Math.max(0, prevTs - 1);
    }
    prevTs = it.publishedTs;
  }
  return items;
}

export async function searchChannels(query) {
  const q = (query || '').trim();
  if (!q) return [];

  const directId = extractChannelId(q);
  if (directId && !q.includes(' ')) {
    return [{ id: directId, name: directId, sub: 'Channel ID' }];
  }

  if (q.includes('youtube.com/') || q.startsWith('@')) {
    const targetUrl = q.startsWith('@') ? `https://www.youtube.com/${q}` : q;
    const resolved = await innertubePost('/youtubei/v1/navigation/resolve_url', { url: targetUrl }, { forceWeb: false }).catch(() => null);
    const bid = resolved?.endpoint?.browseEndpoint?.browseId;
    if (bid?.startsWith('UC')) {
      return [{ id: bid, name: q.startsWith('@') ? q : bid, sub: 'Resolved channel' }];
    }
  }

  const found = [];
  const seen = new Set();
  const push = (id, name, sub = '') => {
    if (!id || !id.startsWith('UC') || seen.has(id)) return;
    seen.add(id);
    found.push({ id, name: (name || id).trim(), sub });
  };

  const scan = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    const cr = obj.channelRenderer || obj.compactChannelRenderer || obj.gridChannelRenderer;
    if (cr?.channelId) {
      const name = cr.title?.simpleText || cr.title?.runs?.map((r) => r.text).join('');
      const sub = cr.subscriberCountText?.simpleText || cr.videoCountText?.runs?.map((r) => r.text).join('') || '';
      push(cr.channelId, name, sub);
      return;
    }
    const tr = obj.tileRenderer;
    if (tr) {
      const bid = tr.onSelectCommand?.browseEndpoint?.browseId || '';
      if (bid.startsWith('UC') && !tr.onSelectCommand?.watchEndpoint) {
        const name = tr.metadata?.tileMetadataRenderer?.title?.simpleText
          || tr.metadata?.tileMetadataRenderer?.title?.runs?.map((r) => r.text).join('') || bid;
        push(bid, name, 'Channel');
        return;
      }
    }
    const lvm = obj.lockupViewModel;
    const navId = lvm?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId;
    if (navId?.startsWith('UC')) {
      const name = lvm.metadata?.lockupMetadataViewModel?.title?.content || navId;
      push(navId, name, 'Channel');
      return;
    }
    if (Array.isArray(obj)) obj.forEach(scan);
    else Object.values(obj).forEach(scan);
  };

  // Search channels using WEB channels-only filter EgIQAg==
  const data = await innertubePost('/youtubei/v1/search', { query: q, params: 'EgIQAg==' }, { forceWeb: true }).catch(() => null);
  if (data) scan(data);
  if (found.length === 0) {
    const tvData = await innertubePost('/youtubei/v1/search', { query: q }, { forceWeb: false }).catch(() => null);
    if (tvData) scan(tvData);
  }
  return found;
}

/**
 * Stateful paginated feed session supporting:
 * - Instant cached feed load + auto-refresh when cache > 15 minutes old
 * - 7-day initial period in 20-video batches
 * - Unlimited historical pagination via per-channel InnerTube continuation tokens
 * - Bounded network concurrency (2 concurrent channel requests) + full cancellation
 */
export class MyFeedSession {
  constructor(channels) {
    this.channels = channels || [];
    this.channelCursors = new Map();
    this.videoMap = new Map();
    this.failedChannels = [];
    this.offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.abortController = new AbortController();
    this.aborted = false;
  }

  cancel() {
    this.aborted = true;
    try { this.abortController.abort(); } catch {}
  }

  loadFromCache() {
    if (this.channels.length === 0) {
      return { hasCachedItems: false, isStale: false, lastUpdatedAt: 0 };
    }
    const ids = this.channels.map((c) => c.id);
    const cached = getCachedChannels(ids);
    let newestFetch = 0;
    let oldestFetch = Infinity;
    let cachedCount = 0;

    for (const ch of this.channels) {
      const entry = cached[ch.id];
      if (!entry?.payload) continue;
      cachedCount++;
      if (entry.fetchedAt > newestFetch) newestFetch = entry.fetchedAt;
      if (entry.fetchedAt < oldestFetch) oldestFetch = entry.fetchedAt;

      const p = entry.payload;
      this.channelCursors.set(ch.id, {
        videosToken: p.videosToken || null,
        liveToken: p.liveToken || null,
        videosDone: !!p.videosDone,
        liveDone: !!p.liveDone,
        fetchedAt: entry.fetchedAt,
        name: ch.name
      });
      for (const v of p.items || []) {
        this._upsertVideo(v);
      }
    }

    const cacheComplete = cachedCount === this.channels.length && this.channels.length > 0;
    const isStale = !cacheComplete || (Date.now() - oldestFetch > FEED_REFRESH_TTL_MS);
    return {
      hasCachedItems: this.videoMap.size > 0,
      isStale,
      lastUpdatedAt: newestFetch
    };
  }

  _upsertVideo(v) {
    if (!v || !v.id) return;
    const prev = this.videoMap.get(v.id);
    if (!prev) {
      this.videoMap.set(v.id, v);
      return;
    }
    // Prefer entry with live flag, exact timestamp, duration, or progress
    this.videoMap.set(v.id, {
      ...prev,
      ...v,
      publishedTs: Math.max(prev.publishedTs || 0, v.publishedTs || 0) || prev.publishedTs || v.publishedTs,
      durationText: v.durationText || prev.durationText,
      durationSec: v.durationSec || prev.durationSec,
      progressPct: Math.max(prev.progressPct || 0, v.progressPct || 0),
      isLive: !!(prev.isLive || v.isLive)
    });
  }

  async refreshInitial(onProgress, { skipFresh = false } = {}) {
    if (this.channels.length === 0) return;
    if (this._refreshing && this._refreshPromise) {
      return this._refreshPromise;
    }
    this._refreshing = true;
    this._refreshPromise = this._doRefreshInitial(onProgress, { skipFresh }).finally(() => {
      this._refreshing = false;
      this._refreshPromise = null;
    });
    return this._refreshPromise;
  }

  async _doRefreshInitial(onProgress, { skipFresh = false } = {}) {
    if (this.channels.length === 0) return;
    this.failedChannels = [];
    const signal = this.abortController.signal;
    const nowMs = Date.now();
    const toFetch = skipFresh
      ? this.channels.filter((ch) => {
          const cur = this.channelCursors.get(ch.id);
          return !cur || !cur.fetchedAt || (nowMs - cur.fetchedAt > FEED_REFRESH_TTL_MS);
        })
      : [...this.channels];
    if (toFetch.length === 0) return;
    const ids = toFetch.map((c) => c.id);

    // Kick off bounded RSS timestamp enrichment in parallel (skipped safely if restricted)
    const rssPromise = toFetch.length <= 20
      ? fetchRssTimestamps(ids, signal).catch(() => ({}))
      : Promise.resolve({});

    const queue = [...toFetch];
    const concurrency = 3; // Bounded concurrency: max 3 simultaneous channel requests
    let completed = 0;

    const worker = async () => {
      while (queue.length > 0 && !this.aborted) {
        const ch = queue.shift();
        if (!ch) break;
        try {
          const anchorMs = Date.now();
          let vidRes = await innertubePost('/youtubei/v1/browse', { browseId: ch.id, params: VIDEOS_TAB_PARAMS }, { forceWeb: true, signal });
          let liveRes = null;
          if (toFetch.length <= 12 && !this.aborted) {
            liveRes = await innertubePost('/youtubei/v1/browse', { browseId: ch.id, params: LIVE_TAB_PARAMS }, { forceWeb: true, signal });
          }
          if (this.aborted) return;
          let usedFallbackTv = false;
          if (!vidRes || extractGridFromBrowseResponse(vidRes, 'videos').rawItems.length === 0) {
            const tvVid = await innertubePost('/youtubei/v1/browse', { browseId: ch.id }, { forceWeb: false, signal });
            if (tvVid) {
              vidRes = tvVid;
              usedFallbackTv = true;
            }
          }
          if (this.aborted) return;

          if (!vidRes && !liveRes) {
            this.failedChannels.push(ch.name || ch.id);
          } else {
            const vidGrid = extractGridFromBrowseResponse(vidRes, 'videos');
            const liveGrid = liveRes
              ? extractGridFromBrowseResponse(liveRes, 'live')
              : extractGridFromBrowseResponse(vidRes, 'live');
            const chName = ch.name || vidGrid.channelTitle || ch.id;
            const vParsed = parseChannelTabItems(vidGrid.rawItems, ch.id, chName, anchorMs, vidGrid.continuation);
            const lParsed = parseChannelTabItems(liveGrid.rawItems, ch.id, chName, anchorMs, liveGrid.continuation);

            const combined = [...vParsed.items, ...lParsed.items];
            combined.sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0));

            const rssMap = await rssPromise;
            normalizeChannelChronology(combined, rssMap[ch.id]);

            // Deduplicate per channel before caching first page
            const dedup = [];
            const seen = new Set();
            for (const it of combined) {
              if (seen.has(it.id)) continue;
              seen.add(it.id);
              dedup.push(it);
              this._upsertVideo(it);
            }

            const cursor = {
              videosToken: vParsed.continuation,
              liveToken: lParsed.continuation,
              videosDone: !vParsed.continuation && !usedFallbackTv,
              liveDone: !lParsed.continuation,
              fetchedAt: anchorMs,
              name: chName
            };
            this.channelCursors.set(ch.id, cursor);
            putCachedChannel(ch.id, anchorMs, {
              items: dedup.slice(0, 40),
              videosToken: cursor.videosToken,
              liveToken: cursor.liveToken,
              videosDone: cursor.videosDone,
              liveDone: cursor.liveDone
            });
          }
        } catch (e) {
          if (e?.name === 'AbortError') return;
          this.failedChannels.push(ch.name || ch.id);
        }
        completed++;
        onProgress?.(completed, this.channels.length);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  }

  hasMoreHistory(filterChannelIds = null) {
    const targetList = filterChannelIds
      ? this.channels.filter((c) => filterChannelIds.includes(c.id))
      : this.channels;
    for (const ch of targetList) {
      const cur = this.channelCursors.get(ch.id);
      if (!cur) return true;
      if (!cur.videosDone || (cur.liveToken && !cur.liveDone)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Fetches the next historical page across eligible channels (bounded concurrency = 2),
   * preserving accurate chronological ordering as older history pages arrive.
   */
  async loadNextHistoryPage(filterChannelIds = null) {
    this._lastLoadAdvanced = false;
    if (this.aborted) return 0;
    const signal = this.abortController.signal;
    const targetIds = filterChannelIds ? new Set(filterChannelIds) : null;

    // Prioritize channels whose oldest fetched item is newest so merged timeline stays ordered
    const candidates = [];
    for (const ch of this.channels) {
      if (targetIds && !targetIds.has(ch.id)) continue;
      let cur = this.channelCursors.get(ch.id);
      if (!cur) {
        cur = { videosToken: null, liveToken: null, videosDone: false, liveDone: true, fetchedAt: Date.now(), name: ch.name || ch.id };
        this.channelCursors.set(ch.id, cur);
      }
      if (!cur.videosDone || (cur.liveToken && !cur.liveDone)) {
        let minTs = Infinity;
        for (const v of this.videoMap.values()) {
          if (v.cid === ch.id && v.publishedTs && v.publishedTs < minTs) {
            minTs = v.publishedTs;
          }
        }
        candidates.push({ ch, cur, minTs });
      }
    }
    if (candidates.length === 0) return 0;

    // Sort descending by channel's oldest timestamp so we expand the frontier evenly
    candidates.sort((a, b) => b.minTs - a.minTs);
    const batch = candidates.slice(0, 4);
    let addedCount = 0;
    let advancedCount = 0;

    const queue = [...batch];
    const worker = async () => {
      while (queue.length > 0 && !this.aborted) {
        const { ch, cur } = queue.shift();
        const anchorMs = cur.fetchedAt || Date.now();
        try {
          if (!cur.videosDone) {
            const prevToken = cur.videosToken || null;
            let res = prevToken
              ? await innertubePost('/youtubei/v1/browse', { continuation: prevToken }, { forceWeb: true, signal })
              : await innertubePost('/youtubei/v1/browse', { browseId: ch.id, params: VIDEOS_TAB_PARAMS }, { forceWeb: true, signal });
            if (!res) {
              res = prevToken
                ? await innertubePost('/youtubei/v1/browse', { continuation: prevToken }, { forceWeb: false, signal })
                : await innertubePost('/youtubei/v1/browse', { browseId: ch.id }, { forceWeb: false, signal });
            }
            if (this.aborted) return;
            const grid = extractGridFromBrowseResponse(res, 'videos');
            const parsed = parseChannelTabItems(grid.rawItems, ch.id, cur.name || ch.name || ch.id, anchorMs, grid.continuation);
            const nextToken = parsed.continuation || null;
            const sameToken = !!(nextToken && prevToken && nextToken === prevToken);
            cur.videosToken = sameToken ? null : nextToken;
            cur.videosDone = !cur.videosToken;
            if (parsed.items.length > 0 || (cur.videosToken && cur.videosToken !== prevToken)) {
              advancedCount++;
            }
            for (const it of parsed.items) {
              if (!this.videoMap.has(it.id)) addedCount++;
              this._upsertVideo(it);
            }
          }
          if (cur.liveToken && !cur.liveDone) {
            const prevLiveToken = cur.liveToken;
            let res = await innertubePost('/youtubei/v1/browse', { continuation: prevLiveToken }, { forceWeb: true, signal });
            if (!res) {
              res = await innertubePost('/youtubei/v1/browse', { continuation: prevLiveToken }, { forceWeb: false, signal });
            }
            if (this.aborted) return;
            const grid = extractGridFromBrowseResponse(res);
            const parsed = parseChannelTabItems(grid.rawItems, ch.id, cur.name || ch.name || ch.id, anchorMs, grid.continuation);
            const nextLive = parsed.continuation || null;
            cur.liveToken = nextLive && nextLive !== prevLiveToken ? nextLive : null;
            cur.liveDone = !cur.liveToken;
            if (parsed.items.length > 0 || cur.liveToken) {
              advancedCount++;
            }
            for (const it of parsed.items) {
              if (!this.videoMap.has(it.id)) addedCount++;
              this._upsertVideo(it);
            }
          }
        } catch (e) {
          if (e?.name === 'AbortError') return;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, queue.length) }, () => worker()));
    this._lastLoadAdvanced = advancedCount > 0;
    return addedCount;
  }

  getSortedVideos({ channelIds = null, hideWatched = false, maxAgeSec = null, watchStates = null, videosByCid = null } = {}) {
    const allowedSet = channelIds ? new Set(channelIds) : null;
    const states = watchStates || getWatchStates();
    const cutoff = maxAgeSec ? Math.floor(Date.now() / 1000) - maxAgeSec : 0;
    const out = [];
    let source = this.videoMap.values();
    if (videosByCid && channelIds && channelIds.length > 0) {
      const subset = [];
      for (const cid of channelIds) {
        const arr = videosByCid.get(cid);
        if (arr) subset.push(...arr);
      }
      source = subset;
    }

    for (const v of source) {
      if (allowedSet && !allowedSet.has(v.cid)) continue;
      if (cutoff && !v.isLive && v.publishedTs && v.publishedTs < cutoff) continue;

      const ws = states[v.id];
      const localPct = ws?.d > 0 ? Math.min(100, Math.round((ws.p / ws.d) * 100)) : 0;
      const progressPct = Math.max(v.progressPct || 0, localPct);
      const isCompleted = !!(ws?.c || progressPct >= 90);
      if (hideWatched && isCompleted) continue;

      out.push({ ...v, progressPct, isCompleted });
    }

    out.sort((a, b) => {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      return (b.publishedTs || 0) - (a.publishedTs || 0);
    });
    return out;
  }
}

export function getNextEligibleFeedVideo(currentVideoId) {
  const q = typeof window !== 'undefined' ? window.__tzMyFeedQueue : null;
  if (!q?.active || !Array.isArray(q.items) || q.items.length === 0) return null;
  const watchStates = getWatchStates();
  const curIdx = q.items.findIndex((it) => it.id === currentVideoId);
  const start = curIdx >= 0 ? curIdx + 1 : 0;
  for (let i = start; i < q.items.length; i++) {
    const cand = q.items[i];
    const ws = watchStates[cand.id];
    const completed = !!(ws?.c || cand.isCompleted || (ws?.d > 0 && ws.p / ws.d >= 0.9));
    if (!completed) return cand;
  }
  return null;
}

if (typeof window !== 'undefined') {
  window.__tzMyFeedNextFn = getNextEligibleFeedVideo;
}

let activeMyFeedSession = null;
let activeChannelsSig = '';
let activeFeedTab = 'all'; // 'all' | 'grp:<id>' | 'ch:<channelId>' | 'manage'
let activeDisplayLimit = BATCH_SIZE;
let activeShowOlderHistory = false;
const continuationCursors = new Map();
let contSeq = 0;

export function cancelActiveMyFeedSession() {
  try { activeMyFeedSession?.cancel(); } catch {}
}

export function invalidateMyFeedSession() {
  cancelActiveMyFeedSession();
  activeMyFeedSession = null;
  activeChannelsSig = '';
}

function makeActionCardSvg(badge, titleText, accent = '#ff0033') {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">`
    + `<rect width="320" height="180" rx="12" fill="#181818"/>`
    + `<rect x="14" y="14" width="292" height="152" rx="10" fill="#222222" stroke="${accent}" stroke-width="2"/>`
    + `<text x="160" y="76" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="24" fill="${accent}">${esc(badge)}</text>`
    + `<text x="160" y="114" text-anchor="middle" font-family="sans-serif" font-weight="600" font-size="18" fill="#f1f1f1">${esc(titleText)}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeActionTile(title, subtitle, badge, command, accent = '#ff0033') {
  return {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      header: {
        tileHeaderRenderer: {
          thumbnail: {
            thumbnails: [{ url: makeActionCardSvg(badge, title, accent), width: 320, height: 180 }]
          }
        }
      },
      metadata: {
        tileMetadataRenderer: {
          title: { simpleText: title },
          lines: subtitle
            ? [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: subtitle } } }] } }]
            : []
        }
      },
      onSelectCommand: command
    }
  };
}

function makeVideoTile(item, includeDateInLine = false, tabKey = 'all') {
  const overlays = [];
  if (item.isLive) {
    overlays.push({
      thumbnailOverlayTimeStatusRenderer: {
        style: 'LIVE',
        text: { simpleText: 'LIVE' }
      }
    });
  } else if (item.durationText) {
    overlays.push({
      thumbnailOverlayTimeStatusRenderer: {
        style: 'DEFAULT',
        text: { simpleText: item.durationText }
      }
    });
  }
  if (item.progressPct > 0) {
    overlays.push({
      thumbnailOverlayResumePlaybackRenderer: {
        percentDurationWatched: Math.min(100, Math.max(1, Math.round(item.progressPct)))
      }
    });
  }

  const lineItems = [];
  if (item.isCompleted) {
    lineItems.push({ lineItemRenderer: { text: { simpleText: '✓ Watched  •  ' } } });
  }
  lineItems.push({ lineItemRenderer: { text: { simpleText: item.author || item.cid || '' } } });
  const ageLabel = item.isLive
    ? 'LIVE'
    : (item.publishedTs ? formatRelativeAge(item.publishedTs) : (item.publishedText || ''));
  if (ageLabel) {
    lineItems.push({ lineItemRenderer: { text: { simpleText: `  •  ${ageLabel}` } } });
  }
  if (includeDateInLine && item.publishedTs && !item.isLive) {
    const bucket = getDateBucketLabel(item.publishedTs);
    if (bucket && bucket !== ageLabel) {
      lineItems.push({ lineItemRenderer: { text: { simpleText: `  •  ${bucket}` } } });
    }
  }

  return {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      header: {
        tileHeaderRenderer: {
          thumbnail: {
            thumbnails: [
              { url: `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`, width: 480, height: 360 }
            ]
          },
          thumbnailOverlays: overlays
        }
      },
      metadata: {
        tileMetadataRenderer: {
          title: { simpleText: item.title || item.id },
          lines: [{ lineRenderer: { items: lineItems } }]
        }
      },
      onSelectCommand: {
        watchEndpoint: { videoId: item.id },
        tzMyFeed: {
          videoId: item.id,
          cid: item.cid,
          tab: tabKey,
          title: item.title,
          durationSec: item.durationSec || 0
        }
      }
    }
  };
}

function makeShelf(title, tiles, continuations = null) {
  const list = {
    items: tiles,
    visibleItemCount: tiles.length,
    trackingParams: 'CAA='
  };
  if (continuations && continuations.length > 0) {
    list.continuations = continuations;
  }
  return {
    shelfRenderer: {
      headerRenderer: {
        shelfHeaderRenderer: {
          avatarLockup: {
            avatarLockupRenderer: {
              title: { simpleText: title },
              size: 'AVATAR_LOCKUP_SIZE_SMALL'
            }
          }
        }
      },
      content: { horizontalListRenderer: list },
      trackingParams: 'CAA='
    }
  };
}

function wrapTvBrowse(title, shelves) {
  return {
    responseContext: { serviceTrackingParams: [] },
    trackingParams: 'CAA=',
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            trackingParams: 'CAA=',
            content: {
              sectionListRenderer: {
                contents: shelves,
                trackingParams: 'CAA='
              }
            }
          }
        }
      }
    }
  };
}

function buildMyFeedErrorBrowse(message) {
  return wrapTvBrowse('My Feed', [
    makeShelf('My Feed', [
      makeActionTile(
        'Retry My Feed',
        message || 'Network unavailable — press OK to retry',
        'RETRY',
        { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=refresh&t=${Date.now()}` } },
        '#ff0033'
      ),
      makeActionTile(
        'Manage & Sync',
        'Open My Feed settings, channels & NewPipe sync',
        'MANAGE',
        { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } },
        '#aaaaaa'
      )
    ])
  ]);
}

export async function handleHistoryBrowseRequest() {
  cancelActiveMyFeedSession();
  const res = await innertubePost('/youtubei/v1/browse', { browseId: 'FEhistory' }, { forceWeb: false, timeoutMs: 6500 }).catch(() => null);
  if (res?.contents && !res.error) {
    return transformJson(res);
  }
  return wrapTvBrowse('History', [
    makeShelf('Watch History', [
      makeActionTile(
        'Open Watch History',
        'Sign in with a Google profile or open Library -> History',
        'HISTORY',
        { browseEndpoint: { browseId: 'FEhistory' } },
        '#3ea6ff'
      )
    ])
  ]);
}

function parseBrowseParams(raw) {
  const out = {};
  const str = String(raw || '').replace(/^\?/, '');
  for (const part of str.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = decodeURIComponent(eq >= 0 ? part.slice(0, eq) : part);
    const v = eq >= 0 ? decodeURIComponent(part.slice(eq + 1)) : '';
    out[k] = v;
  }
  return out;
}

export function buildMyFeedBrowseResponse({
  state,
  session,
  activeTab = 'all',
  activeGroupId = null,
  displayLimit = BATCH_SIZE,
  showOlderHistory = false,
  hideWatched = false,
  restriction = null
}) {
  if (activeGroupId && activeGroupId !== '__all__' && activeTab === 'all') {
    activeTab = `grp:${activeGroupId}`;
  }

  if (restriction?.supervised || restriction?.restricted) {
    return wrapTvBrowse('My Feed', [
      makeShelf('My Feed Unavailable on Restricted Profiles', [
        makeActionTile(
          'Profile Restriction Active',
          restriction.reason || 'Curated feed is withheld for supervised or restricted profiles.',
          'RESTRICTED',
          { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } },
          '#888888'
        )
      ])
    ]);
  }

  const channels = state?.channels || [];
  const groups = state?.groups || [];
  const channelGroups = state?.channelGroups || {};

  if (channels.length === 0) {
    if (typeof window !== 'undefined') window.__tzMyFeedQueue = null;
    return wrapTvBrowse('My Feed', [
      makeShelf('Set Up My Feed (0 channels)', [
        makeActionTile(
          'Import NewPipe Subscriptions',
          'Transfer via Wi-Fi QR code, Downloads, or JSON paste',
          'IMPORT',
          { customAction: { action: 'OPEN_MYFEED_SYNC_MODAL' } },
          '#3ea6ff'
        ),
        makeActionTile(
          'Add Channel Manually',
          'Search @handle, channel name or URL (e.g. @mkbhd)',
          '+ CHANNEL',
          { customAction: { action: 'ADD_CHANNEL_PROMPT' } },
          '#ff0033'
        ),
        makeActionTile(
          'My Feed Settings',
          'Configure groups, backups & preferences',
          'SETTINGS',
          { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } },
          '#aaaaaa'
        )
      ])
    ]);
  }

  let filterChannelIds = null;
  if (activeTab.startsWith('ch:')) {
    filterChannelIds = [activeTab.slice(3)];
  } else if (activeTab.startsWith('grp:')) {
    const gid = activeTab.slice(4);
    filterChannelIds = channels.filter((c) => (channelGroups[c.id] || []).includes(gid)).map((c) => c.id);
  }
  const watchStatesOnce = getWatchStates();
  const videosByCid = new Map();
  if (session?.videoMap) {
    for (const v of session.videoMap.values()) {
      let arr = videosByCid.get(v.cid);
      if (!arr) {
        arr = [];
        videosByCid.set(v.cid, arr);
      }
      arr.push(v);
    }
  }

  const manageTiles = [
    makeActionTile(
      'Refresh Feed',
      session?.offline ? 'Offline (showing cache)' : 'Fetch latest uploads now',
      'REFRESH',
      { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=refresh&tab=${encodeURIComponent(activeTab === 'manage' ? 'all' : activeTab)}&t=${Date.now()}` } },
      '#2ba640'
    ),
    makeActionTile(
      `Hide Watched: ${hideWatched ? 'ON' : 'OFF'}`,
      hideWatched ? 'Completed videos hidden' : 'Showing all videos',
      hideWatched ? 'HIDDEN' : 'VISIBLE',
      { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=toggleWatched&tab=${encodeURIComponent(activeTab)}&t=${Date.now()}` } },
      hideWatched ? '#3ea6ff' : '#777777'
    ),
    makeActionTile(
      'Add Channel Manually',
      'Search @handle, name or channel URL',
      '+ ADD',
      { customAction: { action: 'ADD_CHANNEL_PROMPT' } },
      '#ff0033'
    ),
    makeActionTile(
      'Import & Sync (NewPipe / Wi-Fi QR)',
      'Transfer from phone QR, Downloads file, or paste JSON',
      'IMPORT',
      { customAction: { action: 'OPEN_MYFEED_SYNC_MODAL' } },
      '#3ea6ff'
    ),
    makeActionTile(
      'Backup & Restore',
      'Create snapshot, export or restore NewPipe backup',
      'BACKUP',
      { customAction: { action: 'MF_SHOW_BACKUPS' } },
      '#aaaaaa'
    ),
    makeActionTile(
      'My Feed Settings',
      'Manage channels, custom groups & preferences',
      'SETTINGS',
      { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } },
      '#aaaaaa'
    )
  ];

  const buildVideosGridContent = (tabKey, chIds, maxItems = displayLimit) => {
    const maxAgeSec = showOlderHistory ? null : SEVEN_DAYS_SEC;
    const recentFiltered = session.getSortedVideos({ channelIds: chIds, hideWatched, maxAgeSec, watchStates: watchStatesOnce, videosByCid });
    const allUnlimited = session.getSortedVideos({ channelIds: chIds, hideWatched, maxAgeSec: null, watchStates: watchStatesOnce, videosByCid });
    let visible = recentFiltered.slice(0, maxItems);
    if (!showOlderHistory && visible.length < maxItems && allUnlimited.length > visible.length) {
      const seenIds = new Set(visible.map((v) => v.id));
      for (const v of allUnlimited) {
        if (seenIds.has(v.id)) continue;
        visible.push(v);
        seenIds.add(v.id);
        if (visible.length >= maxItems) break;
      }
    }

    if (typeof window !== 'undefined') {
      if (!window.__tzMyFeedTabItems) window.__tzMyFeedTabItems = {};
      window.__tzMyFeedTabItems[tabKey] = visible.slice();
      if (tabKey === activeTab) {
        window.__tzMyFeedQueue = { active: true, tab: activeTab, items: visible.slice() };
      }
    }

    let gridItems = [];
    let nextCont = null;
    if (visible.length === 0) {
      if (!showOlderHistory && allUnlimited.length === 0) {
        gridItems.push(makeActionTile(
          'Refresh',
          'Check for uploads on this tab',
          'RETRY',
          { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=refresh&tab=${encodeURIComponent(tabKey)}&t=${Date.now()}` } },
          '#2ba640'
        ));
      } else {
        gridItems.push(makeActionTile(
          'Load Older Videos',
          'No uploads in last 7 days — load older uploads',
          'HISTORY',
          { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=more&tab=${encodeURIComponent(tabKey)}&t=${Date.now()}` } },
          '#3ea6ff'
        ));
      }
      gridItems.push(makeActionTile(
        'Manage & Sync',
        'Add channels or edit groups',
        'MANAGE',
        { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } },
        '#aaaaaa'
      ));
    } else {
      gridItems = visible.map((it) => makeVideoTile(it, true, tabKey));
      const hasMore = (allUnlimited.length > visible.length) || session.hasMoreHistory(chIds);
      if (hasMore) {
        const tok = `TZMF_NEXT:${tabKey}:${visible.length}`;
        continuationCursors.set(tok, {
          tab: tabKey,
          channelIds: chIds,
          offset: visible.length,
          showOlder: true,
          hideWatched
        });
        if (continuationCursors.size > 600) {
          const oldestKey = continuationCursors.keys().next().value;
          continuationCursors.delete(oldestKey);
        }
        nextCont = [{ nextContinuationData: { continuation: tok } }];
      }
    }

    return {
      tvSurfaceContentRenderer: {
        trackingParams: 'CAA=',
        content: {
          gridRenderer: {
            items: gridItems,
            numColumns: 3,
            trackingParams: 'CAA=',
            ...(nextCont ? { continuations: nextCont } : {})
          }
        }
      }
    };
  };

  const manageContent = {
    tvSurfaceContentRenderer: {
      trackingParams: 'CAA=',
      content: {
        gridRenderer: {
          items: manageTiles,
          numColumns: 3,
          trackingParams: 'CAA='
        }
      }
    }
  };

  const primaryTabs = [
    {
      tabRenderer: {
        tabIdentifier: 'tz_all',
        title: 'All',
        icon: { iconType: 'PLAYLISTS' },
        selected: activeTab === 'all',
        endpoint: { browseEndpoint: { browseId: 'FEtt_myfeed', params: 'tab=all' } },
        content: buildVideosGridContent('all', null, displayLimit)
      }
    }
  ];

  for (const g of groups) {
    const tKey = `grp:${g.id}`;
    const isSel = activeTab === tKey;
    const gIds = channels.filter((c) => (channelGroups[c.id] || []).includes(g.id)).map((c) => c.id);
    primaryTabs.push({
      tabRenderer: {
        tabIdentifier: `tz_grp_${g.id}`,
        title: g.name,
        icon: { iconType: 'SUBSCRIPTIONS' },
        selected: isSel,
        endpoint: { browseEndpoint: { browseId: 'FEtt_myfeed', params: `tab=${encodeURIComponent(tKey)}` } },
        content: buildVideosGridContent(tKey, gIds, isSel ? displayLimit : BATCH_SIZE)
      }
    });
  }

  // Dedicated Refresh entry placed directly below custom groups and above A-Z
  primaryTabs.push({
    tabRenderer: {
      tabIdentifier: 'tz_refresh',
      title: 'Refresh',
      icon: { iconType: 'REFRESH' },
      selected: activeTab === 'refresh',
      endpoint: { browseEndpoint: { browseId: 'FEtt_myfeed', params: 'tab=refresh' } },
      content: {
        tvSurfaceContentRenderer: {
          trackingParams: 'CAA=',
          content: {
            gridRenderer: {
              items: [
                makeActionTile(
                  'Refresh My Feed',
                  session?.offline ? 'Offline (showing cache)' : 'Fetch latest uploads across curated channels now',
                  'REFRESH',
                  { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=refresh&tab=all&t=${Date.now()}` } },
                  '#2ba640'
                ),
                makeActionTile(
                  `Hide Watched: ${hideWatched ? 'ON' : 'OFF'}`,
                  hideWatched ? 'Completed videos hidden' : 'Showing all videos',
                  hideWatched ? 'HIDDEN' : 'VISIBLE',
                  { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=toggleWatched&tab=all&t=${Date.now()}` } },
                  hideWatched ? '#3ea6ff' : '#777777'
                )
              ],
              numColumns: 3,
              trackingParams: 'CAA='
            }
          }
        }
      }
    }
  });

  const sortedChannels = [...channels].sort((a, b) =>
    (a.name || a.id).localeCompare(b.name || b.id, undefined, { sensitivity: 'base' })
  );
  const perChannelCap = sortedChannels.length > 20 ? 12 : BATCH_SIZE;
  const channelTabs = sortedChannels.map((ch) => {
    const tKey = `ch:${ch.id}`;
    const isSel = activeTab === tKey;
    return {
      tabRenderer: {
        tabIdentifier: `tz_ch_${ch.id}`,
        title: ch.name || ch.id,
        icon: { iconType: 'ACCOUNT_CIRCLE' },
        selected: isSel,
        endpoint: { browseEndpoint: { browseId: 'FEtt_myfeed', params: `tab=${encodeURIComponent(tKey)}` } },
        content: buildVideosGridContent(tKey, [ch.id], isSel ? displayLimit : perChannelCap)
      }
    };
  });

  // YtlrTvSecondaryNavRenderer uses sections[0].tabs; place All -> Groups -> Refresh -> A-Z -> Channels -> Manage & Sync
  const allTabs = [...primaryTabs];
  if (channelTabs.length > 0) {
    allTabs.push({
      tabRenderer: {
        title: 'A-Z',
        unselectable: true
      }
    });
    allTabs.push(...channelTabs);
  }
  allTabs.push({
    tabRenderer: {
      title: '',
      unselectable: true
    }
  });
  allTabs.push({
    tabRenderer: {
      tabIdentifier: 'tz_manage',
      title: 'Manage & Sync',
      icon: { iconType: 'SETTINGS' },
      selected: activeTab === 'manage',
      endpoint: { browseEndpoint: { browseId: 'FEtt_myfeed', params: 'tab=manage' } },
      content: manageContent
    }
  });

  const sections = [
    {
      tvSecondaryNavSectionRenderer: {
        tabs: allTabs
      }
    }
  ];

  return {
    responseContext: { serviceTrackingParams: [] },
    trackingParams: 'CAA=',
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            header: {
              tvSurfaceHeaderRenderer: {
                title: { runs: [{ text: 'My Feed' }] }
              }
            },
            sections
          }
        }
      }
    }
  };
}

export async function handleMyFeedBrowseRequest(parsed) {
  const restriction = getRestrictionStatus();
  if (restriction.supervised || restriction.restricted) {
    return buildMyFeedBrowseResponse({ state: { channels: [], groups: [], channelGroups: {} }, session: null, restriction });
  }

  const state = getStoreState();
  const channels = state.channels || [];
  const sig = channels.map((c) => c.id).sort().join(',');

  if (typeof parsed?.continuation === 'string' && parsed.continuation.startsWith('TZMF_TAB:')) {
    const targetCid = parsed.continuation.slice('TZMF_TAB:'.length);
    const targetCh = channels.find((c) => c.id === targetCid);
    if (!activeMyFeedSession || activeChannelsSig !== sig || activeMyFeedSession.aborted) {
      activeMyFeedSession = new MyFeedSession(channels);
      activeChannelsSig = sig;
    }
    activeMyFeedSession.loadFromCache();
    const watchStatesOnce = getWatchStates();
  const videosByCid = new Map();
  if (session?.videoMap) {
    for (const v of session.videoMap.values()) {
      let arr = videosByCid.get(v.cid);
      if (!arr) {
        arr = [];
        videosByCid.set(v.cid, arr);
      }
      arr.push(v);
    }
  }
    const hideWatched = Boolean(configRead('hideWatchedInMyFeed'));
    let list = activeMyFeedSession.getSortedVideos({ channelIds: [targetCid], hideWatched, maxAgeSec: null, watchStates: watchStatesOnce });
    if (targetCh && !activeMyFeedSession.offline && list.length === 0) {
      const chCur = activeMyFeedSession.channelCursors.get(targetCid);
      const chStale = !chCur || !chCur.fetchedAt || (Date.now() - chCur.fetchedAt > FEED_REFRESH_TTL_MS);
      if (chStale) {
        const sub = new MyFeedSession([targetCh]);
        try {
          await Promise.race([
            sub.refreshInitial(null, { skipFresh: false }),
            new Promise((resolve) => setTimeout(resolve, 6500))
          ]);
          for (const v of sub.videoMap.values()) activeMyFeedSession._upsertVideo(v);
          const sc = sub.channelCursors.get(targetCid);
          if (sc) activeMyFeedSession.channelCursors.set(targetCid, sc);
        } catch {}
        list = activeMyFeedSession.getSortedVideos({ channelIds: [targetCid], hideWatched, maxAgeSec: null, watchStates: watchStatesOnce });
      }
    }
    const slice = list.slice(0, BATCH_SIZE);
    const tabKey = `ch:${targetCid}`;
    if (typeof window !== 'undefined') {
      window.__tzMyFeedQueue = { active: true, tab: tabKey, items: slice.slice() };
    }
    const moreAvail = list.length > slice.length || activeMyFeedSession.hasMoreHistory([targetCid]);
    let contOut = undefined;
    if (moreAvail && slice.length > 0) {
      const nextTok = `TZMF_NEXT:${++contSeq}`;
      continuationCursors.set(nextTok, { tab: tabKey, channelIds: [targetCid], offset: slice.length, showOlder: true, hideWatched });
      contOut = [{ nextContinuationData: { continuation: nextTok } }];
    }
    const gridItems = slice.length > 0
      ? slice.map((it) => makeVideoTile(it, true, tabKey))
      : [
          makeActionTile(
            'Refresh',
            'Check for uploads on this channel',
            'RETRY',
            { browseEndpoint: { browseId: 'FEtt_myfeed', params: `act=refresh&tab=${encodeURIComponent(tabKey)}&t=${Date.now()}` } },
            '#2ba640'
          )
        ];
    return {
      responseContext: { serviceTrackingParams: [] },
      continuationContents: {
        tvSurfaceContentContinuation: {
          trackingParams: 'CAA=',
          content: {
            gridRenderer: {
              items: gridItems,
              numColumns: 3,
              trackingParams: 'CAA=',
              ...(contOut ? { continuations: contOut } : {})
            }
          }
        }
      }
    };
  }

  if (typeof parsed?.continuation === 'string' && parsed.continuation.startsWith('TZMF_NEXT:')) {
    const cursor = continuationCursors.get(parsed.continuation);
    if (!cursor || !activeMyFeedSession) {
      return { responseContext: { serviceTrackingParams: [] }, continuationContents: { gridContinuation: { items: [] } } };
    }
    const chIds = cursor.channelIds || null;
    const watchStatesOnce = getWatchStates();
    let list = activeMyFeedSession.getSortedVideos({ channelIds: chIds, hideWatched: cursor.hideWatched, maxAgeSec: null, watchStates: watchStatesOnce });
    let safety = 0;
    while (
      list.length < cursor.offset + BATCH_SIZE &&
      activeMyFeedSession.hasMoreHistory(chIds) &&
      !activeMyFeedSession.aborted &&
      safety < 6
    ) {
      safety++;
      const added = await activeMyFeedSession.loadNextHistoryPage(chIds);
      if (added === 0 && !activeMyFeedSession._lastLoadAdvanced) break;
      list = activeMyFeedSession.getSortedVideos({ channelIds: chIds, hideWatched: cursor.hideWatched, maxAgeSec: null, watchStates: watchStatesOnce });
    }
    const slice = list.slice(cursor.offset, cursor.offset + BATCH_SIZE);
    const nextOffset = cursor.offset + slice.length;
    if (typeof window !== 'undefined' && slice.length > 0) {
      if (!window.__tzMyFeedTabItems) window.__tzMyFeedTabItems = {};
      const prevTab = window.__tzMyFeedTabItems[cursor.tab] || [];
      window.__tzMyFeedTabItems[cursor.tab] = [...prevTab, ...slice];
      if (window.__tzMyFeedQueue?.active && window.__tzMyFeedQueue.tab === cursor.tab) {
        window.__tzMyFeedQueue = { ...window.__tzMyFeedQueue, items: window.__tzMyFeedTabItems[cursor.tab] };
      }
    }
    const moreAvail = list.length > nextOffset || activeMyFeedSession.hasMoreHistory(chIds);
    let contOut = undefined;
    if (moreAvail && slice.length > 0) {
      const nextTok = `TZMF_NEXT:${cursor.tab}:${nextOffset}`;
      continuationCursors.set(nextTok, { ...cursor, offset: nextOffset });
      if (continuationCursors.size > 600) {
        const oldestKey = continuationCursors.keys().next().value;
        continuationCursors.delete(oldestKey);
      }
      contOut = [{ nextContinuationData: { continuation: nextTok } }];
    }
    return {
      responseContext: { serviceTrackingParams: [] },
      continuationContents: {
        gridContinuation: {
          items: slice.map((it) => makeVideoTile(it, true, cursor.tab)),
          trackingParams: 'CAA=',
          ...(contOut ? { continuations: contOut } : {})
        }
      }
    };
  }

  const p = parseBrowseParams(parsed?.params);
  if (p.tab) {
    activeFeedTab = p.tab;
    activeDisplayLimit = BATCH_SIZE;
    activeShowOlderHistory = false;
  } else if (p.grp) {
    activeFeedTab = p.grp === '__all__' ? 'all' : `grp:${p.grp}`;
    activeDisplayLimit = BATCH_SIZE;
    activeShowOlderHistory = false;
  } else if (!p.act) {
    activeFeedTab = 'all';
    activeDisplayLimit = BATCH_SIZE;
    activeShowOlderHistory = false;
  }
  if (p.act === 'toggleWatched') {
    configWrite('hideWatchedInMyFeed', !configRead('hideWatchedInMyFeed'));
  }

  if (channels.length === 0) {
    return buildMyFeedBrowseResponse({ state, session: null, restriction });
  }

  if (!activeMyFeedSession || activeChannelsSig !== sig || activeMyFeedSession.aborted) {
    activeMyFeedSession = new MyFeedSession(channels);
    activeChannelsSig = sig;
  }

    const prevIds = new Set(activeMyFeedSession.videoMap.keys());
    const cacheInfo = activeMyFeedSession.loadFromCache();
    const forceRefresh = p.act === 'refresh';

    const triggerBackgroundRefresh = (session) => {
      if (!session || session.aborted || session.offline || session._refreshing) return;
      const nowMs = Date.now();
      if (session._lastBgAttemptAt && nowMs - session._lastBgAttemptAt < 120000) return;
      session._lastBgAttemptAt = nowMs;
      setTimeout(() => {
        if (!session || session.aborted || session.offline || session._refreshing) return;
        const beforeIds = new Set(session.videoMap.keys());
        session.refreshInitial(null, { skipFresh: true }).then(() => {
          if (session.aborted) return;
          let added = 0;
          for (const vid of session.videoMap.keys()) {
            if (!beforeIds.has(vid)) added++;
          }
          if (added > 0 && typeof window !== 'undefined' && window._yttv) {
            showToast('My Feed Updated', `${added} new video${added === 1 ? '' : 's'} cached — tap Refresh or reopen My Feed`);
          }
        }).catch(() => {});
      }, 1500);
    };

    if (activeFeedTab !== 'manage' && !activeMyFeedSession.offline) {
      if (activeFeedTab.startsWith('ch:')) {
        const targetCid = activeFeedTab.slice(3);
        const targetCh = channels.find((c) => c.id === targetCid);
        const chCur = activeMyFeedSession.channelCursors.get(targetCid);
        const chStale = !chCur || !chCur.fetchedAt || (Date.now() - chCur.fetchedAt > FEED_REFRESH_TTL_MS);
        const chCached = activeMyFeedSession.getSortedVideos({ channelIds: [targetCid], hideWatched: false, maxAgeSec: null });
        if (targetCh && (forceRefresh || (chCached.length === 0 && chStale))) {
          const subSession = new MyFeedSession([targetCh]);
          try {
            await Promise.race([
              subSession.refreshInitial(null, { skipFresh: false }),
              new Promise((resolve) => setTimeout(resolve, 6500))
            ]);
            for (const v of subSession.videoMap.values()) activeMyFeedSession._upsertVideo(v);
            const sc = subSession.channelCursors.get(targetCid);
            if (sc) activeMyFeedSession.channelCursors.set(targetCid, sc);
          } catch {}
        } else if (targetCh && chStale) {
          triggerBackgroundRefresh(activeMyFeedSession);
        }
      } else if (forceRefresh || !cacheInfo.hasCachedItems) {
        const waitMs = forceRefresh ? (channels.length > 5 ? 11000 : 7500) : (channels.length > 5 ? 5500 : 4500);
        try {
          await Promise.race([
            activeMyFeedSession.refreshInitial(null, { skipFresh: !forceRefresh }),
            new Promise((resolve) => setTimeout(resolve, waitMs))
          ]);
        } catch {}
      } else if (cacheInfo.isStale) {
        // Instant 0ms render from cache; refresh stale channels silently in background
        triggerBackgroundRefresh(activeMyFeedSession);
      }
    }

  const hideWatched = Boolean(configRead('hideWatchedInMyFeed'));
  let filterIds = null;
  if (activeFeedTab.startsWith('ch:')) {
    filterIds = [activeFeedTab.slice(3)];
  } else if (activeFeedTab.startsWith('grp:')) {
    const gid = activeFeedTab.slice(4);
    filterIds = channels.filter((c) => (state.channelGroups?.[c.id] || []).includes(gid)).map((c) => c.id);
  }

  if (p.act === 'more' && activeFeedTab !== 'manage') {
    activeShowOlderHistory = true;
    activeDisplayLimit += BATCH_SIZE;
    let cur = activeMyFeedSession.getSortedVideos({ channelIds: filterIds, hideWatched, maxAgeSec: null });
    let safety = 0;
    while (cur.length < activeDisplayLimit && activeMyFeedSession.hasMoreHistory(filterIds) && !activeMyFeedSession.aborted && safety < 6) {
      safety++;
      const added = await activeMyFeedSession.loadNextHistoryPage(filterIds);
      if (added === 0 && !activeMyFeedSession._lastLoadAdvanced) break;
      cur = activeMyFeedSession.getSortedVideos({ channelIds: filterIds, hideWatched, maxAgeSec: null });
    }
  }

  return buildMyFeedBrowseResponse({
    state,
    session: activeMyFeedSession,
    activeTab: activeFeedTab,
    displayLimit: activeDisplayLimit,
    showOlderHistory: activeShowOlderHistory,
    hideWatched,
    restriction
  });
}
