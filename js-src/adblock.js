import { configRead, configWrite } from './config.js';
import { timelyAction, ButtonRenderer, SettingsCategory, SettingActionRenderer, filterAndPairSpeedActions, isCaptionsAction, makeMyFeedActionButton } from './ytUI.js';
import { hasChannel } from './feedStore.js';
import { SEGMENT_NAMES } from './sponsorblock.js';
import { getGuideId, getGuideTitle, isHomeEntry } from './sidebar.js';

const origParse = JSON.parse;
if (typeof window !== 'undefined' && !window.__tzRawJsonParse) {
  window.__tzRawJsonParse = origParse;
}

const REMOVED_SIDEBAR_BROWSE_IDS = new Set([
  'FEshorts',
  'FEtopics_gaming',
  'FEgaming',
  'UC4R8DWoMoI7CAwX8_LjQHig',
  'FEstorefront',
  'FEtopics_movies',
  'FEmovies',
  'FEtopics_news',
  'FEnews',
  'UCYfdidRxbB8Qhf0Nx7ioOYw',
  'FEpodcasts',
  'FEtopics_podcasts'
]);

const REMOVED_SIDEBAR_TITLES = new Set([
  'shorts',
  'gaming',
  'movies & tv',
  'movies & shows',
  'movies',
  'news',
  'podcasts',
  'podcast'
]);

function isRemovedSidebarItem(wrap) {
  const item = wrap?.guideEntryRenderer;
  if (!item) return false;
  const browseId = getGuideId(wrap);
  if (REMOVED_SIDEBAR_BROWSE_IDS.has(browseId)) return true;
  if (!item.thumbnail) {
    const title = getGuideTitle(wrap).trim().toLowerCase();
    if (REMOVED_SIDEBAR_TITLES.has(title)) return true;
  }
  return false;
}

function isHistoryEntry(wrap) {
  const id = getGuideId(wrap);
  const title = getGuideTitle(wrap).trim().toLowerCase();
  return id === 'FEhistory' || id === 'FEtt_history' || (!wrap?.guideEntryRenderer?.thumbnail && title === 'history');
}

function readTextField(v) {
  if (!v) return '';
  if (typeof v.simpleText === 'string') return v.simpleText;
  if (Array.isArray(v.runs)) return v.runs.map((x) => x?.text || '').join('');
  return '';
}

function isRemovedSettingEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  for (const key of Object.keys(entry)) {
    const val = entry[key];
    if (!val || typeof val !== 'object') continue;
    const title = readTextField(val.title).trim().toLowerCase();
    const actionLabel = readTextField(val.actionLabel).trim().toLowerCase();
    const itemId = String(val.itemId || val.categoryId || '').toUpperCase();
    const ep = val.serviceEndpoint || val.navigationEndpoint || val.actionEndpoint || {};
    const browseId = String(ep?.browseEndpoint?.browseId || '').toUpperCase();
    const url = String(ep?.urlEndpoint?.url || ep?.commandMetadata?.webCommandMetadata?.url || '').toLowerCase();

    if (
      title.includes('youtube premium') ||
      actionLabel.includes('youtube premium') ||
      title.includes('purchases and membership') ||
      actionLabel.includes('purchases and membership') ||
      title.includes('purchases & membership') ||
      actionLabel.includes('purchases & membership') ||
      itemId.includes('PREMIUM') ||
      itemId.includes('PURCHASE') ||
      itemId.includes('MEMBERSHIP') ||
      itemId.includes('UNLIMITED') ||
      browseId === 'SPUNLIMITED' ||
      browseId === 'FEUNLIMITED' ||
      browseId === 'FEPURCHASES' ||
      browseId === 'FEMEMBERSHIPS' ||
      url.includes('/premium') ||
      url.includes('/purchases') ||
      url.includes('/paid_memberships')
    ) {
      return true;
    }
  }
  return false;
}

function filterSettingsItems(items) {
  if (!Array.isArray(items)) return items;
  const out = [];
  for (const entry of items) {
    if (isRemovedSettingEntry(entry)) continue;
    const cat = entry?.settingCategoryCollectionRenderer;
    if (cat && Array.isArray(cat.items)) {
      cat.items = cat.items.filter((child) => !isRemovedSettingEntry(child));
      if (cat.items.length === 0) continue;
    }
    out.push(entry);
  }
  return out;
}

export function isShortItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.shortsLockupViewModel || item.reelItemRenderer) return true;
  const tr = item.tileRenderer;
  if (tr) {
    if (tr.tvhtml5ShelfRendererType === 'TVHTML5_TILE_RENDERER_TYPE_SHORTS') return true;
    if (tr.onSelectCommand?.reelWatchEndpoint) return true;
    const url = tr.onSelectCommand?.commandMetadata?.webCommandMetadata?.url || '';
    if (url.includes('/shorts/')) return true;
    const overlays = tr.header?.tileHeaderRenderer?.thumbnailOverlays;
    if (Array.isArray(overlays)) {
      for (const ov of overlays) {
        if (
          ov?.thumbnailOverlayTimeStatusRenderer?.style === 'SHORTS' ||
          ov?.thumbnailOverlayTimeStatusRenderer?.overlayStyle === 'SHORTS'
        ) {
          return true;
        }
      }
    }
  }
  const lvm = item.lockupViewModel;
  if (lvm) {
    if (lvm.contentType === 'LOCKUP_CONTENT_TYPE_SHORT') return true;
    const tap = lvm.rendererContext?.commandContext?.onTap?.innertubeCommand;
    if (tap?.reelWatchEndpoint) return true;
    const tapUrl = tap?.commandMetadata?.webCommandMetadata?.url || '';
    if (tapUrl.includes('/shorts/')) return true;
  }
  if (item.navigationEndpoint?.reelWatchEndpoint || item.command?.reelWatchEndpoint) return true;
  const navUrl = item.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
  if (navUrl.includes('/shorts/')) return true;
  return false;
}

export function stripAnimatedPreviewsFromItem(item) {
  if (!item || typeof item !== 'object') return;
  const tr = item.tileRenderer;
  if (tr) {
    const ofc = tr.onFocusCommand;
    if (ofc) {
      if (ofc.playbackEndpoint || ofc.inlinePlaybackEndpoint) {
        delete tr.onFocusCommand;
      } else if (Array.isArray(ofc.commandExecutorCommand?.commands)) {
        const hasPreview = ofc.commandExecutorCommand.commands.some(
          (c) => c?.playbackEndpoint || c?.inlinePlaybackEndpoint
        );
        if (hasPreview) delete tr.onFocusCommand;
      }
    }
    const hdr = tr.header?.tileHeaderRenderer;
    if (hdr) {
      delete hdr.movingThumbnailDetails;
      delete hdr.richThumbnail;
      delete hdr.onFocusCommand;
    }
  }
  const vr = item.videoRenderer || item.compactVideoRenderer || item.gridVideoRenderer;
  if (vr) {
    delete vr.richThumbnail;
    delete vr.movingThumbnailDetails;
    delete vr.inlinePlaybackEndpoint;
  }
  const lvm = item.lockupViewModel;
  if (lvm) {
    delete lvm.inlinePlaybackEndpoint;
    if (lvm.contentImage?.thumbnailViewModel) {
      delete lvm.contentImage.thumbnailViewModel.movingThumbnailDetails;
    }
  }
}

export function filterStreamingFormats(streamingData, maxResolution = 1080, preferredCodec = 'auto') {
  if (!streamingData || typeof streamingData !== 'object') return;
  const maxH = Math.min(1080, Number(maxResolution) || 1080);

  const capList = (list) => {
    if (!Array.isArray(list)) return list;
    const hasEligibleVideo = list.some(
      (f) => f?.mimeType?.startsWith('video/') && (!f.height || f.height <= maxH)
    );
    let out = hasEligibleVideo
      ? list.filter(
          (f) =>
            !f?.mimeType?.startsWith('video/') ||
            ((!f.height || f.height <= maxH) && (!f.width || f.width <= 1920))
        )
      : list;

    if (preferredCodec && preferredCodec !== 'auto') {
      const hasCodec = out.some(
        (f) => f?.mimeType?.startsWith('video/') && f.mimeType.includes(preferredCodec)
      );
      if (hasCodec) {
        out = out.filter(
          (f) => f?.mimeType?.startsWith('audio/') || f?.mimeType?.includes(preferredCodec)
        );
      }
    }
    return out;
  };

  if (Array.isArray(streamingData.adaptiveFormats)) {
    streamingData.adaptiveFormats = capList(streamingData.adaptiveFormats);
  }
  if (Array.isArray(streamingData.formats)) {
    streamingData.formats = capList(streamingData.formats);
  }
}

export function filterItems(items, adBlock) {
  if (!Array.isArray(items)) return items;
  const out = [];
  for (const item of items) {
    if (!item) continue;
    if (adBlock && (item.adSlotRenderer || item.promotedSparklesWebRenderer)) continue;
    if (isShortItem(item)) continue;
    stripAnimatedPreviewsFromItem(item);
    out.push(item);
  }
  return out;
}

function processShelves(shelves, adBlock) {
  if (!Array.isArray(shelves)) return;
  const lowRam = configRead('lowRamUi');
  for (let i = shelves.length - 1; i >= 0; i--) {
    const wrap = shelves[i];
    if (!wrap) continue;
    if (wrap.reelShelfRenderer || (adBlock && wrap.adSlotRenderer)) {
      shelves.splice(i, 1);
      continue;
    }
    const sr = wrap.shelfRenderer;
    if (!sr) continue;
    if (sr.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS') {
      shelves.splice(i, 1);
      continue;
    }
    if (lowRam) {
      sr.tvhtml5Style = sr.tvhtml5Style || { effects: {} };
      sr.tvhtml5Style.effects = sr.tvhtml5Style.effects || {};
      sr.tvhtml5Style.effects.enlarge = false;
    }
    const list = sr.content?.horizontalListRenderer?.items;
    if (list) {
      const filtered = filterItems(list, adBlock);
      if (filtered.length === 0 && list.length > 0) {
        shelves.splice(i, 1);
        continue;
      }
      sr.content.horizontalListRenderer.items = filtered;
    }
    const grid = sr.content?.gridRenderer?.items;
    if (grid) {
      sr.content.gridRenderer.items = filterItems(grid, adBlock);
    }
  }
}

function extractAutoplayVid(nvr) {
  const w = nvr?.autoplayVideoWrapperRenderer;
  return (
    nvr?.autoplayEndpointRenderer?.endpoint?.watchEndpoint?.videoId ||
    nvr?.autonavEndpointRenderer?.endpoint?.watchEndpoint?.videoId ||
    nvr?.maybeHistoryEndpointRenderer?.endpoint?.watchEndpoint?.videoId ||
    w?.primaryEndpointRenderer?.autoplayEndpointRenderer?.endpoint?.watchEndpoint?.videoId ||
    w?.primaryEndpointRenderer?.maybeHistoryEndpointRenderer?.endpoint?.watchEndpoint?.videoId ||
    nvr?.watchEndpoint?.videoId ||
    null
  );
}

function makeMyFeedAutoplayRenderer(nextItem, tabKey) {
  const endpoint = {
    watchEndpoint: { videoId: nextItem.id },
    tzMyFeed: {
      videoId: nextItem.id,
      cid: nextItem.cid || '',
      tab: tabKey || 'all',
      fromAutoplay: true
    }
  };
  return {
    autoplayEndpointRenderer: {
      endpoint,
      item: {
        previewCardRenderer: {
          title: { simpleText: nextItem.title || nextItem.id },
          subtitle: { simpleText: nextItem.author || 'My Feed' },
          thumbnail: {
            thumbnails: [{ url: `https://i.ytimg.com/vi/${nextItem.id}/hqdefault.jpg`, width: 480, height: 360 }]
          },
          navigationEndpoint: endpoint
        }
      }
    }
  };
}

function stripShortsFromAutoplay(r) {
  try {
    const scwnr = r?.contents?.singleColumnWatchNextResults;
    if (!scwnr) return;
    const ap = scwnr?.autoplay?.autoplay;
    const sets = ap?.sets;
    const q = typeof window !== 'undefined' ? window.__tzMyFeedQueue : null;
    const hasQueuePlayback = !!(q?.active && q?.currentId);
    const nextItem =
      hasQueuePlayback && typeof window?.__tzMyFeedNextFn === 'function'
        ? window.__tzMyFeedNextFn(q.currentId)
        : null;

    if (Array.isArray(sets)) {
      for (const s of sets) {
        if (s?.nextVideoRenderer?.reelWatchEndpoint) {
          delete s.nextVideoRenderer;
        }
        if (s?.previousVideoRenderer?.reelWatchEndpoint) {
          delete s.previousVideoRenderer;
        }
        if (hasQueuePlayback && s?.nextVideoRenderer) {
          const origVid = extractAutoplayVid(s.nextVideoRenderer);
          if (origVid && (!nextItem || origVid !== nextItem.id)) {
            if (!window.__tzBlockedAutoplayIds) window.__tzBlockedAutoplayIds = new Set();
            window.__tzBlockedAutoplayIds.add(origVid);
          }
          if (nextItem) {
            s.nextVideoRenderer = makeMyFeedAutoplayRenderer(nextItem, q.tab);
          } else {
            delete s.nextVideoRenderer;
          }
        }
      }
    }
    if (hasQueuePlayback && !nextItem && scwnr?.autoplay) {
      delete scwnr.autoplay;
    }
    if (hasQueuePlayback && Array.isArray(r?.playerOverlays?.playerOverlayRenderer?.endScreen?.watchNextEndScreenRenderer?.results)) {
      r.playerOverlays.playerOverlayRenderer.endScreen.watchNextEndScreenRenderer.results = [];
    }
  } catch {}
}

function tryCaptureChannelHeader(r) {
  try {
    const hdr =
      r?.header?.tvChannelHeaderRenderer ||
      r?.header?.channelHeaderRenderer ||
      r?.header?.c4TabbedHeaderRenderer;
    const cid =
      hdr?.channelId ||
      r?.metadata?.channelMetadataRenderer?.externalId ||
      r?.responseContext?.webResponseContextExtensionData?.ytConfigData?.channelId;
    if (cid && cid.startsWith('UC')) {
      const name =
        hdr?.title?.simpleText ||
        hdr?.title?.runs?.map((x) => x.text).join('') ||
        r?.metadata?.channelMetadataRenderer?.title ||
        cid;
      window.__tzCurrentBrowseChannel = { id: cid, name };
    }
  } catch {}
}

export function transformJson(r) {
  if (!r || typeof r !== 'object') return r;
  try {
    const adBlock = configRead('enableAdBlock');

    if (adBlock) {
      if (r.adPlacements) r.adPlacements = [];
      if (r.playerAds) r.playerAds = false;
      if (r.adSlots) r.adSlots = [];
      if (r.paidContentOverlay) r.paidContentOverlay = null;
      if (!Array.isArray(r) && r.entries) {
        r.entries = r.entries.filter((e) => !e?.command?.reelWatchEndpoint?.adClientParams?.isAd);
      }
    }

    if (r?.videoDetails?.channelId) {
      window.__tzCurrentVideoChannel = {
        id: r.videoDetails.channelId,
        name: r.videoDetails.author || r.videoDetails.channelId
      };
    }

    tryCaptureChannelHeader(r);

    // Enforce <=1080p and preferred codec at the actual streamingData format layer
    if (r?.streamingData) {
      filterStreamingFormats(
        r.streamingData,
        configRead('maxResolution'),
        configRead('videoPreferredCodec')
      );
    }

    const browseList = r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content?.sectionListRenderer?.contents;
    if (browseList) {
      const list = browseList.filter((e) => !e.feedNudgeRenderer && (!adBlock || !e.adSlotRenderer));
      processShelves(list, adBlock);
      r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents = list;
    }

    if (r.endscreen && configRead('enableHideEndScreenCards')) {
      r.endscreen = null;
    }

    if (Array.isArray(r.messages)) {
      r.messages = r.messages.filter((m) => !m?.youThereRenderer);
    }

    // Remove upsell items & inject TZ-Tube Lite into YouTube TV Settings screen
    if (Array.isArray(r.items) && (r?.title?.runs || r.items.some((e) => e?.settingCategoryCollectionRenderer))) {
      r.items = filterSettingsItems(r.items);
      if (r?.title?.runs) {
        r.items.unshift(
          SettingsCategory('tztube_lite_category', [
            SettingActionRenderer(
              'TZ-Tube Lite',
              'tztube_lite_open_action',
              { customAction: { action: 'TZ_SETTINGS_SHOW', parameters: [] } },
              'My Feed, 1080p Playback, SponsorBlock & Storage',
              'https://www.gstatic.com/ytlr/img/parent_code.png'
            )
          ])
        );
      }
    }

    if (r?.contents?.sectionListRenderer?.contents) {
      processShelves(r.contents.sectionListRenderer.contents, adBlock);
    }
    if (r?.continuationContents?.sectionListContinuation?.contents) {
      processShelves(r.continuationContents.sectionListContinuation.contents, adBlock);
    }
    if (r?.continuationContents?.horizontalListContinuation?.items) {
      r.continuationContents.horizontalListContinuation.items = filterItems(
        r.continuationContents.horizontalListContinuation.items,
        adBlock
      );
    }
    if (r?.continuationContents?.gridContinuation?.items) {
      r.continuationContents.gridContinuation.items = filterItems(
        r.continuationContents.gridContinuation.items,
        adBlock
      );
    }

    // Secondary nav tabs (e.g. Subscriptions, Channels, My Feed) — filter Shorts shelves, grids & tabs
    const sections = r?.contents?.tvBrowseRenderer?.content?.tvSecondaryNavRenderer?.sections;
    if (sections) {
      for (const secWrap of sections) {
        const sec = secWrap.tvSecondaryNavSectionRenderer;
        if (!sec?.tabs) continue;
        sec.tabs = sec.tabs.filter((t) => {
          const title = (t?.tabRenderer?.title || '').trim().toLowerCase();
          return title !== 'shorts';
        });
        for (const tab of sec.tabs) {
          const contentObj = tab.tabRenderer?.content?.tvSurfaceContentRenderer?.content;
          const c = contentObj?.sectionListRenderer?.contents;
          if (c) processShelves(c, adBlock);
          if (contentObj?.gridRenderer?.items) {
            contentObj.gridRenderer.items = filterItems(contentObj.gridRenderer.items, adBlock);
          }
        }
      }
    }

    // Player pivot / related shelves & autoplay Shorts filtering
    const pivot = r?.contents?.singleColumnWatchNextResults?.pivot?.sectionListRenderer;
    if (pivot && Array.isArray(pivot.contents)) {
      pivot.contents = pivot.contents.filter((e) => !e.alertWithActionsRenderer);
      processShelves(pivot.contents, adBlock);
    }
    stripShortsFromAutoplay(r);

    // Player timely actions (SponsorBlock manual skip prompts; remove Shopping/NFL clutter)
    if (r?.playerOverlays?.playerOverlayRenderer) {
      const po = r.playerOverlays.playerOverlayRenderer;
      po.timelyActionRenderers = (po.timelyActionRenderers || []).filter(
        (a) =>
          a.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_SHOPPING' &&
          a.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_NFL_WATERMARK'
      );
      const manualSkips = configRead('sponsorBlockManualSkips');
      if (manualSkips.length > 0 && window?.sponsorblock?.segments) {
        for (const seg of window.sponsorblock.segments) {
          if (manualSkips.includes(seg.category)) {
            po.timelyActionRenderers.push(
              timelyAction(
                'Skip ' + (SEGMENT_NAMES[seg.category] || seg.category),
                'SKIP_NEXT',
                {
                  clickTrackingParams: null,
                  showEngagementPanelEndpoint: {
                    customAction: { action: 'SKIP', parameters: { time: seg.segment[1] } }
                  }
                },
                seg.segment[0] * 1000,
                (seg.segment[1] - seg.segment[0]) * 1000
              )
            );
          }
        }
      }
    }

    const tc = r?.transportControls?.transportControlsRenderer;
    if (tc) {
      const showSpeed = configRead('enableSpeedControlsButton') && configRead('enablePatchingVideoPlayer');
      const speedVal = configRead('videoSpeed');
      const listKeys = ['settingActions', 'engagementActions', 'buttons', 'promotedActions'];
      const targetSpeedKey =
        listKeys.find((k) => Array.isArray(tc[k]) && tc[k].some(isCaptionsAction)) ||
        ['settingActions', 'buttons', 'engagementActions'].find((k) => Array.isArray(tc[k])) ||
        null;
      const myFeedBtn = configRead('enablePatchingVideoPlayer')
        ? makeMyFeedActionButton(hasChannel(window.__tzCurrentVideoChannel?.id || ''))
        : null;
      for (const listKey of listKeys) {
        if (Array.isArray(tc[listKey])) {
          tc[listKey] = filterAndPairSpeedActions(tc[listKey], {
            includeSpeed: showSpeed && listKey === targetSpeedKey,
            speed: speedVal,
            myFeedButton: listKey === 'engagementActions' ? myFeedBtn : null
          });
        }
      }
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try { window.dispatchEvent(new CustomEvent('tz-refresh-player-actions')); } catch {}
      }
      if (Array.isArray(tc.promotedActions) && configRead('enableSponsorBlockHighlight')) {
        const hl = window?.sponsorblock?.segments?.find((s) => s.category === 'poi_highlight');
        if (hl) {
          tc.promotedActions.push({
            type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPONSORBLOCK_HIGHLIGHT',
            button: {
              buttonRenderer: ButtonRenderer(
                false,
                'Skip to Highlight',
                'SKIP_NEXT',
                {
                  clickTrackingParams: null,
                  customAction: { action: 'SKIP', parameters: { time: hl.segment[0] } }
                }
              )
            }
          });
        }
      }
    }

    // Sidebar injection: keep History & My Feed right below Home across all profiles; remove Shorts, Gaming & Movies & TV
    if (Array.isArray(r.items) && r.items.some((e) => e?.guideSectionRenderer?.items)) {
      window.__tzGuidePatched = true;
      const allSections = r.items.map((e) => e?.guideSectionRenderer).filter((s) => Array.isArray(s?.items));
      for (const sec of allSections) {
        sec.items = sec.items.filter((w) => !isRemovedSidebarItem(w));
      }

      const targetSec = allSections.find((s) => s.items.some(isHomeEntry)) || allSections[0];
      if (targetSec) {
        // Extract existing History entry from any section (or synthesize FEhistory) and place just below Home
        let historyEntry = null;
        for (const sec of allSections) {
          const idx = sec.items.findIndex(isHistoryEntry);
          if (idx >= 0) {
            historyEntry = sec.items.splice(idx, 1)[0];
            break;
          }
        }
        if (!historyEntry) {
          historyEntry = {
            guideEntryRenderer: {
              navigationEndpoint: {
                browseEndpoint: { browseId: 'FEtt_history' }
              },
              trackingParams: null,
              formattedTitle: { simpleText: 'History' },
              icon: { iconType: 'SEARCH_HISTORY' }
            }
          };
        } else if (historyEntry.guideEntryRenderer) {
          delete historyEntry.guideEntryRenderer.dividerStyle;
          // Use FEtt_history alias so TVHTML5 treats History as a normal guide tab instead of pushing fullscreen on focus
          historyEntry.guideEntryRenderer.navigationEndpoint = {
            browseEndpoint: { browseId: 'FEtt_history' }
          };
          if (!historyEntry.guideEntryRenderer.icon?.iconType || historyEntry.guideEntryRenderer.icon.iconType === 'HISTORY') {
            historyEntry.guideEntryRenderer.icon = { iconType: 'SEARCH_HISTORY' };
          }
        }

        const homeIdxAfterHistStrip = targetSec.items.findIndex(isHomeEntry);
        if (homeIdxAfterHistStrip >= 0 && targetSec.items[homeIdxAfterHistStrip]?.guideEntryRenderer) {
          delete targetSec.items[homeIdxAfterHistStrip].guideEntryRenderer.dividerStyle;
        }

        // Order right below Home: Home -> My Feed -> History
        let insertAfterHome = homeIdxAfterHistStrip >= 0 ? homeIdxAfterHistStrip + 1 : 0;
        if (configRead('showMyFeedInSidebar') && !targetSec.items.some((w) => getGuideId(w) === 'FEtt_myfeed')) {
          const myFeedEntry = {
            guideEntryRenderer: {
              navigationEndpoint: {
                browseEndpoint: { browseId: 'FEtt_myfeed' }
              },
              trackingParams: null,
              formattedTitle: { simpleText: 'My Feed' },
              icon: { iconType: 'SUBSCRIPTIONS' }
            }
          };
          targetSec.items.splice(insertAfterHome, 0, myFeedEntry);
          insertAfterHome++;
        }
        targetSec.items.splice(insertAfterHome, 0, historyEntry);

        targetSec.originalItems = targetSec.items.slice();
        window.__tzGuideList = [];
        for (const sec of allSections) {
          for (const w of sec.items) {
            if (!w.guideEntryRenderer) continue;
            window.__tzGuideList.push({
              browseId: getGuideId(w),
              title: getGuideTitle(w) || getGuideId(w) || 'Item',
              icon: w.guideEntryRenderer.icon?.iconType || ''
            });
          }
        }

        let order = (configRead('sidebarContentsOrder') || [])
          .filter((id) => !REMOVED_SIDEBAR_BROWSE_IDS.has(id))
          .map((id) => (id === 'FEhistory' ? 'FEtt_history' : id));
        const homeId = targetSec.items.map(getGuideId).find((_, i) => isHomeEntry(targetSec.items[i])) || 'FEwhat_to_watch';
        if (!order.length) {
          order = targetSec.items.map(getGuideId).filter(Boolean);
          configWrite('sidebarContentsOrder', order);
          configWrite('sidebarHistoryMigrated', true);
          configWrite('sidebarOrderV2', true);
        } else {
          let changed = false;
          if (!configRead('sidebarHistoryMigrated') || !configRead('sidebarOrderV2')) {
            order = order.filter((id, i, arr) => id !== 'FEtt_history' && id !== 'FEtt_myfeed' && arr.indexOf(id) === i);
            const hi = order.indexOf(homeId);
            let pos = hi >= 0 ? hi + 1 : 0;
            if (targetSec.items.some((w) => getGuideId(w) === 'FEtt_myfeed')) {
              order.splice(pos, 0, 'FEtt_myfeed');
              pos++;
            }
            order.splice(pos, 0, 'FEtt_history');
            configWrite('sidebarHistoryMigrated', true);
            configWrite('sidebarOrderV2', true);
            changed = true;
          }
          for (const id of targetSec.items.map(getGuideId)) {
            if (id && !order.includes(id)) {
              if (id === 'FEtt_myfeed') {
                const hi = order.indexOf(homeId);
                order.splice(hi >= 0 ? hi + 1 : 0, 0, 'FEtt_myfeed');
              } else if (id === 'FEtt_history') {
                const mfi = order.indexOf('FEtt_myfeed');
                const hi = order.indexOf(homeId);
                order.splice(mfi >= 0 ? mfi + 1 : (hi >= 0 ? hi + 1 : 0), 0, 'FEtt_history');
              } else {
                order.push(id);
              }
              changed = true;
            }
          }
          if (changed) configWrite('sidebarContentsOrder', order);

          const ordered = [];
          const used = new Set();
          for (const id of order) {
            const idx = targetSec.items.findIndex((w, k) => !used.has(k) && getGuideId(w) === id);
            if (idx !== -1) {
              ordered.push(targetSec.items[idx]);
              used.add(idx);
            }
          }
          targetSec.items.forEach((w, k) => { if (!used.has(k)) ordered.push(w); });
          targetSec.items = ordered;
        }
      }

      const rawDisabled = configRead('disabledSidebarContents') || [];
      if (rawDisabled.includes('FEhistory')) {
        configWrite('disabledSidebarContents', rawDisabled.map((id) => (id === 'FEhistory' ? 'FEtt_history' : id)));
      }
      const disabled = configRead('disabledSidebarContents') || [];
      const hideChannels = configRead('disableChannelsOnSidebar');
      for (const entry of r.items) {
        const sec = entry.guideSectionRenderer;
        if (!sec?.items) continue;
        if (!sec.originalItems) sec.originalItems = sec.items.slice();
        sec.items = sec.items.filter((wrap) => {
          const item = wrap.guideEntryRenderer;
          if (!item) return true;
          const browseId = getGuideId(wrap);
          if (isRemovedSidebarItem(wrap)) return false;
          if (disabled.includes(browseId)) return false;
          if (hideChannels && item.thumbnail) return false;
          return true;
        });
      }
      // Drop emptied guide sections so they don't leave blank vertical gaps in the sidebar
      r.items = r.items.filter((entry) => !entry.guideSectionRenderer || (entry.guideSectionRenderer.items && entry.guideSectionRenderer.items.length > 0));
    }
  } catch (e) {
    console.error('TZ-TubeLite transformJson error:', e);
  }
  return r;
}

if (typeof window !== 'undefined') {
  JSON.parse = function () {
    return transformJson(origParse.apply(this, arguments));
  };

  const origRespJson = Response.prototype.json;
  Response.prototype.json = function () {
    return origRespJson.apply(this, arguments).then((r) => transformJson(r));
  };

  const origStringify = JSON.stringify;
  JSON.stringify = function (value, replacer, space) {
    if (
      value?.playbackContext?.contentPlaybackContext &&
      !value.playbackContext.contentPlaybackContext.isInlinePlaybackNoAd
    ) {
      const copy = origParse(origStringify(value));
      copy.playbackContext.contentPlaybackContext.isInlinePlaybackNoAd = true;
      return origStringify.call(this, copy, replacer, space);
    }
    return origStringify.call(this, value, replacer, space);
  };
}

export function patchYttvJson() {
  if (typeof window === 'undefined') return;
  if (window.JSON) {
    window.JSON.parse = JSON.parse;
    window.JSON.stringify = JSON.stringify;
  }
  if (window._yttv) {
    for (const key in window._yttv) {
      if (window._yttv[key]?.JSON?.parse) {
        window._yttv[key].JSON.parse = JSON.parse;
      }
    }
  }
}
patchYttvJson();
