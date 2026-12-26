import { configWrite, configRead } from './config.js';
import modernUI, { optionShow } from './settings.js';
import { applyPlaybackSpeed, speedSettings } from './speedControl.js';
import { refreshPlayerActionsUI } from './customUI.js';
import { buttonItem, showToast } from './ytUI.js';
import showGuideSettings, {
  openSidebarItemMenu,
  toggleSidebarItem,
  moveSidebarItem,
  resetSidebarDefaults,
  reloadGuide
} from './sidebar.js';
import {
  addChannel,
  removeChannel,
  hasChannel,
  recordWatchProgress,
  clearAppCache,
  saveExportToDownloads,
  exportNewPipeJson,
  exportBackupJson
} from './feedStore.js';
import { getNextEligibleFeedVideo, invalidateMyFeedSession } from './feedExtractor.js';
import { handleMyFeedModalAction, openMyFeedBrowse } from './myFeedModal.js';

function findMethodOnObj(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (typeof obj.resolveCommand === 'function') return 'resolveCommand';
  try {
    const proto = Object.getPrototypeOf(obj);
    const names = new Set([
      ...Object.getOwnPropertyNames(obj),
      ...(proto && proto !== Object.prototype ? Object.getOwnPropertyNames(proto) : [])
    ]);
    for (const m of names) {
      if (m === 'constructor' || typeof obj[m] !== 'function') continue;
      const src = obj[m].toString();
      if (src.includes('commandExecutorCommand') || src.includes('setClientSettingEndpoint')) {
        return m;
      }
    }
  } catch {}
  return null;
}

function getResolveTargets() {
  const out = [];
  const seen = new Set();
  const pushResolve = (obj) => {
    if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
    if (typeof obj.resolveCommand === 'function') {
      seen.add(obj);
      out.push({ obj, method: 'resolveCommand' });
    }
  };
  for (const key in window._yttv || {}) {
    const entry = window._yttv[key];
    if (!entry) continue;
    pushResolve(entry.instance);
    if (typeof entry.getInstance === 'function') {
      try { pushResolve(entry.getInstance()); } catch {}
    }
    pushResolve(entry);
  }
  if (out.length > 0) return out;

  // Fallback only if YouTube TV minifies .resolveCommand in a future release
  const pushFallback = (obj) => {
    if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
    const method = findMethodOnObj(obj);
    if (method) {
      seen.add(obj);
      out.push({ obj, method });
    }
  };
  for (const key in window._yttv || {}) {
    const entry = window._yttv[key];
    if (!entry) continue;
    pushFallback(entry.instance);
    if (typeof entry.getInstance === 'function') {
      try { pushFallback(entry.getInstance()); } catch {}
    }
  }
  return out;
}

export default function resolveCommand(cmd, _) {
  for (const { obj, method } of getResolveTargets()) {
    try {
      const res = obj[method](cmd, _);
      if (res !== false) return true;
    } catch {}
  }
  return false;
}

export function patchResolveCommand() {
  let count = 0;
  for (const { obj, method } of getResolveTargets()) {
    count++;
    if (obj.__tzPatched) continue;
    obj.__tzPatched = true;
    const ogResolve = obj[method];
    obj[method] = function (cmd, _) {
      if (cmd?.browseEndpoint?.browseId) {
        const bid = String(cmd.browseEndpoint.browseId);
        if (bid !== 'FEtt_myfeed' && !bid.startsWith('UC')) {
          window.__tzMyFeedQueue = null;
          window.__tzBlockedAutoplayIds?.clear?.();
        }
      }
      if (cmd?.setClientSettingEndpoint) {
        for (const s of cmd.setClientSettingEndpoint.settingDatas) {
          if (!s.clientSettingEnum.item.includes('_')) {
            const valName = Object.keys(s).find((k) => k.includes('Value'));
            const val = valName === 'intValue' ? Number(s[valName]) : s[valName];
            if (valName === 'arrayValue') {
              const arr = [...configRead(s.clientSettingEnum.item)];
              const idx = arr.indexOf(val);
              if (idx >= 0) arr.splice(idx, 1);
              else arr.push(val);
              configWrite(s.clientSettingEnum.item, arr);
            } else {
              configWrite(s.clientSettingEnum.item, val);
            }
            if (
              s.clientSettingEnum.item === 'showMyFeedInSidebar' ||
              s.clientSettingEnum.item === 'disabledSidebarContents' ||
              s.clientSettingEnum.item === 'sidebarContentsOrder'
            ) {
              reloadGuide();
            }
          }
        }
      } else if (cmd?.customAction) {
        customAction(cmd.customAction.action, cmd.customAction.parameters);
        return true;
      } else if (cmd?.signalAction?.customAction) {
        customAction(cmd.signalAction.customAction.action, cmd.signalAction.customAction.parameters);
        return true;
      } else if (cmd?.showEngagementPanelEndpoint?.customAction) {
        customAction(
          cmd.showEngagementPanelEndpoint.customAction.action,
          cmd.showEngagementPanelEndpoint.customAction.parameters
        );
        return true;
      } else if (cmd?.openPopupAction?.uniqueId === 'playback-settings') {
        const list =
          cmd.openPopupAction.popup?.overlaySectionRenderer?.overlay?.overlayTwoPanelRenderer
            ?.actionPanel?.overlayPanelRenderer?.content?.overlayPanelItemListRenderer?.items;
        if (Array.isArray(list)) {
          for (const item of list) {
            const ic = item?.compactLinkRenderer?.icon?.iconType;
            if (ic === 'SLOW_MOTION_VIDEO' || ic === 'SPEEDOMETER') {
              if (item.compactLinkRenderer.subtitle) {
                item.compactLinkRenderer.subtitle.simpleText = `${configRead('videoSpeed')}x`;
              }
              item.compactLinkRenderer.serviceEndpoint = {
                clickTrackingParams: 'null',
                signalAction: { customAction: { action: 'TZ_SPEED_SETTINGS_SHOW', parameters: [] } }
              };
            }
          }
          const chId = window.__tzCurrentVideoChannel?.id || '';
          const subLabel = hasChannel(chId) ? 'Remove Channel from My Feed' : '+ Add Channel to My Feed';
          list.splice(
            2,
            0,
            buttonItem({ title: subLabel }, { icon: 'SUBSCRIPTIONS' }, [
              { customAction: { action: 'TOGGLE_CURRENT_CHANNEL_MYFEED' } },
              { signalAction: { signal: 'POPUP_BACK' } }
            ])
          );
        }
      } else if (cmd?.signalAction?.signal === 'PLAYER_PLAY_NEXT' && window.__tzMyFeedQueue?.active) {
        const q = window.__tzMyFeedQueue;
        const next = getNextEligibleFeedVideo(q.currentId);
        if (next) {
          q.currentId = next.id;
          showToast('My Feed Autoplay', `Up next: ${next.title}`);
          ogResolve.call(
            this,
            { watchEndpoint: { videoId: next.id }, tzMyFeed: { videoId: next.id, tab: q.tab, fromAutoplay: true } },
            _
          );
          return true;
        }
      } else if (cmd?.watchEndpoint?.videoId) {
        const vid = cmd.watchEndpoint.videoId;
        if (cmd.tzMyFeed) {
          const tabKey = cmd.tzMyFeed.tab || window.__tzMyFeedQueue?.tab || 'all';
          const tabItems =
            (tabKey && window.__tzMyFeedTabItems?.[tabKey]) ||
            window.__tzMyFeedQueue?.items ||
            [];
          window.__tzMyFeedQueue = {
            active: true,
            tab: tabKey,
            currentId: vid,
            items: Array.isArray(tabItems) ? tabItems : []
          };
        } else if (window.__tzMyFeedQueue?.active) {
          const q = window.__tzMyFeedQueue;
          if (window.__tzBlockedAutoplayIds?.has?.(vid)) {
            const next = getNextEligibleFeedVideo(q.currentId);
            if (next) {
              q.currentId = next.id;
              showToast('My Feed Autoplay', `Up next: ${next.title}`);
              ogResolve.call(
                this,
                { watchEndpoint: { videoId: next.id }, tzMyFeed: { videoId: next.id, tab: q.tab, fromAutoplay: true } },
                _
              );
            } else {
              window.__tzMyFeedQueue = null;
              showToast('My Feed Autoplay', 'No more unwatched videos in queue');
            }
            return true;
          }
          // If user starts an unrelated video NOT in current My Feed queue, restore normal YouTube autoplay
          if (q.currentId !== vid && !q.items?.some((it) => it.id === vid)) {
            window.__tzMyFeedQueue = null;
          }
        }
      }

      if (cmd?.commandExecutorCommand?.commands) {
        for (const c of cmd.commandExecutorCommand.commands) {
          if (c.customAction) customAction(c.customAction.action, c.customAction.parameters);
          else if (c.signalAction?.customAction) {
            customAction(c.signalAction.customAction.action, c.signalAction.customAction.parameters);
          } else if (c.showEngagementPanelEndpoint?.customAction) {
            customAction(
              c.showEngagementPanelEndpoint.customAction.action,
              c.showEngagementPanelEndpoint.customAction.parameters
            );
          } else {
            obj[method].call(this, c, _);
          }
        }
        return true;
      }

      if (cmd?.requestAccountSelectorCommand?.identityActionContext?.eventTrigger === 'ACCOUNT_EVENT_TRIGGER_ON_EXIT') {
        ogResolve.call(this, { signalAction: { signal: 'EXIT_APP' } });
        return false;
      }

      return ogResolve.call(this, cmd, _);
    };
  }
  return count;
}

function toggleChannelSub(ch) {
  let target = ch;
  if (!target?.id) {
    try {
      const vd = document.querySelector('.html5-video-player')?.getVideoData?.();
      if (vd?.ucid) {
        target = { id: vd.ucid, name: vd.author || vd.ucid };
      }
    } catch {}
  }
  if (!target?.id) {
    showToast('My Feed', 'Channel ID unavailable for this video yet');
    return;
  }
  if (hasChannel(target.id)) {
    removeChannel(target.id);
    invalidateMyFeedSession();
    showToast('My Feed', `Removed ${target.name || target.id} from My Feed`);
  } else {
    addChannel(target.id, target.name || target.id);
    invalidateMyFeedSession();
    showToast('My Feed', `Added ${target.name || target.id} to My Feed`);
  }
}

function customAction(action, parameters) {
  if (handleMyFeedModalAction(action, parameters)) return;
  switch (action) {
    case 'NOOP':
      break;
    case 'SETTINGS_UPDATE':
      modernUI(true, parameters);
      break;
    case 'OPTIONS_SHOW':
      optionShow(parameters, parameters.update);
      break;
    case 'SKIP': {
      const kE = document.createEvent('Event');
      kE.initEvent('keydown', true, true);
      kE.keyCode = 27;
      kE.which = 27;
      document.dispatchEvent(kE);
      const v = document.querySelector('video');
      if (v) v.currentTime = parameters.time;
      break;
    }
    case 'TZ_SETTINGS_SHOW':
      modernUI();
      break;
    case 'TZ_SPEED_SETTINGS_SHOW':
      speedSettings();
      break;
    case 'SET_PLAYER_SPEED': {
      applyPlaybackSpeed(Number(parameters));
      refreshPlayerActionsUI();
      break;
    }
    case 'SHOW_GUIDE_SETTINGS':
      showGuideSettings(false);
      break;
    case 'RELOAD_GUIDE_OPTIONS':
      showGuideSettings(true);
      break;
    case 'OPEN_SIDEBAR_ITEM_MENU':
      openSidebarItemMenu(parameters.browseId, parameters.title, true);
      break;
    case 'TOGGLE_SIDEBAR_ITEM':
      toggleSidebarItem(parameters.browseId);
      resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
      if (parameters.fromList) showGuideSettings(true);
      break;
    case 'MOVE_SIDEBAR_ITEM':
      moveSidebarItem(parameters.browseId, parameters.dir);
      showToast('Sidebar', `Moved "${parameters.title}" ${parameters.dir}`);
      break;
    case 'RESET_SIDEBAR_DEFAULTS':
      resetSidebarDefaults();
      break;
    case 'OPEN_MY_FEED':
      openMyFeedBrowse(false);
      break;
    case 'REFRESH_MY_FEED':
      invalidateMyFeedSession();
      showToast('My Feed', 'Feed cache invalidated — refreshing');
      openMyFeedBrowse(true);
      break;
    case 'TOGGLE_CURRENT_CHANNEL_MYFEED':
      toggleChannelSub(window.__tzCurrentVideoChannel);
      refreshPlayerActionsUI();
      break;
    case 'TOGGLE_BROWSE_CHANNEL_MYFEED':
      toggleChannelSub(window.__tzCurrentBrowseChannel);
      break;
    case 'EXPORT_NEWPIPE_JSON':
      showToast('Export', saveExportToDownloads('newpipe_subscriptions.json', exportNewPipeJson()));
      break;
    case 'EXPORT_BACKUP_JSON':
      showToast('Backup Export', saveExportToDownloads('tztube_lite_backup.json', exportBackupJson()));
      break;
    case 'CLEAR_TZ_CACHE':
      clearAppCache();
      showToast('Storage & Performance', 'Feed & HTTP cache cleared (subscriptions and login preserved)');
      break;
  }
}

// Profile-specific watch progress tracking + My Feed scoped autoplay
let lastSavedProgressAt = 0;
let autoplayHooked = false;

function hookPlaybackTracking() {
  if (autoplayHooked || typeof document === 'undefined') return;
  const v = document.querySelector('video');
  if (!v) return setTimeout(hookPlaybackTracking, 500);
  autoplayHooked = true;

  const getActiveVid = () => {
    try {
      const player = document.querySelector('.html5-video-player');
      const vid = player?.getVideoData?.()?.video_id;
      if (vid) return vid;
      const m = location.hash.match(/[?&]v=([A-Za-z0-9_-]+)/);
      return m ? m[1] : '';
    } catch {
      return '';
    }
  };

  const persistProgress = (forceCompleted = false) => {
    const vid = getActiveVid();
    if (!vid) return;
    const dur = Math.floor(v.duration || 0);
    const cur = Math.floor(v.currentTime || 0);
    if (dur <= 0) return;
    const done = forceCompleted || cur / dur >= 0.9;
    recordWatchProgress(vid, cur, dur, done);
  };

  v.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (now - lastSavedProgressAt > 8000) {
      lastSavedProgressAt = now;
      persistProgress(false);
    }
  });
  v.addEventListener('pause', () => persistProgress(false));
  v.addEventListener('ended', () => {
    const vid = getActiveVid();
    persistProgress(true);
    const q = window.__tzMyFeedQueue;
    if (!q?.active) return;
    const next = getNextEligibleFeedVideo(vid || q.currentId);
    if (next) {
      setTimeout(() => {
        const nowVid = getActiveVid();
        if (nowVid === next.id) {
          q.currentId = next.id;
          return;
        }
        q.currentId = next.id;
        showToast('My Feed Autoplay', `Up next: ${next.title}`);
        resolveCommand({ watchEndpoint: { videoId: next.id }, tzMyFeed: { videoId: next.id, tab: q.tab, fromAutoplay: true } });
      }, 250);
    } else {
      window.__tzMyFeedQueue = null;
      showToast('My Feed Autoplay', 'No more unwatched videos in queue');
    }
  });
}

if (typeof window !== 'undefined') {
  hookPlaybackTracking();
}
