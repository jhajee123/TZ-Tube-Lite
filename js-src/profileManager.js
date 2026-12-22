/**
 * Google profile detection and parental control / supervised-account guard.
 * Reads YouTube TV's active session identity (`ytcfg` + intercepted InnerTube
 * headers/context) without ever exporting or duplicating Google credentials.
 */
let capturedClient = null;
let capturedHeaders = {};
let supervisedDetected = false;
let restrictedModeDetected = false;

export function captureInnerTubeRequest(url, headers, bodyStr) {
  try {
    if (!url || !url.includes('/youtubei/v1/')) return;
    if (headers) {
      const copy = {};
      const readHeader = (k) => {
        if (typeof headers.get === 'function') return headers.get(k);
        return headers[k] || headers[k.toLowerCase()];
      };
      for (const h of ['X-Goog-PageId', 'X-Goog-AuthUser', 'X-Goog-Visitor-Id', 'Authorization']) {
        const v = readHeader(h);
        if (v) copy[h] = v;
      }
      if (Object.keys(copy).length > 0) {
        capturedHeaders = { ...capturedHeaders, ...copy };
      }
    }
    const keyMatch = url.match(/[?&]key=([^&]+)/);
    if (bodyStr && bodyStr.includes('"context"')) {
      const parsed = JSON.parse(bodyStr);
      if (parsed?.context?.client) {
        capturedClient = {
          apiKey: keyMatch ? keyMatch[1] : (capturedClient?.apiKey || ''),
          context: parsed.context
        };
      }
      if (parsed?.context?.user?.lockedSafetyMode) {
        restrictedModeDetected = true;
      }
    } else if (keyMatch && capturedClient && !capturedClient.apiKey) {
      capturedClient.apiKey = keyMatch[1];
    }
  } catch {}
}

export function inspectAccountResponse(url, data) {
  if (!data || typeof data !== 'object') return;
  try {
    const s = JSON.stringify(data).slice(0, 12000);
    if (
      url?.includes('/youtubei/v1/account/') ||
      url?.includes('/youtubei/v1/guide') ||
      url?.includes('/youtubei/v1/browse')
    ) {
      if (
        s.includes('"isSupervised":true') ||
        s.includes('"supervisedAccount"') ||
        s.includes('"KIDS_EXPERIENCE"') ||
        s.includes('"FAMILY_LINK"') ||
        s.includes('"isChild":true')
      ) {
        supervisedDetected = true;
      }
      if (s.includes('"lockedSafetyMode":true')) {
        restrictedModeDetected = true;
      }
    }
  } catch {}
}

export function getProfileKey() {
  try {
    const cfg = window.ytcfg;
    const ds = cfg?.get?.('DATASYNC_ID');
    if (ds && typeof ds === 'string' && ds.trim()) return ds.trim();
    const del = cfg?.get?.('DELEGATED_SESSION_ID');
    if (del && typeof del === 'string' && del.trim()) return 'del_' + del.trim();
    const pageId = capturedHeaders['X-Goog-PageId'];
    if (pageId) return 'page_' + pageId;
    const idx = cfg?.get?.('SESSION_INDEX');
    const loggedIn = cfg?.get?.('LOGGED_IN');
    if (loggedIn && idx !== undefined && idx !== null) return 'idx_' + String(idx);
  } catch {}
  return 'guest';
}

export function getRestrictionStatus() {
  let supervised = supervisedDetected;
  let restricted = restrictedModeDetected;
  try {
    const cfg = window.ytcfg;
    if (cfg?.get?.('INNERTUBE_CONTEXT')?.user?.lockedSafetyMode) restricted = true;
    if (cfg?.get?.('KIDS_EXPERIENCE') || cfg?.get?.('IS_SUPERVISED_ACCOUNT') || cfg?.get?.('IS_CHILD_ACCOUNT')) {
      supervised = true;
    }
  } catch {}
  return { supervised, restricted };
}

export function getAuthenticatedClientConfig(forceWeb = false) {
  let apiKey = capturedClient?.apiKey || '';
  let ctx = capturedClient?.context;
  try {
    const cfg = window.ytcfg;
    if (!apiKey) apiKey = cfg?.get?.('INNERTUBE_API_KEY') || '';
    if (!ctx) ctx = cfg?.get?.('INNERTUBE_CONTEXT');
  } catch {}

  const baseClient = ctx?.client || {};
  const userCtx = ctx?.user || {};
  const client = forceWeb
    ? {
        clientName: 'WEB',
        clientVersion: '2.20251201.00.00',
        hl: baseClient.hl || 'en',
        gl: baseClient.gl || 'US'
      }
    : baseClient;

  return {
    apiKey,
    context: {
      client,
      user: userCtx
    },
    headers: {
      'Content-Type': 'application/json',
      ...(capturedHeaders['Authorization'] ? { Authorization: capturedHeaders['Authorization'] } : {}),
      ...(capturedHeaders['X-Goog-PageId'] ? { 'X-Goog-PageId': capturedHeaders['X-Goog-PageId'] } : {}),
      ...(capturedHeaders['X-Goog-AuthUser'] ? { 'X-Goog-AuthUser': capturedHeaders['X-Goog-AuthUser'] } : {}),
      ...(capturedHeaders['X-Goog-Visitor-Id'] ? { 'X-Goog-Visitor-Id': capturedHeaders['X-Goog-Visitor-Id'] } : {})
    }
  };
}
