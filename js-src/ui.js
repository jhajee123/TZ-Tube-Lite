import { configRead } from './config.js';
import modernUI from './settings.js';
import resolveCommand, { patchResolveCommand } from './resolveCommand.js';
import { reloadGuide, openSidebarItemMenu } from './sidebar.js';
import { patchYttvJson } from './adblock.js';

const CSS = `
.ytLrWatchDefaultShadow,div[idomkey="shadow"]{background-image:linear-gradient(to bottom,rgba(0,0,0,0) 0,rgba(0,0,0,.8) 90%)!important;background-color:rgba(0,0,0,.3)!important;display:block!important;height:100%!important;pointer-events:none!important;position:absolute!important;width:100%!important}
.ytLrWatchDefault2025Shadow{background-color:rgba(11,11,11,.5)!important}
.ytLrTileHeaderRendererShorts,ytlr-guide-entry-renderer[aria-label="Shorts"]{display:none!important}
.ytLrOverlayPanelHeaderRendererSubtitle{white-space:pre-wrap!important}
.ytLrProgressBarPlayhead,.ytLrProgressBarPlayed{z-index:1!important}
.ytLrSearchBarSearchVoice{display:block;position:absolute;left:0;top:0;pointer-events:auto}
.ytLrSearchVoiceHost{font-size:3rem}
.ytLrSearchVoiceMicButtonHost{background-color:rgba(255,255,255,.1);border-radius:50%;color:#f1f1f1;display:block;text-align:center;width:1em;height:1em}
.ytLrSearchVoiceMicButtonIcon{display:inline-block;font-size:.5em;height:1em;width:1em;margin-top:.5em;vertical-align:top!important}
`;

let guideHoldTimer = null;
let guideLongPressFired = false;
const numKeys = { 48: 0, 49: 1, 50: 2, 51: 3, 52: 4, 53: 5, 54: 6, 55: 7, 56: 8, 57: 9 };

const waitDom = setInterval(() => {
  if (!document.body) return;
  clearInterval(waitDom);
  patchYttvJson();
  initUI();
  patchResolveCommand();
  reloadGuide();
  let tries = 0;
  const hookPoll = setInterval(() => {
    tries++;
    patchYttvJson();
    patchResolveCommand();
    if (!window.__tzGuidePatched && tries % 2 === 0) reloadGuide();
    if (tries >= 30) clearInterval(hookPoll);
  }, 800);
}, 100);

function getFocusedGuideItem() {
  const focusEl = document.querySelector(
    'ytlr-guide-entry-renderer.zylon-focus, ytlr-guide-entry-renderer[focused], ytlr-guide-entry-renderer[aria-selected="true"], ytlr-guide-entry-renderer:focus, .zylon-focus'
  );
  const entry = focusEl?.closest?.('ytlr-guide-entry-renderer') || (document.activeElement?.closest?.('ytlr-guide-entry-renderer'));
  if (!entry) return null;
  const label = (entry.textContent || '').trim();
  const list = window.__tzGuideList || [];
  const match = list.find((it) => it.title && label.includes(it.title));
  return match || { browseId: '', title: label || 'Sidebar Item' };
}

function initUI() {
  const existingStyle = document.querySelector('style[nonce]');
  if (existingStyle) existingStyle.textContent += CSS;
  else {
    const s = document.createElement('style');
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  if (configRead('lowRamUi')) {
    try {
      const tc = window.tectonicConfig;
      if (tc?.featureSwitches) {
        tc.featureSwitches.isLimitedMemory = true;
        tc.featureSwitches.enableAnimations = false;
        tc.featureSwitches.enableOnScrollLinearAnimation = false;
        tc.featureSwitches.enableListAnimations = false;
      }
      if (tc?.clientData) tc.clientData.legacyApplicationQuality = 'low';
    } catch {}
  }

  const onKey = (evt) => {
    if (evt.keyCode === 13 || evt.keyCode === 23) {
      const focusedItem = getFocusedGuideItem();
      if (evt.type === 'keydown') {
        if (!evt.repeat && !guideHoldTimer && focusedItem?.browseId) {
          guideLongPressFired = false;
          guideHoldTimer = setTimeout(() => {
            guideHoldTimer = null;
            guideLongPressFired = true;
            openSidebarItemMenu(focusedItem.browseId, focusedItem.title, false);
          }, 550);
        }
        if (guideLongPressFired) {
          evt.preventDefault();
          evt.stopPropagation();
          evt.stopImmediatePropagation?.();
          return false;
        }
      } else if (evt.type === 'keyup' || evt.type === 'keypress') {
        if (evt.type === 'keyup' && guideHoldTimer) {
          clearTimeout(guideHoldTimer);
          guideHoldTimer = null;
        }
        if (guideLongPressFired) {
          if (evt.type === 'keyup') guideLongPressFired = false;
          evt.preventDefault();
          evt.stopPropagation();
          evt.stopImmediatePropagation?.();
          return false;
        }
      }
    }

    if (evt.keyCode in numKeys && evt.type === 'keydown') {
      const v = document.querySelector('video');
      if (v && v.duration) v.currentTime = (numKeys[evt.keyCode] / 10) * v.duration;
    }

    if (evt.keyCode === 404 && evt.type === 'keydown') {
      modernUI();
    }
    return true;
  };

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keypress', onKey, true);
  window.addEventListener('keyup', onKey, true);

  if (configRead('reloadHomeOnStartup')) {
    resolveCommand({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } });
  }
  reloadGuide();
}
