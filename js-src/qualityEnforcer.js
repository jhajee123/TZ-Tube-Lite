import { configRead, configChangeEmitter } from './config.js';

/**
 * Enforces <=1080p playback quality and applies preferred quality with
 * automatic fallback to lower resolutions when 1080p is unavailable.
 */
export function selectTargetQuality(availableQualities, preferredQuality, maxResolution = 1080) {
  if (!Array.isArray(availableQualities) || availableQualities.length === 0) return null;
  const maxH = Math.min(1080, Number(maxResolution) || 1080);

  const parseH = (q) => parseInt(q?.qualityLabel, 10) || 0;
  const eligible = availableQualities.filter((q) => {
    const h = parseH(q);
    return h === 0 || h <= maxH;
  });
  const pool = eligible.length ? eligible : availableQualities;

  if (!preferredQuality || preferredQuality === 'auto') {
    // Default to highest eligible <= 1080p
    const sorted = [...pool].sort((a, b) => parseH(b) - parseH(a));
    return sorted[0];
  }

  const targetH = Math.min(parseInt(preferredQuality, 10) || maxH, maxH);
  const exact = pool.find((q) => parseH(q) === targetH);
  if (exact) return exact;

  // Fallback to closest lower resolution first, then lowest available
  const lower = pool
    .filter((q) => parseH(q) > 0 && parseH(q) <= targetH)
    .sort((a, b) => parseH(b) - parseH(a));
  if (lower.length) return lower[0];

  return pool[pool.length - 1];
}

class PreferredQualityHandler {
  #player = null;
  #lastVideoId = null;
  #applied = false;

  constructor() {
    if (typeof document !== 'undefined') {
      this.#poll();
      configChangeEmitter.addEventListener('configChange', (ev) => {
        if (ev.detail?.key === 'preferredVideoQuality' || ev.detail?.key === 'maxResolution') {
          this.#apply();
        }
      });
    }
  }

  #poll() {
    const p = document.querySelector('.html5-video-player');
    if (!p) return setTimeout(() => this.#poll(), 250);
    this.#player = p;
    p.addEventListener('onStateChange', this.#onState);
    this.#onState();
  }

  #onState = () => {
    const state = this.#player?.getPlayerStateObject?.();
    const vid = this.#player?.getVideoData?.()?.video_id;
    if (vid !== this.#lastVideoId) {
      this.#lastVideoId = vid;
      this.#applied = false;
    }
    if (state?.isPlaying && !this.#applied) {
      this.#apply();
      this.#applied = true;
    }
  };

  #apply() {
    if (!this.#player) return;
    try {
      const avail = this.#player.getAvailableQualityData?.();
      const pref = configRead('preferredVideoQuality');
      const maxH = configRead('maxResolution');
      const match = selectTargetQuality(avail, pref, maxH);
      if (match?.quality) {
        this.#player.setPlaybackQualityRange(match.quality, match.quality);
      }
    } catch {}
  }
}

if (typeof window !== 'undefined') {
  new PreferredQualityHandler();
}
