import { ALLOWED_SPEEDS, configRead } from './config.js';
import { buttonItem, overlayPanelItemListRenderer, showModal } from './ytUI.js';

export function speedSettings() {
  const cur = Number(configRead('videoSpeed')) || 1;
  let selectedIdx = Math.max(0, ALLOWED_SPEEDS.indexOf(cur));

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

let bound = false;
function bindVideoSpeed() {
  if (bound || typeof document === 'undefined') return;
  const v = document.querySelector('video');
  if (!v) return setTimeout(bindVideoSpeed, 500);
  bound = true;
  const apply = () => {
    const s = Number(configRead('videoSpeed')) || 1;
    v.playbackRate = ALLOWED_SPEEDS.includes(s) ? s : 1;
  };
  v.addEventListener('canplay', apply);
  v.addEventListener('playing', apply);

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
