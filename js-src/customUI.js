import { extractAssignedFunctions } from './astScan.js';
import { configRead } from './config.js';
import { hasChannel } from './feedStore.js';
import { filterAndPairSpeedActions, isCaptionsAction, makeMyFeedActionButton } from './ytUI.js';

function patchActionsConstructor(key) {
  const origMethod = window._yttv[key];
  if (typeof origMethod !== 'function' || origMethod.__tzPatched) return false;
  const origSrc = origMethod.toString();
  const isClass = /^class\s/.test(origSrc);
  const functions = extractAssignedFunctions(origSrc);
  const engBtn = functions
    .find((f) => f.rhs.includes('engagementActions'))
    ?.left.split('.')[1];
  const settingsBtn =
    functions.find((f) => f.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS'))?.left.split('.')[1] ||
    functions.find((f) => f.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS'))?.left.split('.')[1];

  function patchInstance(inst) {
    if (!inst || typeof inst !== 'object' || inst.__tzInstPatched) return;
    inst.__tzInstPatched = true;
    const showSpeed = configRead('enableSpeedControlsButton');
    const origEngFn = engBtn && typeof inst[engBtn] === 'function' ? inst[engBtn] : null;
    const origSettingsFn = settingsBtn && typeof inst[settingsBtn] === 'function' ? inst[settingsBtn] : null;

    if (origEngFn) {
      inst[engBtn] = function () {
        const raw = origEngFn.apply(this, arguments);
        const hasCcInEng = Array.isArray(raw) && raw.some(isCaptionsAction);
        inst.__tzSpeedInEng = hasCcInEng || !origSettingsFn;
        const chId = window.__tzCurrentVideoChannel?.id || '';
        const myFeedButton = makeMyFeedActionButton(hasChannel(chId));
        return filterAndPairSpeedActions(raw, {
          includeSpeed: showSpeed && inst.__tzSpeedInEng,
          speed: configRead('videoSpeed'),
          myFeedButton
        });
      };
    }

    if (origSettingsFn && showSpeed) {
      inst[settingsBtn] = function () {
        const raw = origSettingsFn.apply(this, arguments);
        const hasCcInSettings = Array.isArray(raw) && raw.some(isCaptionsAction);
        let speedInEng = inst.__tzSpeedInEng;
        if (speedInEng === undefined && !hasCcInSettings && origEngFn) {
          try {
            const engRaw = origEngFn.apply(this, arguments);
            speedInEng = Array.isArray(engRaw) && engRaw.some(isCaptionsAction);
            inst.__tzSpeedInEng = speedInEng;
          } catch {}
        }
        if (speedInEng && !hasCcInSettings) return raw;
        return filterAndPairSpeedActions(raw, {
          includeSpeed: true,
          speed: configRead('videoSpeed')
        });
      };
    }
  }

  function YtlrPlayerActionsContainer(...args) {
    if (!(this instanceof YtlrPlayerActionsContainer)) {
      if (isClass) {
        const inst = Reflect.construct(origMethod, args, YtlrPlayerActionsContainer);
        patchInstance(inst);
        return inst;
      }
      const res = origMethod.apply(this, args);
      if (this && typeof this === 'object') patchInstance(this);
      if (res && typeof res === 'object') patchInstance(res);
      return res;
    }
    const inst = isClass
      ? Reflect.construct(origMethod, args, YtlrPlayerActionsContainer)
      : (origMethod.apply(this, args), this);
    patchInstance(inst);
    return inst;
  }

  if (configRead('enablePatchingVideoPlayer')) {
    YtlrPlayerActionsContainer.__tzPatched = true;
    YtlrPlayerActionsContainer.prototype = origMethod.prototype;
    try { Object.assign(YtlrPlayerActionsContainer, origMethod); } catch {}
    window._yttv[key] = YtlrPlayerActionsContainer;
    return true;
  }
  return false;
}

let patchTicks = 0;
function applyPatches() {
  patchTicks++;
  if (window._yttv) {
    const methods = Object.keys(window._yttv).filter((k) => {
      const fn = window._yttv[k];
      if (typeof fn !== 'function' || fn.__tzPatched) return false;
      const src = fn.toString();
      return (
        src.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_FEATURED_ACTION') ||
        (src.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS') && src.includes('engagementActions'))
      );
    });
    for (const k of methods) {
      patchActionsConstructor(k);
    }
  }
  // Keep checking briefly in case player action modules lazy-load into window._yttv after startup
  if (patchTicks < 180) {
    setTimeout(applyPatches, patchTicks < 30 ? 250 : 1000);
  }
}

if (document.readyState === 'complete' || document.readyState === 'interactive') applyPatches();
else window.addEventListener('DOMContentLoaded', applyPatches, { once: true });
