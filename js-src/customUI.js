import { extractAssignedFunctions } from './astScan.js';
import { configRead, configChangeEmitter } from './config.js';
import { hasChannel } from './feedStore.js';
import { filterAndPairSpeedActions, isCaptionsAction, makeMyFeedActionButton } from './ytUI.js';

const activeContainers = new Set();
let uiVersion = 0;

function patchShapeInVNode(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 16) return;
  if (Array.isArray(node)) {
    for (const child of node) patchShapeInVNode(child, depth + 1);
    return;
  }
  const cmdAction =
    node.props?.data?.command?.customAction?.action ||
    node.props?.data?.navigationEndpoint?.customAction?.action;
  if (cmdAction === 'TZ_SPEED_SETTINGS_SHOW') {
    // Shape 1 renders YtButton (_.UG) with visible capsule text ("1.5x") instead of icon-only circle (shape 6)
    node.props.shape = 1;
    node.props.hb = 'tonal';
    return;
  }
  if (node.children) patchShapeInVNode(node.children, depth + 1);
}

export function refreshPlayerActionsUI() {
  uiVersion++;
  for (const inst of activeContainers) {
    try {
      if (inst?.el && inst.el.isConnected === false) {
        activeContainers.delete(inst);
        continue;
      }
      if (typeof inst?.K === 'function') {
        inst.K({ __tzVer: uiVersion });
      } else if (typeof inst?.Ha === 'function') {
        inst.Ha();
      }
    } catch {}
  }
}

function patchInstance(inst, engBtn, settingsBtn) {
  if (!inst || typeof inst !== 'object' || inst.__tzInstPatched) return;
  inst.__tzInstPatched = true;
  const origEngFn = engBtn && typeof inst[engBtn] === 'function' ? inst[engBtn] : null;
  const origSettingsFn = settingsBtn && typeof inst[settingsBtn] === 'function' ? inst[settingsBtn] : null;

  if (origEngFn) {
    inst[engBtn] = function () {
      const raw = origEngFn.apply(this, arguments);
      if (!configRead('enablePatchingVideoPlayer')) return raw;
      const showSpeed = configRead('enableSpeedControlsButton');
      const hasCcInEng = Array.isArray(raw) && raw.some(isCaptionsAction);
      let hasCcInSettings = false;
      if (origSettingsFn) {
        try {
          const sRaw = origSettingsFn.apply(this, arguments);
          hasCcInSettings = Array.isArray(sRaw) && sRaw.some(isCaptionsAction);
        } catch {}
      }
      const speedInEng = hasCcInEng && !hasCcInSettings;
      this.__tzSpeedInEng = speedInEng;
      const chId = window.__tzCurrentVideoChannel?.id || '';
      const myFeedButton = makeMyFeedActionButton(hasChannel(chId));
      return filterAndPairSpeedActions(Array.isArray(raw) ? raw : [], {
        includeSpeed: showSpeed && speedInEng && !this.state?.isAdActive,
        speed: configRead('videoSpeed'),
        myFeedButton
      });
    };
  }

  if (origSettingsFn) {
    inst[settingsBtn] = function () {
      const raw = origSettingsFn.apply(this, arguments);
      if (!configRead('enablePatchingVideoPlayer') || !configRead('enableSpeedControlsButton')) {
        return raw;
      }
      if (this.state?.isAdActive) return raw;
      const list = Array.isArray(raw) ? raw : [];
      const hasCcInSettings = list.some(isCaptionsAction);
      if (this.__tzSpeedInEng && !hasCcInSettings) return raw;
      return filterAndPairSpeedActions(list, {
        includeSpeed: true,
        speed: configRead('videoSpeed')
      });
    };
  }
}

export function patchActionsConstructor(key, _yttv = window._yttv) {
  const origMethod = _yttv?.[key];
  if (typeof origMethod !== 'function' || origMethod.__tzPatched) return false;
  if (!configRead('enablePatchingVideoPlayer')) return false;

  const origSrc = origMethod.toString();
  const isClass = /^class\s/.test(origSrc);
  const functions = extractAssignedFunctions(origSrc);
  const engBtn = functions
    .find((f) => f.rhs.includes('engagementActions'))
    ?.left.split('.')[1];
  const settingsBtn =
    functions.find((f) => f.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS'))?.left.split('.')[1] ||
    functions.find((f) => f.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS'))?.left.split('.')[1];

  // Patch prototype directly so synchronous _.T(token, cls) and lexical _.L(cls, ...) callers are covered
  const proto = origMethod.prototype;
  if (proto && !proto.__tzProtoPatched) {
    proto.__tzProtoPatched = true;
    if (typeof proto.fa === 'function') {
      const origFa = proto.fa;
      proto.fa = function () {
        activeContainers.add(this);
        patchInstance(this, engBtn, settingsBtn);
        return origFa.apply(this, arguments);
      };
    }
    if (typeof proto.Da === 'function') {
      const origDa = proto.Da;
      proto.Da = function () {
        activeContainers.delete(this);
        return origDa.apply(this, arguments);
      };
    }
    if (typeof proto.template === 'function') {
      const origTemplate = proto.template;
      proto.template = function () {
        activeContainers.add(this);
        patchInstance(this, engBtn, settingsBtn);
        const tree = origTemplate.apply(this, arguments);
        if (configRead('enableSpeedControlsButton')) {
          patchShapeInVNode(tree);
        }
        return tree;
      };
    }
  }

  function YtlrPlayerActionsContainer(...args) {
    if (!(this instanceof YtlrPlayerActionsContainer)) {
      if (isClass) {
        const inst = Reflect.construct(origMethod, args, YtlrPlayerActionsContainer);
        activeContainers.add(inst);
        patchInstance(inst, engBtn, settingsBtn);
        return inst;
      }
      const res = origMethod.apply(this, args);
      if (this && typeof this === 'object') {
        activeContainers.add(this);
        patchInstance(this, engBtn, settingsBtn);
      }
      if (res && typeof res === 'object') {
        activeContainers.add(res);
        patchInstance(res, engBtn, settingsBtn);
      }
      return res;
    }
    const inst = isClass
      ? Reflect.construct(origMethod, args, YtlrPlayerActionsContainer)
      : (origMethod.apply(this, args), this);
    activeContainers.add(inst);
    patchInstance(inst, engBtn, settingsBtn);
    return inst;
  }

  origMethod.__tzPatched = true;
  YtlrPlayerActionsContainer.__tzPatched = true;
  YtlrPlayerActionsContainer.prototype = origMethod.prototype;
  try { Object.assign(YtlrPlayerActionsContainer, origMethod); } catch {}
  try {
    const mappings = _yttv?.F?.mappings;
    if (mappings && typeof mappings.forEach === 'function') {
      mappings.forEach((entry) => {
        if (entry && entry.value === origMethod) {
          entry.value = YtlrPlayerActionsContainer;
        }
      });
    }
  } catch {}
  _yttv[key] = YtlrPlayerActionsContainer;
  return true;
}

export function applyPlayerActionPatches(_yttv = typeof window !== 'undefined' ? window._yttv : null) {
  if (!_yttv) return 0;
  let patched = 0;
  const methods = Object.keys(_yttv).filter((k) => {
    const fn = _yttv[k];
    if (typeof fn !== 'function' || fn.__tzPatched) return false;
    const src = fn.toString();
    return (
      src.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_FEATURED_ACTION') ||
      (src.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS') && src.includes('engagementActions'))
    );
  });
  for (const k of methods) {
    if (patchActionsConstructor(k, _yttv)) patched++;
  }
  return patched;
}

let patchScheduled = false;
export function schedulePlayerActionPatch() {
  if (patchScheduled || typeof window === 'undefined') return;
  patchScheduled = true;
  setTimeout(() => {
    patchScheduled = false;
    if (applyPlayerActionPatches() > 0) {
      refreshPlayerActionsUI();
    }
  }, 50);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  configChangeEmitter.addEventListener('configChange', (ev) => {
    const k = ev?.detail?.key;
    if (k === 'videoSpeed' || k === 'enableSpeedControlsButton' || k === 'enablePatchingVideoPlayer') {
      refreshPlayerActionsUI();
    }
  });

  let bootTicks = 0;
  function startupSweep() {
    bootTicks++;
    applyPlayerActionPatches();
    if (bootTicks < 24) {
      setTimeout(startupSweep, 250);
    }
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') startupSweep();
  else window.addEventListener('DOMContentLoaded', startupSweep, { once: true });

  // Watch for lazy-loaded Closure watch modules at any time during session (zero idle polling)
  try {
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const n of m.addedNodes) {
          if (n.nodeName === 'SCRIPT' || n.nodeName === 'YTLR-PLAYER-ACTIONS-CONTAINER') {
            schedulePlayerActionPatch();
            return;
          }
        }
      }
    });
    if (document.documentElement) {
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
  } catch {}
  document.addEventListener('playing', schedulePlayerActionPatch, true);
  document.addEventListener('canplay', schedulePlayerActionPatch, true);
  window.addEventListener('hashchange', schedulePlayerActionPatch);
  window.addEventListener('tz-refresh-player-actions', () => {
    schedulePlayerActionPatch();
    refreshPlayerActionsUI();
  });
}
