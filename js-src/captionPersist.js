import { configRead, configWrite } from './config.js';

const CAPTION_KEYS = ['yt-player-caption-display-settings'];

function syncCaptionStyle() {
  if (!configRead('enableCaptionStylePersistence')) return;
  try {
    const saved = configRead('captionRawKeyBackups') || {};
    let changed = false;
    for (const k of CAPTION_KEYS) {
      const raw = window.localStorage.getItem(k);
      if (raw) {
        if (saved[k] !== raw) {
          saved[k] = raw;
          changed = true;
        }
      } else if (saved[k]) {
        window.localStorage.setItem(k, saved[k]);
      }
    }
    if (changed) {
      configWrite('captionRawKeyBackups', saved);
    }
  } catch {}
}

if (typeof window !== 'undefined') {
  syncCaptionStyle();
  window.addEventListener('hashchange', syncCaptionStyle, false);
}
