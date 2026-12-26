import { ALLOWED_SPEEDS, configRead } from './config.js';
import { buttonItem, overlayPanelItemListRenderer, showModal } from './ytUI.js';

export function getEffectiveSpeed() {
  const s = Number(configRead('videoSpeed')) || 1;
  return ALLOWED_SPEEDS.includes(s) ? s : 1;
}

export function applyPlaybackSpeed(speedOverride) {
  if (typeof document === 'undefined') return;
  const raw = speedOverride !== undefined ? Number(speedOverride) : getEffectiveSpeed();
  const target = ALLOWED_SPEEDS.includes(raw) ? raw : 1;
  const v = document.querySelector('video');
  if (v && Math.abs(v.playbackRate - target) > 0.001) {
    v.__tzApplyingSpeed = true;
    try {
      v.playbackRate = target;
    } finally {
      setTimeout(() => { v.__tzApplyingSpeed = false; }, 0);
    }
  }
  try {
    const player = document.querySelector('.html5-video-player');
    if (typeof player?.setPlaybackRate === 'function') {
      player.setPlaybackRate(target);
    }
  } catch {}
}

export function speedSettings() {
  const cur = getEffectiveSpeed();
  const selectedIdx = Math.max(0, ALLOWED_SPEEDS.indexOf(cur));

  const items = ALLOWED_SPEEDS.map((spd) =>
    buttonItem(
      { title: `${spd}x` },
      spd === cur ? { secondaryIcon: 'CHECK' } : null,
      [
        { signalAction: { signal: 'POPUP_BACK' } },
        {
          setClientSettingEndpoint: {
            settingDatas: [{ clientSettingEnum: { item: 'videoSpeed' }, intValue: spd }]
          }
        },
        { customAction: { action: 'SET_PLAYER_SPEED', parameters: spd } }
      ]
    )
  );

  showModal(
    { title: 'Playback Speed', subtitle: 'Supported speeds: 0.75x to 2x' },
    overlayPanelItemListRenderer(items, selectedIdx),
    'tz-speed-settings'
  );
}

let listenersAttached = false;
export function bindVideoSpeed() {
  if (listenersAttached || typeof document === 'undefined') return;
  listenersAttached = true;

  const onVideoEvent = (ev) => {
    const t = ev?.target;
    if (!t || t.nodeName !== 'VIDEO') return;
    if (ev.type === 'ratechange' && t.__tzApplyingSpeed) return;
    applyPlaybackSpeed();
  };

  for (const evtName of ['loadedmetadata', 'canplay', 'playing', 'play', 'ratechange']) {
    document.addEventListener(evtName, onVideoEvent, true);
  }

  const onKey = (e) => {
    if (e.keyCode === 406 || e.keyCode === 191) {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'keydown') speedSettings();
      return false;
    }
  };
  document.addEventListener('keydown', onKey, true);
}

if (typeof window !== 'undefined') {
  bindVideoSpeed();
}
