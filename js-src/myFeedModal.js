import { configRead, configWrite } from './config.js';
import resolveCommand from './resolveCommand.js';
import { showModal, buttonItem, overlayPanelItemListRenderer, showToast } from './ytUI.js';
import {
  getStoreState,
  addChannel,
  removeChannel,
  hasChannel,
  createGroup,
  renameGroup,
  deleteGroup,
  setChannelGroups,
  readImportFromAppStorage,
  previewImport,
  applyImport,
  createManualBackup,
  listBackups,
  restoreBackup,
  startWifiTransfer,
  stopWifiTransfer,
  getWifiTransferStatus,
  confirmPendingWifiImport,
  discardPendingWifiImport,
  nativeShowQr,
  nativeDismissQr,
  nativePromptText,
  nativePickImportFile,
  confirmPickedImport
} from './feedStore.js';
import { searchChannels, invalidateMyFeedSession } from './feedExtractor.js';

let lastSearchQuery = '';
let lastSearchResults = [];
let channelFilterQuery = '';
let channelListPage = 0;
let groupAssignFilterQuery = '';
let groupAssignPage = 0;
let pendingFileRaw = '';
let pendingPickedMode = false;
let syncPollTimer = null;
let lastSyncPreviewSig = '';
let lastAppliedSeenAt = 0;

function stopSyncWatcher() {
  if (syncPollTimer) {
    clearInterval(syncPollTimer);
    syncPollTimer = null;
  }
}

export function shutdownWifiSyncSession() {
  stopSyncWatcher();
  lastSyncPreviewSig = '';
  nativeDismissQr();
  stopWifiTransfer();
}

export function openMyFeedBrowse(forceRefresh = false) {
  resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
  resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
  resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
  resolveCommand({
    browseEndpoint: {
      browseId: 'FEtt_myfeed',
      params: forceRefresh ? `act=refresh&t=${Date.now()}` : `t=${Date.now()}`
    }
  });
}

export function showMyFeedSettingsMenu(update = false, selectedIndex = 0) {
  stopSyncWatcher();
  const state = getStoreState();
  const backups = listBackups();
  const hideWatched = Boolean(configRead('hideWatchedInMyFeed'));
  const showSidebar = Boolean(configRead('showMyFeedInSidebar'));

  const items = [
    buttonItem(
      { title: 'Open My Feed', subtitle: 'Browse chronological feed on YouTube TV' },
      { icon: 'SUBSCRIPTIONS', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_OPEN_BROWSE', parameters: { refresh: false } } }]
    ),
    buttonItem(
      { title: 'Add Channel (@handle / Name / URL)', subtitle: 'Search & add directly from TV (e.g. @mkbhd)' },
      { icon: 'SEARCH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_ADD_CHANNEL_PROMPT', parameters: { fromFeed: false } } }]
    ),
    buttonItem(
      { title: `Manage Channels (${state.channels.length})`, subtitle: 'Assign channels to groups or remove channels' },
      { icon: 'VIEW_LIST', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_SHOW_CHANNELS', parameters: { resetFilter: true } } }]
    ),
    buttonItem(
      { title: `Manage Groups (${state.groups.length})`, subtitle: 'Create, rename or delete channel groups' },
      { icon: 'VIEW_LIST', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_SHOW_GROUPS' } }]
    ),
    buttonItem(
      { title: 'Import & Sync (NewPipe / Wi-Fi QR)', subtitle: 'Transfer subscriptions from phone or Downloads' },
      { icon: 'REFRESH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_SHOW_SYNC' } }]
    ),
    buttonItem(
      { title: `Backup & Restore (${backups.length})`, subtitle: 'Create manual backups or restore snapshots' },
      { icon: 'SEARCH_HISTORY', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_SHOW_BACKUPS' } }]
    ),
    buttonItem(
      { title: 'Export Subscriptions (NewPipe JSON)', subtitle: 'Save NewPipe-compatible file to Downloads' },
      { icon: 'VIEW_LIST' },
      [{ customAction: { action: 'EXPORT_NEWPIPE_JSON' } }]
    ),
    buttonItem(
      { title: 'Export Full Backup (Channels + Groups)', subtitle: 'Save full TZ-Tube Lite JSON to Downloads' },
      { icon: 'VIEW_LIST' },
      [{ customAction: { action: 'EXPORT_BACKUP_JSON' } }]
    ),
    buttonItem(
      { title: 'Hide Watched Videos in My Feed', subtitle: hideWatched ? 'Completed videos hidden' : 'Showing all videos' },
      { icon: 'EYE_OFF', secondaryIcon: hideWatched ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
      [
        { setClientSettingEndpoint: { settingDatas: [{ clientSettingEnum: { item: 'hideWatchedInMyFeed' }, boolValue: !hideWatched }] } },
        { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL', parameters: { update: true, selectedIndex: 8 } } }
      ]
    ),
    buttonItem(
      { title: 'Show My Feed in Sidebar', subtitle: showSidebar ? 'Visible in YouTube sidebar' : 'Hidden from sidebar' },
      { icon: 'VIEW_LIST', secondaryIcon: showSidebar ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
      [
        { setClientSettingEndpoint: { settingDatas: [{ clientSettingEnum: { item: 'showMyFeedInSidebar' }, boolValue: !showSidebar }] } },
        { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL', parameters: { update: true, selectedIndex: 9 } } }
      ]
    ),
    buttonItem(
      { title: 'Refresh Feed Now', subtitle: 'Fetch latest uploads for all My Feed channels' },
      { icon: 'REFRESH' },
      [{ customAction: { action: 'REFRESH_MY_FEED' } }]
    ),
    buttonItem(
      { title: 'Clear Feed Cache', subtitle: 'Keeps subscriptions, groups, backups & Google login' },
      { icon: 'DELETE' },
      [{ customAction: { action: 'CLEAR_TZ_CACHE' } }]
    )
  ];

  showModal(
    {
      title: 'My Feed Settings',
      subtitle: `${state.channels.length} channels • ${state.groups.length} groups shared across profiles`
    },
    overlayPanelItemListRenderer(items, selectedIndex),
    'tz-myfeed-menu',
    update
  );
}

export async function promptAndSearchChannel(fromFeed = false) {
  const query = await nativePromptText(
    'Add Channel to My Feed',
    'Enter @handle (e.g. @mkbhd), name, or UC... ID',
    lastSearchQuery
  );
  if (!query || !query.trim()) return;
  lastSearchQuery = query.trim();
  showToast('My Feed', `Searching for "${lastSearchQuery}"...`);
  try {
    lastSearchResults = await searchChannels(lastSearchQuery);
  } catch {
    lastSearchResults = [];
  }
  showChannelSearchResults(false, 0, fromFeed);
}

export function showChannelSearchResults(update = false, selectedIndex = 0, fromFeed = false) {
  const items = [];
  if (lastSearchResults.length === 0) {
    items.push(buttonItem(
      { title: 'No matching channels found', subtitle: 'Try exact @handle (e.g. @mkbhd) or UC... channel ID' },
      { icon: 'INFO' },
      [{ customAction: { action: 'MF_ADD_CHANNEL_PROMPT', parameters: { fromFeed } } }]
    ));
  } else {
    lastSearchResults.forEach((ch, idx) => {
      const added = hasChannel(ch.id);
      items.push(buttonItem(
        {
          title: `${added ? '✓ ' : '+ '}${ch.name || ch.id}`,
          subtitle: added ? `Already in My Feed (${ch.id})` : `${ch.sub || 'Channel'} • ${ch.id}`
        },
        { icon: 'SUBSCRIPTIONS', secondaryIcon: added ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
        [{
          customAction: {
            action: 'MF_TOGGLE_SEARCH_CHANNEL',
            parameters: { id: ch.id, name: ch.name || ch.id, selectedIndex: idx, fromFeed }
          }
        }]
      ));
    });
  }

  items.push(buttonItem(
    { title: 'Search Again', subtitle: `Last query: ${lastSearchQuery}` },
    { icon: 'SEARCH' },
    [{ customAction: { action: 'MF_ADD_CHANNEL_PROMPT', parameters: { fromFeed } } }]
  ));

  if (fromFeed) {
    items.push(buttonItem(
      { title: 'Done — Open My Feed', subtitle: 'Reload My Feed with your selected channels' },
      { icon: 'SUBSCRIPTIONS' },
      [{ customAction: { action: 'MF_OPEN_BROWSE', parameters: { refresh: true } } }]
    ));
  }

  showModal(
    { title: 'Add Channel Results', subtitle: `Results for "${lastSearchQuery}"` },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-search',
    update
  );
}

export function toggleSearchChannelResult(id, name, selectedIndex = 0, fromFeed = false) {
  if (!id) return;
  if (hasChannel(id)) {
    removeChannel(id);
    showToast('My Feed', `Removed ${name || id}`);
  } else {
    addChannel(id, name || id);
    showToast('My Feed', `Added ${name || id} to My Feed`);
  }
  invalidateMyFeedSession();
  showChannelSearchResults(true, selectedIndex, fromFeed);
}

export function showManageChannelsMenu(update = false, selectedIndex = 0, resetFilter = false, page = null) {
  if (resetFilter) {
    channelFilterQuery = '';
    channelListPage = 0;
  }
  if (typeof page === 'number' && !Number.isNaN(page)) {
    channelListPage = Math.max(0, page);
  }
  const state = getStoreState();
  const groupNameMap = new Map(state.groups.map((g) => [g.id, g.name]));
  const q = channelFilterQuery.trim().toLowerCase();
  const filtered = q
    ? state.channels.filter((c) => `${c.name || ''} ${c.id}`.toLowerCase().includes(q))
    : state.channels;

  // Compute page slices keeping <= 6 total rows visible so tablet touchscreens never clip items
  const page0Count = (filtered.length <= 4 && !q) ? 4 : 3;
  const laterCount = 4;
  const totalPages = filtered.length <= page0Count
    ? 1
    : 1 + Math.ceil((filtered.length - page0Count) / laterCount);
  if (channelListPage >= totalPages) channelListPage = Math.max(0, totalPages - 1);

  const startIdx = channelListPage === 0 ? 0 : page0Count + (channelListPage - 1) * laterCount;
  const sliceCount = channelListPage === 0 ? page0Count : laterCount;
  const endIdx = Math.min(filtered.length, startIdx + sliceCount);
  const pageItems = filtered.slice(startIdx, endIdx);

  const items = [];
  if (channelListPage === 0) {
    items.push(buttonItem(
      { title: '+ Add Channel Manually', subtitle: 'Search @handle (e.g. @mkbhd), name or URL' },
      { icon: 'SEARCH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_ADD_CHANNEL_PROMPT', parameters: { fromFeed: false } } }]
    ));
    if (state.channels.length > 4 || q) {
      items.push(buttonItem(
        {
          title: q ? `Filter: "${channelFilterQuery}" (Clear/Change)` : 'Filter Channels by Name',
          subtitle: `Showing ${filtered.length} of ${state.channels.length} channels`
        },
        { icon: 'SEARCH' },
        [{ customAction: { action: 'MF_FILTER_CHANNELS_PROMPT' } }]
      ));
    }
    if (channelListPage + 1 < totalPages) {
      const nextStart = startIdx + pageItems.length + 1;
      const nextEnd = Math.min(filtered.length, startIdx + pageItems.length + laterCount);
      items.push(buttonItem(
        {
          title: `Next Page -> (${nextStart}-${nextEnd} of ${filtered.length})`,
          subtitle: `Page 1 of ${totalPages} • Tap for more channels`
        },
        { icon: 'CHEVRON_RIGHT' },
        [{ customAction: { action: 'MF_SHOW_CHANNELS', parameters: { update: true, page: 1, selectedIndex: 0 } } }]
      ));
    }
  } else {
    const prevStart = channelListPage === 1 ? 1 : (page0Count + (channelListPage - 2) * laterCount + 1);
    const prevEnd = startIdx;
    items.push(buttonItem(
      {
        title: `<- Prev Page (${prevStart}-${prevEnd})`,
        subtitle: `Page ${channelListPage + 1} of ${totalPages} • Showing ${startIdx + 1}-${endIdx} of ${filtered.length}`
      },
      { icon: 'CHEVRON_LEFT' },
      [{ customAction: { action: 'MF_SHOW_CHANNELS', parameters: { update: true, page: channelListPage - 1, selectedIndex: 0 } } }]
    ));
    if (channelListPage + 1 < totalPages) {
      const nextStart = endIdx + 1;
      const nextEnd = Math.min(filtered.length, endIdx + laterCount);
      items.push(buttonItem(
        {
          title: `Next Page -> (${nextStart}-${nextEnd} of ${filtered.length})`,
          subtitle: `Page ${channelListPage + 2} of ${totalPages}`
        },
        { icon: 'CHEVRON_RIGHT' },
        [{ customAction: { action: 'MF_SHOW_CHANNELS', parameters: { update: true, page: channelListPage + 1, selectedIndex: 1 } } }]
      ));
    }
  }

  for (const ch of pageItems) {
    const gNames = ((state.channelGroups?.[ch.id]) || []).map((gid) => groupNameMap.get(gid)).filter(Boolean);
    items.push(buttonItem(
      {
        title: ch.name || ch.id,
        subtitle: gNames.length ? `Groups: ${gNames.join(', ')}` : `No group • ${ch.id}`
      },
      { icon: 'SUBSCRIPTIONS', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_CHANNEL_DETAIL', parameters: { channelId: ch.id, update: false } } }]
    ));
  }

  showModal(
    {
      title: 'Manage Channels',
      subtitle: totalPages > 1
        ? `Page ${channelListPage + 1}/${totalPages} • ${filtered.length} channels`
        : `${state.channels.length} curated channels shared across profiles`
    },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-channels',
    update
  );
}

export async function promptFilterChannels() {
  const q = await nativePromptText('Filter Channels', 'Leave blank to show all channels', channelFilterQuery);
  if (q === null) return;
  channelFilterQuery = q.trim();
  channelListPage = 0;
  showManageChannelsMenu(true, 0, false, 0);
}

export function showChannelDetailMenu(channelId, update = false, selectedIndex = 0) {
  const state = getStoreState();
  const ch = state.channels.find((c) => c.id === channelId);
  if (!ch) {
    resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
    showManageChannelsMenu(true, 0, false);
    return;
  }
  const assigned = new Set(state.channelGroups?.[ch.id] || []);
  const items = [];

  state.groups.forEach((g, idx) => {
    const checked = assigned.has(g.id);
    items.push(buttonItem(
      { title: `Group: ${g.name}`, subtitle: checked ? 'Assigned' : 'Not assigned' },
      { icon: 'FOLDER', secondaryIcon: checked ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
      [{
        customAction: {
          action: 'MF_TOGGLE_CHANNEL_GROUP',
          parameters: { channelId: ch.id, groupId: g.id, selectedIndex: idx }
        }
      }]
    ));
  });

  if (state.groups.length === 0) {
    items.push(buttonItem(
      { title: 'No custom groups yet', subtitle: 'Create groups under My Feed Settings -> Manage Groups' },
      { icon: 'INFO' },
      [{ customAction: { action: 'MF_SHOW_GROUPS' } }]
    ));
  }

  items.push(buttonItem(
    { title: 'Remove Channel from My Feed', subtitle: 'Does not change Google YouTube subscriptions' },
    { icon: 'DELETE' },
    [{ customAction: { action: 'MF_REMOVE_CHANNEL', parameters: { channelId: ch.id, name: ch.name || ch.id } } }]
  ));

  showModal(
    { title: ch.name || ch.id, subtitle: `Channel ID: ${ch.id}` },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-channel-detail',
    update
  );
}

export function showManageGroupsMenu(update = false, selectedIndex = 0) {
  const state = getStoreState();
  const items = [
    buttonItem(
      { title: '+ Create New Group', subtitle: 'e.g. Technology, Podcasts, Tutorials' },
      { icon: 'FOLDER', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_CREATE_GROUP_PROMPT' } }]
    )
  ];

  for (const g of state.groups) {
    const cnt = state.channels.filter((c) => (state.channelGroups?.[c.id] || []).includes(g.id)).length;
    items.push(buttonItem(
      { title: g.name, subtitle: `${cnt} channel${cnt === 1 ? '' : 's'}` },
      { icon: 'FOLDER', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_GROUP_DETAIL', parameters: { groupId: g.id } } }]
    ));
  }

  showModal(
    { title: 'Manage Groups', subtitle: `${state.groups.length} custom groups` },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-groups',
    update
  );
}

export async function promptCreateGroup() {
  const name = await nativePromptText('Create Channel Group', 'Enter group name (e.g. Technology)', '');
  if (!name || !name.trim()) return;
  const gid = createGroup(name.trim());
  if (gid) showToast('Groups', `Created group "${name.trim()}"`);
  showManageGroupsMenu(true, 0);
}

export function showGroupDetailMenu(groupId) {
  const state = getStoreState();
  const g = state.groups.find((it) => it.id === groupId);
  if (!g) {
    resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
    showManageGroupsMenu(true, 0);
    return;
  }
  const cnt = state.channels.filter((c) => (state.channelGroups?.[c.id] || []).includes(g.id)).length;
  const items = [
    buttonItem(
      { title: 'Assign / Remove Channels', subtitle: `${cnt} of ${state.channels.length} channels in ${g.name}` },
      { icon: 'SUBSCRIPTIONS', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_GROUP_ASSIGN_CHANNELS', parameters: { groupId: g.id, resetFilter: true, page: 0 } } }]
    ),
    buttonItem(
      { title: 'Rename Group', subtitle: `Current name: ${g.name}` },
      { icon: 'EDIT' },
      [{ customAction: { action: 'MF_RENAME_GROUP_PROMPT', parameters: { groupId: g.id, currentName: g.name } } }]
    ),
    buttonItem(
      { title: 'Delete Group', subtitle: 'Keeps channels, removes group label only' },
      { icon: 'DELETE' },
      [{ customAction: { action: 'MF_DELETE_GROUP', parameters: { groupId: g.id, name: g.name } } }]
    )
  ];
  showModal(
    { title: `Group: ${g.name}`, subtitle: 'Assign channels, rename, or delete this group' },
    overlayPanelItemListRenderer(items, 0),
    'tz-myfeed-group-detail',
    false
  );
}

export function showGroupAssignChannelsMenu(groupId, update = false, selectedIndex = 0, resetFilter = false, page = null) {
  if (resetFilter) {
    groupAssignFilterQuery = '';
    groupAssignPage = 0;
  }
  if (typeof page === 'number' && !Number.isNaN(page)) {
    groupAssignPage = Math.max(0, page);
  }
  const state = getStoreState();
  const g = state.groups.find((it) => it.id === groupId);
  if (!g) {
    resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
    showManageGroupsMenu(true, 0);
    return;
  }
  const q = groupAssignFilterQuery.trim().toLowerCase();
  const filtered = q
    ? state.channels.filter((c) => `${c.name || ''} ${c.id}`.toLowerCase().includes(q))
    : state.channels;

  const pageSize = 4;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (groupAssignPage >= totalPages) groupAssignPage = Math.max(0, totalPages - 1);
  const startIdx = groupAssignPage * pageSize;
  const endIdx = Math.min(filtered.length, startIdx + pageSize);
  const pageItems = filtered.slice(startIdx, endIdx);

  const items = [];
  if (groupAssignPage === 0) {
    if (state.channels.length > pageSize || q) {
      items.push(buttonItem(
        {
          title: q ? `Filter: "${groupAssignFilterQuery}" (Clear/Change)` : 'Filter Channels by Name',
          subtitle: `Showing ${filtered.length} of ${state.channels.length} channels`
        },
        { icon: 'SEARCH' },
        [{ customAction: { action: 'MF_GROUP_FILTER_PROMPT', parameters: { groupId: g.id } } }]
      ));
    }
    if (totalPages > 1) {
      const nextEnd = Math.min(filtered.length, endIdx + pageSize);
      items.push(buttonItem(
        {
          title: `Next Page -> (${endIdx + 1}-${nextEnd} of ${filtered.length})`,
          subtitle: `Page 1 of ${totalPages}`
        },
        { icon: 'CHEVRON_RIGHT' },
        [{ customAction: { action: 'MF_GROUP_ASSIGN_CHANNELS', parameters: { groupId: g.id, update: true, page: 1, selectedIndex: 0 } } }]
      ));
    }
  } else {
    items.push(buttonItem(
      {
        title: `<- Prev Page (${Math.max(1, startIdx - pageSize + 1)}-${startIdx})`,
        subtitle: `Page ${groupAssignPage + 1} of ${totalPages}`
      },
      { icon: 'CHEVRON_LEFT' },
      [{ customAction: { action: 'MF_GROUP_ASSIGN_CHANNELS', parameters: { groupId: g.id, update: true, page: groupAssignPage - 1, selectedIndex: 0 } } }]
    ));
    if (groupAssignPage + 1 < totalPages) {
      const nextEnd = Math.min(filtered.length, endIdx + pageSize);
      items.push(buttonItem(
        {
          title: `Next Page -> (${endIdx + 1}-${nextEnd} of ${filtered.length})`,
          subtitle: `Page ${groupAssignPage + 2} of ${totalPages}`
        },
        { icon: 'CHEVRON_RIGHT' },
        [{ customAction: { action: 'MF_GROUP_ASSIGN_CHANNELS', parameters: { groupId: g.id, update: true, page: groupAssignPage + 1, selectedIndex: 1 } } }]
      ));
    }
  }

  for (const ch of pageItems) {
    const inGroup = (state.channelGroups?.[ch.id] || []).includes(g.id);
    const rowIdx = items.length;
    items.push(buttonItem(
      {
        title: ch.name || ch.id,
        subtitle: inGroup ? `In "${g.name}" • Tap to remove` : `Not in "${g.name}" • Tap to add`
      },
      { icon: 'SUBSCRIPTIONS', secondaryIcon: inGroup ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
      [{
        customAction: {
          action: 'MF_TOGGLE_GROUP_MEMBER',
          parameters: { groupId: g.id, channelId: ch.id, selectedIndex: rowIdx }
        }
      }]
    ));
  }

  const inGroupCount = state.channels.filter((c) => (state.channelGroups?.[c.id] || []).includes(g.id)).length;
  showModal(
    {
      title: `Assign to "${g.name}"`,
      subtitle: `${inGroupCount} of ${state.channels.length} channels selected • Page ${groupAssignPage + 1}/${totalPages}`
    },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-group-assign',
    update
  );
}

export async function promptFilterGroupAssignChannels(groupId) {
  const q = await nativePromptText('Filter Channels', 'Leave blank to show all channels', groupAssignFilterQuery);
  if (q === null) return;
  groupAssignFilterQuery = q.trim();
  groupAssignPage = 0;
  showGroupAssignChannelsMenu(groupId, true, 0, false, 0);
}

export async function promptRenameGroup(groupId, currentName) {
  const next = await nativePromptText('Rename Group', 'New group name', currentName || '');
  if (!next || !next.trim()) return;
  renameGroup(groupId, next.trim());
  showToast('Groups', `Renamed to "${next.trim()}"`);
  resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
  showManageGroupsMenu(true, 0);
}

function formatPreviewSummary(p) {
  if (!p) return '';
  const rem = p.removedInMirrorCount ?? p.removedCount ?? 0;
  return `TV: ${p.existingCount} • File: ${p.importedCount} • New: +${p.newCount} • Dup: ${p.duplicateCount} • Mirror removes: ${rem} • Groups: ${p.importedGroupsCount || 0}`;
}

function startSyncWatcher() {
  stopSyncWatcher();
  const startedAt = Date.now();
  syncPollTimer = setInterval(() => {
    if (Date.now() - startedAt > 5 * 60 * 1000 + 2000) {
      stopSyncWatcher();
      return;
    }
    const status = getWifiTransferStatus();
    if (status?.lastAppliedAt && status.lastAppliedAt > lastAppliedSeenAt) {
      lastAppliedSeenAt = status.lastAppliedAt;
      stopSyncWatcher();
      nativeDismissQr();
      invalidateMyFeedSession();
      showToast('Import Complete', `Saved ${status.lastAppliedCount || 0} channels from phone`);
      openMyFeedBrowse(true);
      return;
    }
    const sig = status?.pendingPreview ? JSON.stringify(status.pendingPreview) : '';
    if (sig && sig !== lastSyncPreviewSig) {
      lastSyncPreviewSig = sig;
      nativeDismissQr();
      showToast('Wi-Fi Import', 'File received from phone! Review Merge or Mirror.');
      showImportSyncMenu(false, 0);
    }
  }, 1200);
}

export function showImportSyncMenu(update = false, selectedIndex = 0) {
  let status = getWifiTransferStatus();
  if (!status.running && !update) {
    status = startWifiTransfer();
  }
  if (status?.lastAppliedAt) {
    lastAppliedSeenAt = Math.max(lastAppliedSeenAt, status.lastAppliedAt);
  }
  const preview = status.pendingPreview || null;
  lastSyncPreviewSig = preview ? JSON.stringify(preview) : '';
  if (status.running && !preview) {
    startSyncWatcher();
  } else {
    stopSyncWatcher();
  }

  const items = [];
  if (preview && preview.ok) {
    const mergeTotal = preview.finalMergeCount ?? preview.mergeFinalCount ?? preview.importedCount;
    const mirrorTotal = preview.finalMirrorCount ?? preview.mirrorFinalCount ?? preview.importedCount;
    const remCount = preview.removedInMirrorCount ?? preview.removedCount ?? 0;
    items.push(
      buttonItem(
        {
          title: `Upload Ready: ${preview.importedCount} Channels`,
          subtitle: formatPreviewSummary(preview)
        },
        { icon: 'INFO' },
        [{ customAction: { action: 'NOOP' } }]
      ),
      buttonItem(
        {
          title: `Confirm Merge (+${preview.newCount} New Channels)`,
          subtitle: `Preserves existing TV channels & groups • Final: ${mergeTotal}`
        },
        { icon: 'CHECK' },
        [{ customAction: { action: 'MF_CONFIRM_WIFI_IMPORT', parameters: { mode: 'merge' } } }]
      ),
      buttonItem(
        {
          title: `Confirm Mirror (Replace TV List -> ${mirrorTotal})`,
          subtitle: `Removes ${remCount} unlisted channels after automatic backup`
        },
        { icon: 'INFO' },
        [{ customAction: { action: 'MF_CONFIRM_WIFI_IMPORT', parameters: { mode: 'mirror' } } }]
      ),
      buttonItem(
        { title: 'Discard Uploaded File', subtitle: 'Keep waiting for a different file upload' },
        { icon: 'DELETE' },
        [{ customAction: { action: 'MF_DISCARD_WIFI_IMPORT' } }]
      )
    );
  }

  const minsLeft = Math.max(1, Math.ceil(((status.remainingSec ?? status.expiresInSec) || 300) / 60));
  items.push(
    buttonItem(
      {
        title: status.running ? 'Show QR Code (Wi-Fi Phone Transfer)' : 'Start Wi-Fi Transfer Server & QR',
        subtitle: status.running
          ? `${status.url} (${minsLeft}m left)`
          : 'Temporary one-time token HTTP server on local Wi-Fi'
      },
      { icon: 'VIEW_LIST' },
      [{ customAction: { action: 'MF_SHOW_QR_DIALOG' } }]
    ),
    buttonItem(
      {
        title: 'Check / Refresh Phone Upload Status',
        subtitle: status.url ? `Open on phone: ${status.url}` : 'Server stopped'
      },
      { icon: 'REFRESH' },
      [{ customAction: { action: 'MF_REFRESH_SYNC_STATUS' } }]
    ),
    buttonItem(
      {
        title: 'Import Export File from Downloads',
        subtitle: 'Finds NewPipe JSON/ZIP or TZ-Tube backup in Downloads'
      },
      { icon: 'VIEW_LIST', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_IMPORT_FILE_FROM_STORAGE' } }]
    ),
    buttonItem(
      {
        title: 'Paste NewPipe / Backup JSON Directly',
        subtitle: 'Paste {"subscriptions":[...]} via phone remote clipboard'
      },
      { icon: 'SEARCH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_PASTE_JSON_IMPORT' } }]
    ),
    buttonItem(
      { title: 'Stop Wi-Fi Transfer Server', subtitle: 'Close local transfer server immediately' },
      { icon: 'DELETE' },
      [{ customAction: { action: 'MF_STOP_WIFI_SYNC' } }]
    )
  );

  const errMsg = status.lastError || status.error || '';
  showModal(
    {
      title: preview?.ok ? 'Import Preview (Wi-Fi Sync)' : 'Import & Sync (NewPipe / Wi-Fi)',
      subtitle: errMsg
        ? `Last error: ${errMsg}`
        : 'Transfer NewPipe subscriptions cleanly without modifying phone app'
    },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-sync',
    update
  );
}

export function showQrForWifiSync() {
  let status = getWifiTransferStatus();
  if (!status.running) {
    status = startWifiTransfer();
  }
  if (!status.running || !status.url) {
    showToast('Wi-Fi Sync', status.lastError || status.error || 'Unable to start local transfer server');
    return;
  }
  startSyncWatcher();
  const ok = nativeShowQr(status.url, 'NewPipe Phone-to-TV Wi-Fi Sync');
  if (!ok) {
    showToast('Phone Transfer URL', status.url);
  }
}

function showPreviewModalFromObject(preview, isPicked) {
  pendingPickedMode = Boolean(isPicked);
  const mergeTotal = preview.finalMergeCount ?? preview.mergeFinalCount ?? preview.importedCount;
  const mirrorTotal = preview.finalMirrorCount ?? preview.mirrorFinalCount ?? preview.importedCount;
  const remCount = preview.removedInMirrorCount ?? preview.removedCount ?? 0;
  const items = [
    buttonItem(
      { title: `File Validated: ${preview.importedCount} Channels`, subtitle: formatPreviewSummary(preview) },
      { icon: 'INFO' },
      [{ customAction: { action: 'NOOP' } }]
    ),
    buttonItem(
      {
        title: `Confirm Merge (+${preview.newCount} New Channels)`,
        subtitle: `Keeps current channels & adds new • Final: ${mergeTotal}`
      },
      { icon: 'CHECK' },
      [{ customAction: { action: 'MF_CONFIRM_FILE_IMPORT', parameters: { mode: 'merge' } } }]
    ),
    buttonItem(
      {
        title: `Confirm Mirror (Replace TV List -> ${mirrorTotal})`,
        subtitle: `Removes ${remCount} unlisted channels after auto-backup`
      },
      { icon: 'INFO' },
      [{ customAction: { action: 'MF_CONFIRM_FILE_IMPORT', parameters: { mode: 'mirror' } } }]
    )
  ];
  showModal(
    { title: 'File Import Preview', subtitle: 'Choose Merge (default) or Mirror mode' },
    overlayPanelItemListRenderer(items, 1),
    'tz-myfeed-file-preview',
    false
  );
}

function showRawImportPreviewModal(raw) {
  const preview = previewImport(raw);
  if (!preview.ok) {
    showToast('Import Rejected', preview.error || 'Malformed or unsupported export file');
    return;
  }
  pendingFileRaw = raw;
  showPreviewModalFromObject(preview, false);
}

export async function openFileImportPreview() {
  const picked = await nativePickImportFile();
  if (picked.status === 'preview' && picked.preview?.ok) {
    pendingFileRaw = '';
    showPreviewModalFromObject(picked.preview, true);
    return;
  }
  if (picked.status === 'error') {
    showToast('Import Rejected', picked.error || 'Malformed or unsupported export file');
    return;
  }
  if (picked.status === 'cancelled') {
    return;
  }
  const raw = readImportFromAppStorage();
  if (!raw) {
    showToast('File Import', 'No file found in Downloads — use Wi-Fi QR upload or Paste JSON');
    return;
  }
  showRawImportPreviewModal(raw);
}

export async function promptPasteJsonImport() {
  const raw = await nativePromptText(
    'Paste NewPipe / Backup JSON',
    'Paste full JSON starting with {"subscriptions":[...]}',
    '',
    true
  );
  if (!raw || !raw.trim()) return;
  showRawImportPreviewModal(raw.trim());
}

export function showBackupsMenu(update = false, selectedIndex = 0) {
  const backups = listBackups();
  const items = [
    buttonItem(
      { title: 'Import NewPipe JSON / ZIP (File / Downloads)', subtitle: 'Pick NewPipe export file or restore downloaded backup' },
      { icon: 'VIEW_LIST', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_IMPORT_FILE_FROM_STORAGE' } }]
    ),
    buttonItem(
      { title: 'Import via Wi-Fi QR (Phone to TV)', subtitle: 'Upload & confirm NewPipe backup directly from phone' },
      { icon: 'REFRESH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_SHOW_SYNC' } }]
    ),
    buttonItem(
      { title: 'Paste NewPipe / Backup JSON', subtitle: 'Paste {"subscriptions":[...]} directly' },
      { icon: 'SEARCH', secondaryIcon: 'CHEVRON_RIGHT' },
      [{ customAction: { action: 'MF_PASTE_JSON_IMPORT' } }]
    ),
    buttonItem(
      { title: 'Create Manual Backup Now', subtitle: 'Snapshot all My Feed channels & groups locally' },
      { icon: 'SUBSCRIPTIONS' },
      [{ customAction: { action: 'MF_CREATE_BACKUP' } }]
    ),
    buttonItem(
      { title: 'Export NewPipe JSON to Downloads', subtitle: 'NewPipe-compatible subscription JSON' },
      { icon: 'VIEW_LIST' },
      [{ customAction: { action: 'EXPORT_NEWPIPE_JSON' } }]
    ),
    buttonItem(
      { title: 'Export Full Backup JSON to Downloads', subtitle: 'Includes channels and custom groups' },
      { icon: 'VIEW_LIST' },
      [{ customAction: { action: 'EXPORT_BACKUP_JSON' } }]
    )
  ];

  for (const b of backups) {
    const dt = new Date(b.createdAt).toLocaleString();
    items.push(buttonItem(
      { title: `Restore Snapshot: ${dt}`, subtitle: `${b.reason || 'backup'} • ${b.channelCount || 0} channels` },
      { icon: 'SEARCH_HISTORY' },
      [{ customAction: { action: 'MF_RESTORE_BACKUP', parameters: { id: b.id } } }]
    ));
  }

  showModal(
    { title: 'Backup & Restore', subtitle: 'Import NewPipe backups or restore local TV snapshots' },
    overlayPanelItemListRenderer(items, Math.min(selectedIndex, Math.max(0, items.length - 1))),
    'tz-myfeed-backups',
    update
  );
}

export function handleMyFeedModalAction(action, parameters = {}) {
  switch (action) {
    case 'OPEN_MYFEED_SETTINGS_MODAL':
      showMyFeedSettingsMenu(Boolean(parameters.update), parameters.selectedIndex || 0);
      return true;
    case 'OPEN_MYFEED_SYNC_MODAL':
      showImportSyncMenu(false, 0);
      return true;
    case 'ADD_CHANNEL_PROMPT':
    case 'MF_ADD_CHANNEL_PROMPT':
      promptAndSearchChannel(action === 'ADD_CHANNEL_PROMPT' || Boolean(parameters.fromFeed));
      return true;
    case 'MF_OPEN_BROWSE':
      openMyFeedBrowse(Boolean(parameters.refresh));
      return true;
    case 'MF_SHOW_CHANNELS':
      showManageChannelsMenu(
        Boolean(parameters.update),
        parameters.selectedIndex || 0,
        Boolean(parameters.resetFilter),
        typeof parameters.page === 'number' ? parameters.page : null
      );
      return true;
    case 'MF_FILTER_CHANNELS_PROMPT':
      promptFilterChannels();
      return true;
    case 'MF_TOGGLE_SEARCH_CHANNEL':
      toggleSearchChannelResult(parameters.id, parameters.name, parameters.selectedIndex || 0, Boolean(parameters.fromFeed));
      return true;
    case 'MF_CHANNEL_DETAIL':
      showChannelDetailMenu(parameters.channelId, Boolean(parameters.update), parameters.selectedIndex || 0);
      return true;
    case 'MF_TOGGLE_CHANNEL_GROUP': {
      const state = getStoreState();
      const cur = new Set(state.channelGroups?.[parameters.channelId] || []);
      if (cur.has(parameters.groupId)) cur.delete(parameters.groupId);
      else cur.add(parameters.groupId);
      setChannelGroups(parameters.channelId, Array.from(cur));
      showChannelDetailMenu(parameters.channelId, true, parameters.selectedIndex || 0);
      return true;
    }
    case 'MF_REMOVE_CHANNEL':
      removeChannel(parameters.channelId);
      invalidateMyFeedSession();
      showToast('My Feed', `Removed ${parameters.name || parameters.channelId}`);
      resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
      showManageChannelsMenu(true, 0, false);
      return true;
    case 'MF_SHOW_GROUPS':
      showManageGroupsMenu(Boolean(parameters.update), parameters.selectedIndex || 0);
      return true;
    case 'MF_CREATE_GROUP_PROMPT':
      promptCreateGroup();
      return true;
    case 'MF_GROUP_DETAIL':
      showGroupDetailMenu(parameters.groupId);
      return true;
    case 'MF_GROUP_ASSIGN_CHANNELS':
      showGroupAssignChannelsMenu(
        parameters.groupId,
        Boolean(parameters.update),
        parameters.selectedIndex || 0,
        Boolean(parameters.resetFilter),
        typeof parameters.page === 'number' ? parameters.page : null
      );
      return true;
    case 'MF_GROUP_FILTER_PROMPT':
      promptFilterGroupAssignChannels(parameters.groupId);
      return true;
    case 'MF_TOGGLE_GROUP_MEMBER': {
      const st = getStoreState();
      const cur = new Set(st.channelGroups?.[parameters.channelId] || []);
      if (cur.has(parameters.groupId)) cur.delete(parameters.groupId);
      else cur.add(parameters.groupId);
      setChannelGroups(parameters.channelId, Array.from(cur));
      showGroupAssignChannelsMenu(parameters.groupId, true, parameters.selectedIndex || 0, false, null);
      return true;
    }
    case 'MF_RENAME_GROUP_PROMPT':
      promptRenameGroup(parameters.groupId, parameters.currentName);
      return true;
    case 'MF_DELETE_GROUP':
      deleteGroup(parameters.groupId);
      showToast('Groups', `Deleted group "${parameters.name}"`);
      resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
      showManageGroupsMenu(true, 0);
      return true;
    case 'MF_SHOW_SYNC':
      showImportSyncMenu(Boolean(parameters.update), parameters.selectedIndex || 0);
      return true;
    case 'MF_SHOW_QR_DIALOG':
      showQrForWifiSync();
      return true;
    case 'MF_REFRESH_SYNC_STATUS':
      showImportSyncMenu(true, 0);
      return true;
    case 'MF_CONFIRM_WIFI_IMPORT': {
      const res = confirmPendingWifiImport(parameters.mode || 'merge');
      if (res.ok) {
        const total = res.totalCount ?? res.finalCount ?? 0;
        invalidateMyFeedSession();
        shutdownWifiSyncSession();
        showToast('Import Complete', `${res.mode === 'mirror' ? 'Mirrored' : 'Merged'} ${total} channels`);
        openMyFeedBrowse(true);
      } else {
        showToast('Import Failed', res.error || 'Unable to apply Wi-Fi import');
      }
      return true;
    }
    case 'MF_DISCARD_WIFI_IMPORT':
      discardPendingWifiImport();
      lastSyncPreviewSig = '';
      showImportSyncMenu(true, 0);
      return true;
    case 'MF_STOP_WIFI_SYNC':
      shutdownWifiSyncSession();
      showToast('Wi-Fi Sync', 'Transfer server stopped');
      showImportSyncMenu(true, 0);
      return true;
    case 'MF_IMPORT_FILE_FROM_STORAGE':
      openFileImportPreview();
      return true;
    case 'MF_PASTE_JSON_IMPORT':
      promptPasteJsonImport();
      return true;
    case 'MF_CONFIRM_FILE_IMPORT': {
      let res;
      if (pendingPickedMode) {
        pendingPickedMode = false;
        res = confirmPickedImport(parameters.mode || 'merge');
      } else {
        if (!pendingFileRaw) return true;
        res = applyImport(parameters.mode || 'merge', pendingFileRaw);
        pendingFileRaw = '';
      }
      if (res.ok) {
        const total = res.totalCount ?? res.finalCount ?? 0;
        invalidateMyFeedSession();
        showToast('Import Complete', `Final My Feed count: ${total} channels`);
        resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
        openMyFeedBrowse(true);
      } else {
        showToast('Import Failed', res.error || 'File import failed');
      }
      return true;
    }
    case 'MF_SHOW_BACKUPS':
      showBackupsMenu(Boolean(parameters.update), parameters.selectedIndex || 0);
      return true;
    case 'MF_CREATE_BACKUP':
      createManualBackup('manual');
      showToast('Backup', 'Manual snapshot saved locally');
      showBackupsMenu(true, 0);
      return true;
    case 'MF_RESTORE_BACKUP': {
      const res = restoreBackup(parameters.id);
      if (res.ok) {
        const total = res.totalCount ?? res.restoredCount ?? 0;
        invalidateMyFeedSession();
        showToast('Backup Restored', `Restored ${total} channels`);
        showBackupsMenu(true, 0);
      } else {
        showToast('Restore Failed', res.error || 'Could not restore snapshot');
      }
      return true;
    }
    default:
      return false;
  }
}
