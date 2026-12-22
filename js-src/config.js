/**
 * TZ-Tube Lite configuration store.
 * Preferences live in localStorage under `tztube_lite_config_v1` (distinct from
 * upstream `ytaf-configuration` so settings stay isolated and clean).
 * Clearing feed/HTTP caches never clears this config or SQLite subscriptions.
 */
const CONFIG_KEY = 'tztube_lite_config_v1';

export const ALLOWED_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
export const SEVEN_DAYS_SEC = 7 * 86400;
export const BATCH_SIZE = 20;

const defaults = {
  // Core YouTube & AdBlock / SponsorBlock
  enableAdBlock: true,
  enableSponsorBlock: true,
  enableSponsorBlockToasts: true,
  sponsorBlockManualSkips: ['intro', 'outro', 'filler'],
  enableSponsorBlockSponsor: true,
  enableSponsorBlockIntro: true,
  enableSponsorBlockOutro: true,
  enableSponsorBlockInteraction: true,
  enableSponsorBlockSelfPromo: true,
  enableSponsorBlockPreview: true,
  enableSponsorBlockMusicOfftopic: true,
  enableSponsorBlockFiller: false,
  enableSponsorBlockHighlight: true,

  // Playback requirements (1080p Full HD target TV)
  maxResolution: 1080,
  preferredVideoQuality: '1080p',
  videoPreferredCodec: 'auto', // 'auto' (hardware-preferred), 'vp9', 'avc1', 'av01'
  videoSpeed: 1,
  enableCaptionStylePersistence: true,
  captionStyleSettings: null,
  captionRawKeyBackups: {},

  // Low-RAM UI & disabled clutter
  lowRamUi: true,
  enableHideEndScreenCards: true,
  enablePatchingVideoPlayer: true,
  enableSpeedControlsButton: true,
  reloadHomeOnStartup: true,

  // Sidebar & My Feed
  showMyFeedInSidebar: true,
  hideWatchedInMyFeed: false,
  disabledSidebarContents: [],
  sidebarContentsOrder: [],
  disableChannelsOnSidebar: false,
  sidebarHistoryMigrated: false,
  sidebarOrderV2: false
};

let localConfig = null;
function ensureLoaded() {
  if (localConfig) return;
  try {
    const raw = window.localStorage.getItem(CONFIG_KEY);
    localConfig = raw ? { ...defaults, ...JSON.parse(raw) } : { ...defaults };
  } catch {
    localConfig = { ...defaults };
  }
  // Enforce hard limits per TZ-Tube Lite spec
  if (!ALLOWED_SPEEDS.includes(Number(localConfig.videoSpeed))) {
    localConfig.videoSpeed = 1;
  }
  localConfig.maxResolution = Math.min(1080, Number(localConfig.maxResolution) || 1080);
}

export function configRead(key) {
  ensureLoaded();
  if (localConfig[key] === undefined) {
    localConfig[key] = Array.isArray(defaults[key]) ? [...defaults[key]] : defaults[key];
  }
  return localConfig[key];
}

export function configWrite(key, value) {
  ensureLoaded();
  if (key === 'videoSpeed' && !ALLOWED_SPEEDS.includes(Number(value))) {
    value = 1;
  }
  if (key === 'maxResolution') {
    value = Math.min(1080, Math.max(360, Number(value) || 1080));
  }
  localConfig[key] = value;
  try {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(localConfig));
  } catch {}
  configChangeEmitter.dispatchEvent(new CustomEvent('configChange', { detail: { key, value } }));
}

export const configChangeEmitter = {
  listeners: {},
  addEventListener(type, cb) {
    (this.listeners[type] ||= []).push(cb);
  },
  dispatchEvent(ev) {
    const list = this.listeners[ev.type];
    if (!list) return;
    for (const cb of list) {
      try { cb.call(this, ev); } catch {}
    }
  }
};
