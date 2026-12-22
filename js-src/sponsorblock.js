import { configRead } from './config.js';
import { showToast } from './ytUI.js';

export const SEGMENT_NAMES = {
  sponsor: 'Sponsored Segment',
  intro: 'Intro',
  outro: 'Outro',
  interaction: 'Interaction Reminder',
  selfpromo: 'Self-Promotion',
  preview: 'Recap / Preview',
  filler: 'Tangent',
  music_offtopic: 'Non-Music Part',
  poi_highlight: 'Highlight'
};

const BAR_TYPES = {
  sponsor: { color: '#00d400', opacity: '0.7' },
  intro: { color: '#00ffff', opacity: '0.7' },
  outro: { color: '#0202ed', opacity: '0.7' },
  interaction: { color: '#cc00ff', opacity: '0.7' },
  selfpromo: { color: '#ffff00', opacity: '0.7' },
  preview: { color: '#008fd6', opacity: '0.7' },
  filler: { color: '#7300FF', opacity: '0.9' },
  music_offtopic: { color: '#ff9900', opacity: '0.7' },
  poi_highlight: { color: '#9b044c', opacity: '0.7' }
};

async function sha256Prefix4(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  const bytes = new Uint8Array(buf);
  return ((bytes[0] << 8) | bytes[1]).toString(16).padStart(4, '0');
}

class SponsorBlockHandler {
  video = null;
  active = true;
  attachVideoTimeout = null;
  nextSkipTimeout = null;
  sliderInterval = null;
  observer = null;
  segments = null;
  skippableCategories = [];
  manualSkippableCategories = [];
  skippedCategories = new Map();

  constructor(videoID) {
    this.videoID = videoID;
  }

  async init() {
    try {
      const videoHash = await sha256Prefix4(this.videoID);
      const cats = ['sponsor', 'intro', 'outro', 'interaction', 'selfpromo', 'preview', 'filler', 'music_offtopic', 'poi_highlight'];
      const resp = await fetch(`https://sponsor.ajay.app/api/skipSegments/${videoHash}?categories=${encodeURIComponent(JSON.stringify(cats))}`);
      if (!resp.ok) return;
      const results = await resp.json();
      const result = results.find((v) => v.videoID === this.videoID);
      if (!this.active || !result?.segments?.length) return;

      this.segments = result.segments;
      this.manualSkippableCategories = configRead('sponsorBlockManualSkips');
      this.skippableCategories = this.getSkippableCategories();
      this.scheduleSkipHandler = () => {
        const slider = document.querySelector('div[idomkey="slider"]');
        const sliderRect = slider?.getBoundingClientRect();
        const isOldUI = !document.querySelector('div[idomkey="Metadata-Section"]');
        if (isOldUI && sliderRect && this.segmentsoverlay) {
          this.segmentsoverlay.style.setProperty('top', `${sliderRect.top}px`, 'important');
        }
        this.scheduleSkip();
      };
      this.durationChangeHandler = () => this.buildOverlay();
      this.attachVideo();
      this.buildOverlay();
    } catch {}
  }

  getSkippableCategories() {
    const map = [
      ['enableSponsorBlockSponsor', 'sponsor'],
      ['enableSponsorBlockIntro', 'intro'],
      ['enableSponsorBlockOutro', 'outro'],
      ['enableSponsorBlockInteraction', 'interaction'],
      ['enableSponsorBlockSelfPromo', 'selfpromo'],
      ['enableSponsorBlockPreview', 'preview'],
      ['enableSponsorBlockFiller', 'filler'],
      ['enableSponsorBlockMusicOfftopic', 'music_offtopic']
    ];
    return map.filter(([k]) => configRead(k)).map(([, v]) => v);
  }

  attachVideo() {
    clearTimeout(this.attachVideoTimeout);
    this.video = document.querySelector('video');
    if (!this.video) {
      this.attachVideoTimeout = setTimeout(() => this.attachVideo(), 150);
      return;
    }
    this.video.addEventListener('play', this.scheduleSkipHandler);
    this.video.addEventListener('pause', this.scheduleSkipHandler);
    this.video.addEventListener('timeupdate', this.scheduleSkipHandler);
    this.video.addEventListener('durationchange', this.durationChangeHandler);
  }

  buildOverlay() {
    if (this.segmentsoverlay || !this.video?.duration) return;
    const videoDuration = this.video.duration;
    const slider = document.querySelector('div[idomkey="slider"]');
    if (!slider) return setTimeout(() => this.active && this.buildOverlay(), 150);

    const overlay = document.createElement('div');
    overlay.classList.add('ytLrProgressBarSlider', 'ytLrProgressBarSliderRectangularProgressBar');
    overlay.style.setProperty('z-index', '10', 'important');
    overlay.style.setProperty('background-color', 'rgba(0, 0, 0, 0)', 'important');
    overlay.style.setProperty('width', '72rem', 'important');
    overlay.style.setProperty('left', '4rem', 'important');
    const sliderRect = slider.getBoundingClientRect();
    if (!slider.classList.contains('ytLrProgressBarSlider')) {
      for (const c of slider.classList) overlay.classList.add(c);
      overlay.style.setProperty('height', `${sliderRect.height}px`, 'important');
      overlay.style.setProperty('bottom', `${sliderRect.bottom - sliderRect.top}px`, 'important');
    }

    for (const seg of this.segments) {
      const [start, end] = seg.segment;
      const bt = BAR_TYPES[seg.category] || { color: 'blue', opacity: '0.7' };
      const elm = document.createElement('div');
      elm.style.setProperty('background-color', bt.color, 'important');
      elm.style.setProperty('opacity', bt.opacity, 'important');
      elm.style.setProperty('height', '100%', 'important');
      elm.style.setProperty('width', `${seg.category === 'poi_highlight' ? 1 : (100 * (end - start)) / videoDuration}%`, 'important');
      elm.style.setProperty('left', `${(100 * start) / videoDuration}%`, 'important');
      elm.style.setProperty('position', 'absolute', 'important');
      overlay.appendChild(elm);
    }
    this.segmentsoverlay = overlay;

    this.observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.removedNodes) {
          for (const node of m.removedNodes) {
            if (node === this.segmentsoverlay && this.slider) this.slider.appendChild(this.segmentsoverlay);
          }
        }
      }
      const pb = document.querySelector('ytlr-progress-bar');
      if (pb) {
        this.segmentsoverlay.style.setProperty('display', pb.getAttribute('hybridnavfocusable') === 'false' ? 'none' : 'block', 'important');
      }
    });

    this.sliderInterval = setInterval(() => {
      this.slider = document.querySelector('ytlr-redux-connect-ytlr-progress-bar');
      if (this.slider) {
        clearInterval(this.sliderInterval);
        this.sliderInterval = null;
        this.observer.observe(this.slider, { childList: true, subtree: true });
        this.slider.appendChild(this.segmentsoverlay);
      }
    }, 500);
  }

  scheduleSkip() {
    clearTimeout(this.nextSkipTimeout);
    this.nextSkipTimeout = null;
    if (!this.active || !this.video || this.video.paused) return;

    const next = this.segments
      .filter((s) => s.segment[0] > this.video.currentTime - 0.3 && s.segment[1] > this.video.currentTime - 0.3)
      .sort((a, b) => a.segment[0] - b.segment[0]);
    if (!next.length) return;

    const seg = next[0];
    const [start, end] = seg.segment;
    this.nextSkipTimeout = setTimeout(() => {
      if (!this.active || this.video.paused || !this.skippableCategories.includes(seg.category)) return;
      if (this.manualSkippableCategories.includes(seg.category)) return;
      const skipName = SEGMENT_NAMES[seg.category] || seg.category;
      const prev = this.skippedCategories.get(seg.UUID);
      if (prev) {
        prev.count++;
        prev.lastSkipped = Date.now();
        if (prev.lastSkipped - prev.firstSkipped < 1000) {
          if (!prev.hasShownToast && configRead('enableSponsorBlockToasts')) {
            showToast('SponsorBlock', `Not skipping ${skipName}`);
            prev.hasShownToast = true;
          }
          return;
        }
      } else {
        this.skippedCategories.set(seg.UUID, { count: 1, firstSkipped: Date.now(), lastSkipped: Date.now(), hasShownToast: false });
      }
      if (configRead('enableSponsorBlockToasts')) {
        showToast('SponsorBlock', `Skipping ${skipName}`);
      }
      this.video.currentTime = this.video.duration - end < 1 ? end - 1 : end;
      this.scheduleSkip();
    }, Math.max(0, (start - this.video.currentTime) * 1000));
  }

  destroy() {
    this.active = false;
    clearTimeout(this.nextSkipTimeout);
    clearTimeout(this.attachVideoTimeout);
    clearInterval(this.sliderInterval);
    this.observer?.disconnect();
    this.segmentsoverlay?.remove();
    if (this.video) {
      this.video.removeEventListener('play', this.scheduleSkipHandler);
      this.video.removeEventListener('pause', this.scheduleSkipHandler);
      this.video.removeEventListener('timeupdate', this.scheduleSkipHandler);
      this.video.removeEventListener('durationchange', this.durationChangeHandler);
    }
    this.skippedCategories.clear();
  }
}

window.sponsorblock = null;
window.addEventListener('hashchange', () => {
  try {
    const newURL = new URL(location.hash.substring(1), location.href);
    const videoID = newURL.search.replace('?v=', '').split('&')[0];
    if (videoID && (!window.sponsorblock || window.sponsorblock.videoID !== videoID)) {
      try { window.sponsorblock?.destroy(); } catch {}
      window.sponsorblock = null;
      if (configRead('enableSponsorBlock')) {
        window.sponsorblock = new SponsorBlockHandler(videoID);
        window.sponsorblock.init();
      }
    }
  } catch {}
}, false);
