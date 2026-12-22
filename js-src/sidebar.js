import { configRead, configWrite } from './config.js';
import resolveCommand from './resolveCommand.js';
import { buttonItem, overlayPanelItemListRenderer, showModal } from './ytUI.js';

export function getGuideTitle(wrap) {
  const g = wrap?.guideEntryRenderer;
  return (
    g?.formattedTitle?.simpleText ||
    g?.formattedTitle?.runs?.map((x) => x.text).join('') ||
    g?.accessibility?.accessibilityData?.label ||
    ''
  );
}

export function getGuideId(wrap) {
  const g = wrap?.guideEntryRenderer;
  const ep = g?.navigationEndpoint;
  const raw = ep?.browseEndpoint?.browseId || (ep?.searchEndpoint ? 'search' : '');
  if (raw) return raw;
  const icon = g?.icon?.iconType || '';
  if (icon === 'WHAT_TO_WATCH' || icon === 'HOME' || getGuideTitle(wrap).trim().toLowerCase() === 'home') {
    return 'FEwhat_to_watch';
  }
  const t = getGuideTitle(wrap).trim().toLowerCase();
  return t ? 'tz_title_' + t.replace(/\s+/g, '_') : '';
}

export function isHomeEntry(wrap) {
  const id = getGuideId(wrap);
  const icon = wrap?.guideEntryRenderer?.icon?.iconType || '';
  const t = getGuideTitle(wrap).trim().toLowerCase();
  return id === 'FEwhat_to_watch' || id === 'FEhome' || icon === 'WHAT_TO_WATCH' || icon === 'HOME' || t === 'home';
}

function getActionRouter() {
  if (typeof window === 'undefined' || !window._yttv) return null;
  let router = null;
  let execFn = null;
  try {
    for (const key in window._yttv) {
      const entry = window._yttv[key];
      if (!entry || typeof entry.getInstance !== 'function') continue;
      const inst = entry.getInstance();
      if (!inst) continue;
      if (entry.toString().includes('ytlrActionRouter')) {
        router = inst;
      } else {
        const proto = Object.getPrototypeOf(inst);
        if (proto) {
          for (const m of Object.getOwnPropertyNames(proto)) {
            if (typeof inst[m] === 'function' && inst[m].toString().includes('ytlrActionRouter')) {
              execFn = inst[m];
              router = inst;
              break;
            }
          }
        }
      }
      if (router) break;
    }
    if (router && !execFn) {
      const proto = Object.getPrototypeOf(router);
      if (proto) {
        for (const m of Object.getOwnPropertyNames(proto)) {
          if (typeof router[m] === 'function' && router[m].toString().includes('ytlrActionRouter')) {
            execFn = router[m];
            break;
          }
        }
      }
    }
    if (router && execFn) {
      let commandFn = null;
      for (const p in window._yttv) {
        if (typeof window._yttv[p] === 'function' && window._yttv[p].toString().includes('this.actionName')) {
          commandFn = window._yttv[p];
          break;
        }
      }
      if (commandFn) {
        return { executeFunction: execFn.bind(router), commandFunction: commandFn };
      }
    }
  } catch {}
  return null;
}

export function reloadGuide() {
  try {
    const ar = getActionRouter();
    if (ar?.executeFunction && ar?.commandFunction) {
      ar.executeFunction(new ar.commandFunction('reloadGuideAction'));
      return true;
    }
    resolveCommand({ signalAction: { signal: 'RELOAD_GUIDE' } });
  } catch {}
  return false;
}

export function toggleSidebarItem(browseId) {
  if (!browseId) return;
  const disabled = [...(configRead('disabledSidebarContents') || [])];
  const idx = disabled.indexOf(browseId);
  if (idx >= 0) disabled.splice(idx, 1);
  else disabled.push(browseId);
  configWrite('disabledSidebarContents', disabled);
  if (browseId === 'FEtt_myfeed') {
    configWrite('showMyFeedInSidebar', idx >= 0);
  }
  reloadGuide();
}

export function moveSidebarItem(browseId, dir) {
  if (!browseId) return;
  const order = [...(configRead('sidebarContentsOrder') || [])];
  const idx = order.indexOf(browseId);
  if (idx < 0) return;
  const target = dir === 'up' ? idx - 1 : idx + 1;
  if (target < 0 || target >= order.length) return;
  const [item] = order.splice(idx, 1);
  order.splice(target, 0, item);
  configWrite('sidebarContentsOrder', order);
  reloadGuide();
}

export function resetSidebarDefaults() {
  configWrite('disabledSidebarContents', []);
  configWrite('sidebarContentsOrder', []);
  configWrite('sidebarHistoryMigrated', false);
  configWrite('showMyFeedInSidebar', true);
  reloadGuide();
}

export function openSidebarItemMenu(browseId, title, fromList) {
  const disabled = configRead('disabledSidebarContents') || [];
  const isHidden = disabled.includes(browseId);
  const items = [
    buttonItem(
      { title: isHidden ? `Show "${title}"` : `Hide "${title}"` },
      { icon: isHidden ? 'EYE' : 'EYE_OFF' },
      [{ customAction: { action: 'TOGGLE_SIDEBAR_ITEM', parameters: { browseId, fromList: !!fromList } } }]
    ),
    buttonItem(
      { title: `Move "${title}" Up` },
      { icon: 'ARROW_UP' },
      [
        { customAction: { action: 'MOVE_SIDEBAR_ITEM', parameters: { browseId, title, dir: 'up' } } },
        { signalAction: { signal: 'POPUP_BACK' } }
      ]
    ),
    buttonItem(
      { title: `Move "${title}" Down` },
      { icon: 'ARROW_DOWN' },
      [
        { customAction: { action: 'MOVE_SIDEBAR_ITEM', parameters: { browseId, title, dir: 'down' } } },
        { signalAction: { signal: 'POPUP_BACK' } }
      ]
    )
  ];
  showModal(
    { title: title || 'Sidebar Item', subtitle: 'Customize sidebar visibility & order' },
    overlayPanelItemListRenderer(items, 0),
    'tz-sidebar-item-menu'
  );
}

export default function showGuideSettings(update = false) {
  const list = window.__tzGuideList || [];
  const disabled = configRead('disabledSidebarContents') || [];
  const items = list.map((it) => {
    const hidden = disabled.includes(it.browseId);
    return buttonItem(
      { title: it.title, subtitle: hidden ? 'Hidden' : 'Visible' },
      { icon: it.icon || 'VIEW_LIST', secondaryIcon: hidden ? 'CHECK_BOX_OUTLINE_BLANK' : 'CHECK_BOX' },
      [{ customAction: { action: 'OPEN_SIDEBAR_ITEM_MENU', parameters: it } }]
    );
  });
  items.push(
    buttonItem(
      { title: 'Reset Sidebar Defaults' },
      { icon: 'REFRESH' },
      [
        { customAction: { action: 'RESET_SIDEBAR_DEFAULTS' } },
        { signalAction: { signal: 'POPUP_BACK' } }
      ]
    )
  );
  showModal(
    { title: 'Customize Sidebar', subtitle: 'Select an item to show/hide or reorder' },
    overlayPanelItemListRenderer(items, 0),
    'tz-sidebar-settings',
    update
  );
}
