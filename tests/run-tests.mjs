import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Minimal DOM/browser shim for testing pure logic modules in Node
globalThis.window = {
  localStorage: (() => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k)
    };
  })(),
  JSON,
  addEventListener: () => {}
};
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};
globalThis.Response = class Response {};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const { ALLOWED_SPEEDS, configRead, configWrite } = await import('../js-src/config.js');
const { selectTargetQuality } = await import('../js-src/qualityEnforcer.js');
const {
  isShortItem,
  stripAnimatedPreviewsFromItem,
  filterStreamingFormats,
  filterItems,
  transformJson
} = await import('../js-src/adblock.js');
const {
  parseChannelTabItems,
  parseRelativeTimeToSec,
  parseDurationToSec,
  getDateBucketLabel
} = await import('../js-src/feedExtractor.js');
const { encodeQrMatrix, renderQrSvg } = await import('../js-src/qr.js');
const {
  captureInnerTubeRequest,
  inspectAccountResponse,
  getProfileKey,
  getRestrictionStatus
} = await import('../js-src/profileManager.js');
const { MyFeedSession, getNextEligibleFeedVideo } = await import('../js-src/feedExtractor.js');
const { filterAndPairSpeedActions } = await import('../js-src/ytUI.js');
const { extractAssignedFunctions } = await import('../js-src/astScan.js');
const { hasChannel, invalidateFeedStoreCache } = await import('../js-src/feedStore.js');
const { applyPlayerActionPatches, refreshPlayerActionsUI } = await import('../js-src/customUI.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS:', name);
}

// 1. Config & Allowed Speeds
test('Allowed speeds strictly restricted to 0.75x..2x', () => {
  assert.deepEqual(ALLOWED_SPEEDS, [0.75, 1, 1.25, 1.5, 2]);
  configWrite('videoSpeed', 3);
  assert.equal(configRead('videoSpeed'), 1);
  configWrite('videoSpeed', 1.25);
  assert.equal(configRead('videoSpeed'), 1.25);
  configWrite('maxResolution', 2160);
  assert.equal(configRead('maxResolution'), 1080);
});

// 2. Quality Enforcer
test('selectTargetQuality caps at 1080p and falls back cleanly', () => {
  const formats = [
    { quality: 'hd2160', qualityLabel: '2160p' },
    { quality: 'hd1440', qualityLabel: '1440p' },
    { quality: 'hd1080', qualityLabel: '1080p60' },
    { quality: 'hd720', qualityLabel: '720p' },
    { quality: 'large', qualityLabel: '480p' }
  ];
  assert.equal(selectTargetQuality(formats, '1080p', 1080).quality, 'hd1080');
  assert.equal(selectTargetQuality(formats, 'auto', 1080).quality, 'hd1080');
  assert.equal(selectTargetQuality(formats, '1440p', 1080).quality, 'hd1080');

  const no1080 = [
    { quality: 'hd720', qualityLabel: '720p' },
    { quality: 'large', qualityLabel: '480p' }
  ];
  assert.equal(selectTargetQuality(no1080, '1080p', 1080).quality, 'hd720');
});

// 3. Shorts Classification (NEVER solely by duration)
test('isShortItem identifies Shorts by metadata and spares short regular videos', () => {
  assert.equal(isShortItem({ lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_SHORT' } }), true);
  assert.equal(isShortItem({ tileRenderer: { tvhtml5ShelfRendererType: 'TVHTML5_TILE_RENDERER_TYPE_SHORTS' } }), true);
  assert.equal(isShortItem({ tileRenderer: { onSelectCommand: { reelWatchEndpoint: { videoId: 'abc' } } } }), true);
  assert.equal(isShortItem({ shortsLockupViewModel: {} }), true);
  assert.equal(
    isShortItem({
      tileRenderer: {
        header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style: 'SHORTS' } }] } }
      }
    }),
    true
  );

  // Regular 25-second trailer (not a Short!)
  assert.equal(
    isShortItem({
      lockupViewModel: {
        contentId: 'reg25s',
        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
        rendererContext: { commandContext: { onTap: { innertubeCommand: { commandMetadata: { webCommandMetadata: { url: '/watch?v=reg25s' } } } } } }
      }
    }),
    false
  );
});

// 4. Animated Previews Stripping
test('stripAnimatedPreviewsFromItem removes preview focus playback & moving thumbnails', () => {
  const item = {
    tileRenderer: {
      onSelectCommand: { watchEndpoint: { videoId: 'vid1' } },
      onFocusCommand: { playbackEndpoint: { videoId: 'vid1' } },
      header: {
        tileHeaderRenderer: {
          movingThumbnailDetails: { thumbnails: [{ url: 'x' }] },
          richThumbnail: {}
        }
      }
    }
  };
  stripAnimatedPreviewsFromItem(item);
  assert.equal(item.tileRenderer.onFocusCommand, undefined);
  assert.equal(item.tileRenderer.header.tileHeaderRenderer.movingThumbnailDetails, undefined);
  assert.equal(item.tileRenderer.header.tileHeaderRenderer.richThumbnail, undefined);
  assert.equal(item.tileRenderer.onSelectCommand.watchEndpoint.videoId, 'vid1');
});

// 5. Streaming Formats 1080p Enforcement
test('filterStreamingFormats strips >1080p streams while keeping <=1080p and audio', () => {
  const sd = {
    adaptiveFormats: [
      { itag: 401, mimeType: 'video/mp4; codecs="av01"', height: 2160, width: 3840 },
      { itag: 271, mimeType: 'video/webm; codecs="vp9"', height: 1440, width: 2560 },
      { itag: 248, mimeType: 'video/webm; codecs="vp9"', height: 1080, width: 1920 },
      { itag: 136, mimeType: 'video/mp4; codecs="avc1"', height: 720, width: 1280 },
      { itag: 251, mimeType: 'audio/webm; codecs="opus"' }
    ]
  };
  filterStreamingFormats(sd, 1080, 'auto');
  assert.deepEqual(sd.adaptiveFormats.map((f) => f.itag), [248, 136, 251]);
});

// 6. transformJson Sidebar History & My Feed injection; Shorts, Gaming, Movies & TV, News, Podcasts removal
test('transformJson places My Feed then History (FEtt_history) below Home and removes Shorts, Gaming, Movies & TV, News, Podcasts', () => {
  const guide = transformJson({
    items: [
      {
        guideSectionRenderer: {
          items: [
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Home' }, icon: { iconType: 'WHAT_TO_WATCH' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Shorts' }, icon: { iconType: 'TAB_SHORTS' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEshorts' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Gaming' }, icon: { iconType: 'GAMING' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEtopics_gaming' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Movies & TV' }, icon: { iconType: 'MOVIES' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEstorefront' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'News' }, icon: { iconType: 'NEWS' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEtopics_news' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Podcasts' }, icon: { iconType: 'PODCASTS' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEpodcasts' } } } },
            { guideEntryRenderer: { formattedTitle: { simpleText: 'Subscriptions' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEsubscriptions' } } } }
          ]
        }
      },
      {
        guideSectionRenderer: {
          items: [
            { guideEntryRenderer: { formattedTitle: { simpleText: 'History' }, icon: { iconType: 'HISTORY' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEhistory' } } } }
          ]
        }
      }
    ]
  });
  const ids = guide.items[0].guideSectionRenderer.items.map((x) => x.guideEntryRenderer.navigationEndpoint.browseEndpoint.browseId);
  assert.deepEqual(ids, ['FEwhat_to_watch', 'FEtt_myfeed', 'FEtt_history', 'FEsubscriptions']);

  const settingsRes = transformJson({
    title: { runs: [{ text: 'Settings' }] },
    items: [
      {
        settingCategoryCollectionRenderer: {
          categoryId: 'SETTING_CAT_YOUTUBEPREMIUM',
          items: [
            { settingActionRenderer: { title: { runs: [{ text: 'Get YouTube Premium' }] }, itemId: 'GET_YOUTUBE_PREMIUM' } },
            { settingActionRenderer: { title: { runs: [{ text: 'Purchases and memberships' }] }, itemId: 'PURCHASES_AND_MEMBERSHIPS' } }
          ]
        }
      },
      {
        settingCategoryCollectionRenderer: {
          categoryId: 'SETTING_CAT_GENERAL',
          items: [
            { settingBooleanRenderer: { title: { runs: [{ text: 'Auto-play next video' }] }, itemId: 'AUTONAV' } },
            { settingActionRenderer: { title: { runs: [{ text: 'Restricted mode' }] }, itemId: 'RESTRICTED_MODE' } }
          ]
        }
      }
    ]
  });
  const flatSettingTitles = settingsRes.items.flatMap((c) =>
    (c.settingCategoryCollectionRenderer?.items || []).map((it) => Object.values(it)[0]?.title?.runs?.[0]?.text)
  );
  assert.deepEqual(flatSettingTitles, ['TZ-Tube Lite', 'Auto-play next video', 'Restricted mode']);
});

// 7. InnerTube Channel Tab Parsing & Pagination
test('parseChannelTabItems extracts Videos, Live, Continuation, and skips Shorts', () => {
  const anchor = Date.UTC(2026, 11, 15, 12, 0, 0);
  const raw = [
    {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'vidA',
            contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
            metadata: {
              lockupMetadataViewModel: {
                title: { content: 'Regular Video 25s' },
                metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: '10K views' } }, { text: { content: '2 hours ago' } }] }] } }
              }
            },
            contentImage: {
              thumbnailViewModel: {
                overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: '0:25', badgeStyle: 'DEFAULT' } }] } }]
              }
            }
          }
        }
      }
    },
    {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'shortB',
            contentType: 'LOCKUP_CONTENT_TYPE_SHORT',
            metadata: { lockupMetadataViewModel: { title: { content: 'Short Clip' } } }
          }
        }
      }
    },
    {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'liveC',
            contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
            metadata: { lockupMetadataViewModel: { title: { content: 'Live Keynote' }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: '1.2K watching' } }] }] } } } },
            contentImage: {
              thumbnailViewModel: {
                overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: 'LIVE', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' } }] } }]
              }
            }
          }
        }
      }
    },
    { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'CONT_NEXT_1' } } } }
  ];
  const parsed = parseChannelTabItems(raw, 'UC123', 'TestChan', anchor);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].id, 'vidA');
  assert.equal(parsed.items[0].durationSec, 25);
  assert.equal(parsed.items[1].id, 'liveC');
  assert.equal(parsed.items[1].isLive, true);
  assert.equal(parsed.continuation, 'CONT_NEXT_1');
  assert.equal(parseDurationToSec('1:02:03'), 3723);
  assert.equal(getDateBucketLabel(Math.floor(anchor / 1000) - 3600, anchor), 'Today');
  assert.equal(getDateBucketLabel(Math.floor(anchor / 1000) - 90000, anchor), 'Yesterday');
  assert.ok(parseRelativeTimeToSec('3 days ago', anchor) < Math.floor(anchor / 1000));
});

// 8. QR Code SVG Generator
test('QR code generator renders valid matrix and SVG for Wi-Fi pairing URL', () => {
  const url = 'http://192.168.1.42:18492/?t=0123456789abcdef0123456789abcdef';
  const mat = encodeQrMatrix(url);
  assert.ok(mat.length >= 29 && mat.length === mat[0].length);
  const svg = renderQrSvg(url, 176);
  assert.ok(svg.startsWith('<svg ') && svg.includes('<path d="M'));
});

// 9. Source-level security & bloat exclusion checks (no build artifacts required)
test('JS sources exclude DeArrow, jsDelivr remote fetch, auto-updater, and innerHTML/outerHTML', () => {
  const jsDir = path.join(root, 'js-src');
  const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 18, 'Expected modular JS files in js-src/');
  for (const f of jsFiles) {
    const src = fs.readFileSync(path.join(jsDir, f), 'utf8');
    assert.equal(src.toLowerCase().includes('dearrow'), false, `DeArrow must not exist in ${f}`);
    assert.equal(src.includes('jsdelivr'), false, `jsDelivr remote fetch must not exist in ${f}`);
    assert.equal(src.includes('InstallAppFromURL'), false, `Auto-updater must not exist in ${f}`);
    assert.equal(/\.(innerHTML|outerHTML)\s*=/.test(src), false, `${f} must never assign innerHTML/outerHTML (YouTube TV TrustedHTML CSP)`);
  }
});

// 10. Sidebar reloadGuide uses ytlrActionRouter reloadGuideAction
const { reloadGuide, toggleSidebarItem } = await import('../js-src/sidebar.js');
test('Sidebar reloadGuide dispatches reloadGuideAction via ytlrActionRouter', () => {
  const executed = [];
  class FakeCommand {
    constructor(name) { this.actionName = name; }
  }
  const router = {
    exec(cmd) {
      // Simulate ytlrActionRouter method body
      if ('ytlrActionRouter') executed.push(cmd.actionName);
    }
  };
  window._yttv = {
    ActionCommand: FakeCommand,
    RouterModule: {
      toString: () => 'ytlrActionRouter',
      getInstance: () => router
    }
  };
  // Force exec to look like prototype method
  Object.setPrototypeOf(router, {
    exec(cmd) {
      /* ytlrActionRouter */
      executed.push(cmd.actionName);
    }
  });
  delete router.exec;

  assert.equal(reloadGuide(), true);
  assert.deepEqual(executed, ['reloadGuideAction']);

  toggleSidebarItem('FEexplore');
  assert.ok(executed.length === 2 && executed[1] === 'reloadGuideAction');
  delete window._yttv;
});

// 10b. resolveCommand ignores decoy prototype methods and routes TZ_SETTINGS_SHOW -> showModal cleanly
const { default: resolveCommandFn, patchResolveCommand } = await import('../js-src/resolveCommand.js');
test('resolveCommand ignores decoy prototype helpers and opens Settings modal cleanly', () => {
  const decoyCalls = [];
  const realCalls = [];
  class DecoyHelper {
    runSomething() {
      /* commandExecutorCommand */
      decoyCalls.push('decoy');
    }
  }
  const realService = {
    instance: {
      resolveCommand(cmd) {
        realCalls.push(cmd);
        return true;
      }
    }
  };
  window._yttv = { DecoyHelper, realService };
  assert.equal(patchResolveCommand(), 1);
  // Trigger Settings action as dispatched by YouTube TV Settings button
  const handled = window._yttv.realService.instance.resolveCommand({
    customAction: { action: 'TZ_SETTINGS_SHOW', parameters: [] }
  });
  assert.equal(handled, true);
  assert.equal(decoyCalls.length, 0, 'Decoy prototype method must never be hijacked or called');
  assert.ok(realCalls.some((c) => c?.openPopupAction?.uniqueId === 'tz-settings-main'), 'TZ_SETTINGS_SHOW must open tz-settings-main via real resolveCommand');
  assert.equal(resolveCommandFn({ openPopupAction: { uniqueId: 'test' } }), true);
  delete window._yttv;
});

// 10. First-run My Feed with 0 channels never enters loading state & offers both setup actions
await (async () => {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attrs = {};
      this.children = [];
      this.listeners = {};
      this.className = '';
      this.style = {};
      this._text = '';
      this.value = '';
      this.offsetParent = {};
      this.scrollTop = 0;
      this.clientHeight = 720;
      this.scrollHeight = 720;
      this.classList = {
        _set: new Set(),
        add: (c) => this.classList._set.add(c),
        remove: (c) => this.classList._set.delete(c),
        contains: (c) => this.classList._set.has(c)
      };
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'value') this.value = String(v);
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    appendChild(c) { if (c) { c.parentNode = this; this.children.push(c); } return c; }
    get firstChild() { return this.children[0] || null; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
      }
    }
    set innerHTML(_v) { throw new Error('TrustedHTML CSP: innerHTML assignment forbidden'); }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    click() { (this.listeners.click || []).forEach((fn) => fn({ target: this })); }
    focus() {}
    scrollIntoView() {}
    closest() { return null; }
    _all() {
      const out = [];
      const walk = (n) => { for (const c of n.children || []) { out.push(c); walk(c); } };
      walk(this);
      return out;
    }
    querySelectorAll(sel) {
      return this._all().filter((n) => {
        if (sel === '[data-tz-focus]') return n.hasAttribute('data-tz-focus');
        if (sel === '.tz-focused') return n.classList.contains('tz-focused');
        return false;
      });
    }
    querySelector(sel) {
      if (sel.startsWith('[') && sel.endsWith(']')) {
        const attr = sel.slice(1, -1);
        return this._all().find((n) => n.hasAttribute(attr)) || null;
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        return this._all().find((n) => n.className.split(/\s+/).includes(cls)) || null;
      }
      return null;
    }
  }

  const fakeHead = new FakeEl('head');
  const fakeBody = new FakeEl('body');
  const fakeNonceStyle = new FakeEl('style');
  fakeNonceStyle.nonce = 'yt-csp-nonce-123';
  fakeNonceStyle.setAttribute('nonce', 'yt-csp-nonce-123');
  fakeHead.appendChild(fakeNonceStyle);
  globalThis.document = {
    head: fakeHead,
    body: fakeBody,
    activeElement: null,
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
    createTextNode: (t) => ({ textContent: String(t), children: [] }),
    getElementById: (id) => [...fakeHead.children, ...fakeBody.children].find((n) => n.id === id) || null,
    querySelector: (sel) => (sel.includes('nonce') ? fakeNonceStyle : null),
    addEventListener: () => {}
  };
  window.removeEventListener = () => {};

  const dbChannels = [];
  const dbGroups = [];
  const capturedModals = [];
  const origSetTimeout = globalThis.setTimeout;
  window.tzBridge = {
    getStateJson: () => JSON.stringify({ channels: dbChannels, groups: dbGroups }),
    hasChannel: (id) => dbChannels.some((c) => c.id === id),
    addChannel: (id, name) => {
      const m = String(id).match(/(UC[A-Za-z0-9_-]{20,26})/);
      const cid = m ? m[1] : String(id || '');
      if (!cid || dbChannels.some((c) => c.id === cid)) return false;
      dbChannels.push({ id: cid, name: name || cid, url: `https://www.youtube.com/channel/${cid}`, groups: [] });
      return true;
    },
    removeChannel: (id) => {
      const idx = dbChannels.findIndex((c) => c.id === id);
      if (idx >= 0) dbChannels.splice(idx, 1);
      return idx >= 0;
    },
    setChannelGroups: (cid, csv) => {
      const ch = dbChannels.find((c) => c.id === cid);
      if (ch) ch.groups = String(csv || '').split(',').map((s) => s.trim()).filter(Boolean);
    },
    getCachedFeedJson: () => '{}',
    putCachedFeed: () => {},
    getWatchStatesJson: () => '{}',
    listBackupsJson: () => '[]',
    startWifiTransfer: () => JSON.stringify({ running: true, url: 'http://192.168.1.50:41234/?token=abc', expiresInSec: 300 }),
    getWifiTransferStatusJson: () => JSON.stringify({ running: true, url: 'http://192.168.1.50:41234/?token=abc', expiresInSec: 300 }),
    stopWifiTransfer: () => {},
    promptText: () => true,
    pollPromptResult: () => 'submitted:UCBJycsmduvYEL83R_U4JriQ',
    showQrDialog: () => true,
    dismissQrDialog: () => {},
    dismissPrompt: () => {}
  };
  window._yttv = {
    svc: {
      instance: {
        resolveCommand: (cmd) => {
          capturedModals.push(cmd);
          return true;
        }
      }
    }
  };
  window.ytcfg = null;

  const emptySession = new MyFeedSession([]);
  assert.equal(emptySession.loadFromCache().isStale, false, '0-channel session must never be marked stale');

  // Verify My Feed sidebar entry doesn't leak Home's commandMetadata
  const guide = transformJson({
    items: [
      {
        guideSectionRenderer: {
          items: [
            {
              guideEntryRenderer: {
                formattedTitle: { simpleText: 'Home' },
                icon: { iconType: 'WHAT_TO_WATCH' },
                navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/home_leak' } }, browseEndpoint: { browseId: 'FEwhat_to_watch' } }
              }
            }
          ]
        }
      }
    ]
  });
  const ids = guide.items[0].guideSectionRenderer.items.map((x) => x.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId);
  assert.deepEqual(ids, ['FEwhat_to_watch', 'FEtt_myfeed', 'FEtt_history']);
  const hist = guide.items[0].guideSectionRenderer.items[2];
  assert.equal(hist.guideEntryRenderer.icon.iconType, 'SEARCH_HISTORY', 'History must use valid TV iconType SEARCH_HISTORY');
  const mf = guide.items[0].guideSectionRenderer.items.find((x) => x.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId === 'FEtt_myfeed');
  assert.ok(mf, 'My Feed sidebar entry must exist');
  assert.equal(mf.guideEntryRenderer.navigationEndpoint.commandMetadata, undefined, 'My Feed must not inherit Home commandMetadata');

  // Verify FEtt_history alias resolves cleanly without trapping sidebar focus
  const { handleMyFeedBrowseRequest, handleHistoryBrowseRequest } = await import('../js-src/feedExtractor.js');
  const histFallbackRes = await handleHistoryBrowseRequest();
  assert.ok(histFallbackRes.contents.tvBrowseRenderer, 'History alias must return valid tvBrowseRenderer');
  const firstRunRes = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  const firstRunShelves = firstRunRes.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
  assert.equal(firstRunShelves.length, 1);
  assert.ok(firstRunShelves[0].shelfRenderer.headerRenderer.shelfHeaderRenderer.avatarLockup.avatarLockupRenderer.title.simpleText.includes('0 channels'));
  const firstRunTiles = firstRunShelves[0].shelfRenderer.content.horizontalListRenderer.items.map((x) => x.tileRenderer);
  assert.equal(firstRunTiles[0].metadata.tileMetadataRenderer.title.simpleText, 'Import NewPipe Subscriptions');
  assert.equal(firstRunTiles[1].metadata.tileMetadataRenderer.title.simpleText, 'Add Channel Manually');
  assert.equal(JSON.stringify(firstRunRes).includes('Loading recent videos'), false);

  // Verify My Feed Settings & Add Channel run inside native showModal (no DOM corner overlay)
  const { handleMyFeedModalAction, shutdownWifiSyncSession } = await import('../js-src/myFeedModal.js');
  assert.equal(handleMyFeedModalAction('OPEN_MYFEED_SETTINGS_MODAL'), true);
  assert.ok(capturedModals.some((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-menu'), 'My Feed settings must open in YouTube TV native showModal');

  // Verify Add Channel prompt + selection adds UCBJycsmduvYEL83R_U4JriQ (@mkbhd) before any import
  handleMyFeedModalAction('ADD_CHANNEL_PROMPT');
  await new Promise((r) => origSetTimeout(r, 220));
  assert.ok(capturedModals.some((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-search'), 'Search results must open inside showModal');
  handleMyFeedModalAction('MF_TOGGLE_SEARCH_CHANNEL', { id: 'UCBJycsmduvYEL83R_U4JriQ', name: '@mkbhd', selectedIndex: 0, fromFeed: true });
  assert.equal(dbChannels.length, 1);
  assert.equal(dbChannels[0].id, 'UCBJycsmduvYEL83R_U4JriQ');

  // Verify Manage Channels, Channel Detail & Manage Groups open cleanly without channelGroups TypeError
  assert.equal(handleMyFeedModalAction('MF_SHOW_CHANNELS', { resetFilter: true }), true);
  assert.ok(capturedModals.some((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-channels'), 'Manage Channels must open inside native showModal');
  assert.equal(handleMyFeedModalAction('MF_CHANNEL_DETAIL', { channelId: 'UCBJycsmduvYEL83R_U4JriQ' }), true);
  assert.ok(capturedModals.some((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-channel-detail'), 'Channel Detail must open inside native showModal');
  assert.equal(handleMyFeedModalAction('MF_SHOW_GROUPS'), true);
  assert.ok(capturedModals.some((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-groups'), 'Manage Groups must open inside native showModal');

  // Verify Manage Channels & Group Assign paginate in <=6 rows per page so tablets never clip beyond item 5
  const savedChannels = [...dbChannels];
  const savedGroups = [...dbGroups];
  dbGroups.push({ id: 'grp_test_bulk', name: 'BulkTest', color: '#3ea6ff' });
  for (let i = 1; i <= 10; i++) {
    dbChannels.push({ id: `UC_page_${String(i).padStart(16, '0')}`, name: `Chan ${String(i).padStart(2, '0')}`, groups: [] });
  }
  const beforeLen = capturedModals.length;
  handleMyFeedModalAction('MF_SHOW_CHANNELS', { resetFilter: true });
  const p0Items = capturedModals[capturedModals.length - 1].openPopupAction.popup.overlaySectionRenderer.overlay.overlayTwoPanelRenderer.actionPanel.overlayPanelRenderer.content.overlayPanelItemListRenderer.items;
  assert.ok(p0Items.length <= 6, `Manage Channels Page 0 must stay <=6 rows for tablet touchscreens, got ${p0Items.length}`);
  assert.ok(p0Items.some((x) => x.compactLinkRenderer?.title?.simpleText?.startsWith('Next Page ->')), 'Manage Channels Page 0 must expose Next Page button');
  handleMyFeedModalAction('MF_SHOW_CHANNELS', { update: true, page: 1 });
  const p1Items = capturedModals[capturedModals.length - 1].openPopupAction.popup.overlaySectionRenderer.overlay.overlayTwoPanelRenderer.actionPanel.overlayPanelRenderer.content.overlayPanelItemListRenderer.items;
  assert.ok(p1Items.length <= 6, `Manage Channels Page 1 must stay <=6 rows, got ${p1Items.length}`);
  assert.ok(p1Items.some((x) => x.compactLinkRenderer?.title?.simpleText?.startsWith('<- Prev Page')), 'Manage Channels Page 1 must expose Prev Page button');

  handleMyFeedModalAction('MF_GROUP_ASSIGN_CHANNELS', { groupId: 'grp_test_bulk', resetFilter: true, page: 0 });
  const gaItems = capturedModals[capturedModals.length - 1].openPopupAction.popup.overlaySectionRenderer.overlay.overlayTwoPanelRenderer.actionPanel.overlayPanelRenderer.content.overlayPanelItemListRenderer.items;
  assert.ok(gaItems.length <= 6, `Group Assign Page 0 must stay <=6 rows, got ${gaItems.length}`);
  handleMyFeedModalAction('MF_TOGGLE_GROUP_MEMBER', { groupId: 'grp_test_bulk', channelId: 'UC_page_0000000000000005', selectedIndex: 2 });
  assert.ok(dbChannels.find((c) => c.id === 'UC_page_0000000000000005')?.groups?.includes('grp_test_bulk'), 'MF_TOGGLE_GROUP_MEMBER must toggle channel group');
  dbChannels.length = 0;
  dbChannels.push(...savedChannels);
  dbGroups.length = 0;
  dbGroups.push(...savedGroups);
  assert.ok(beforeLen > 0);

  // Verify populated native tvBrowseRenderer + horizontalListContinuation pagination
  const nowTs = Math.floor(Date.now() / 1000);
  window.tzBridge.getCachedFeedJson = () => JSON.stringify({
    UCBJycsmduvYEL83R_U4JriQ: {
      fetchedAt: Date.now(),
      payload: {
        items: Array.from({ length: 24 }, (_, idx) => ({
          id: `vid_${idx}`,
          cid: 'UCBJycsmduvYEL83R_U4JriQ',
          author: 'Marques Brownlee',
          title: `MKBHD Video ${idx}`,
          publishedTs: nowTs - idx * 3600,
          durationText: '12:34',
          durationSec: 754,
          isLive: false
        })),
        videosDone: true,
        liveDone: true
      }
    }
  });
  const populatedRes = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  const nav = populatedRes.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer;
  assert.ok(nav && Array.isArray(nav.sections), 'Populated My Feed must render native tvSecondaryNavRenderer layout');
  const allTab = nav.sections[0].tvSecondaryNavSectionRenderer.tabs[0].tabRenderer;
  assert.equal(allTab.title, 'All');
  assert.equal(allTab.selected, true);
  const videoTiles = allTab.content.tvSurfaceContentRenderer.content.gridRenderer.items.filter((t) => t.tileRenderer?.onSelectCommand?.watchEndpoint);
  assert.equal(videoTiles.length, 20, 'All tab must show 20 chronological videos in gridRenderer');

  // Verify sparse backfill across 2 channels and default All -> Groups -> Manage & Sync tabs
  const { parseRelativeTimeToSec } = await import('../js-src/feedExtractor.js');
  assert.ok(parseRelativeTimeToSec('13h ago') > 0 && parseRelativeTimeToSec('2d ago') > 0, 'Must parse compact TV relative timestamps');
  dbChannels.push({ id: 'UC_second_chan_000000001', name: 'Ajeet Bharti', groups: [] });
  window.tzBridge.getCachedFeedJson = () => JSON.stringify({
    UCBJycsmduvYEL83R_U4JriQ: {
      fetchedAt: Date.now(),
      payload: {
        items: [
          { id: 'mk_new', cid: 'UCBJycsmduvYEL83R_U4JriQ', author: 'Marques Brownlee', title: 'Recent 1', publishedTs: nowTs - 3600, durationText: '10:00', durationSec: 600, isLive: false },
          ...Array.from({ length: 12 }, (_, idx) => ({
            id: `mk_old_${idx}`, cid: 'UCBJycsmduvYEL83R_U4JriQ', author: 'Marques Brownlee', title: `Old MKBHD ${idx}`, publishedTs: nowTs - (10 + idx) * 86400, durationText: '10:00', durationSec: 600, isLive: false
          }))
        ],
        videosDone: true,
        liveDone: true
      }
    },
    UC_second_chan_000000001: {
      fetchedAt: Date.now(),
      payload: {
        items: Array.from({ length: 10 }, (_, idx) => ({
          id: `ch2_old_${idx}`, cid: 'UC_second_chan_000000001', author: 'Ajeet Bharti', title: `Ajeet Old ${idx}`, publishedTs: nowTs - (9 + idx) * 86400, durationText: '08:00', durationSec: 480, isLive: false
        })),
        videosDone: true,
        liveDone: true
      }
    }
  });
  const sparseRes = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  const sparseNav = sparseRes.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer;
  const sparseTabs = sparseNav.sections[0].tvSecondaryNavSectionRenderer.tabs;
  const sparseVideos = sparseTabs[0].tabRenderer.content.tvSurfaceContentRenderer.content.gridRenderer.items.filter((t) => t.tileRenderer?.onSelectCommand?.watchEndpoint);
  assert.equal(sparseVideos.length, 20, '2 channels with 1 recent video must backfill All grid to 20 videos cleanly');
  assert.ok(sparseVideos.some((t) => t.tileRenderer.onSelectCommand.watchEndpoint.videoId.startsWith('ch2_old_')), 'Must include second channel older uploads');

  // Verify default FEtt_myfeed response populates All + Groups -> A-Z -> Channels -> Manage & Sync inside sections[0].tabs (with lazy TZMF_TAB for unselected channels)
  dbGroups.push(
    { id: 'grp_tech', name: 'Tech', color: '#3ea6ff' },
    { id: 'grp_pol', name: 'Political', color: '#2ba640' }
  );
  dbChannels[0].groups = ['grp_tech'];
  dbChannels[1].groups = ['grp_pol'];
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  const multiTabRes = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
  else delete globalThis.navigator;
  const multiSections = multiTabRes.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections;
  assert.equal(multiSections.length, 1, 'YtlrTvSecondaryNavRenderer uses sections[0]');
  const allRenderedTabs = multiSections[0].tvSecondaryNavSectionRenderer.tabs.map((t) => t.tabRenderer);
  assert.deepEqual(
    allRenderedTabs.map((t) => t.title),
    ['All', 'Tech', 'Political', 'Refresh', 'A-Z', '@mkbhd', 'Ajeet Bharti', '', 'Manage & Sync'],
    'My Feed tabs must follow exact order: All -> Groups -> Refresh -> A-Z -> Channels -> Manage & Sync'
  );
  const techTab = allRenderedTabs.find((t) => t.title === 'Tech');
  const polTab = allRenderedTabs.find((t) => t.title === 'Political');
  const refreshTab = allRenderedTabs.find((t) => t.title === 'Refresh');
  const ajeetAzTab = allRenderedTabs.find((t) => t.title === 'Ajeet Bharti');
  const manageTab = allRenderedTabs.find((t) => t.title === 'Manage & Sync');
  assert.ok(techTab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items?.length >= 10, 'Tech group tab must have inline content on initial load');
  assert.ok(polTab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items?.length >= 10, 'Political group tab must have inline content on initial load');
  assert.ok(refreshTab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items?.some((x) => x.tileRenderer?.metadata?.tileMetadataRenderer?.title?.simpleText === 'Refresh My Feed'), 'Refresh tab below groups must expose Refresh My Feed tile');
  assert.equal(ajeetAzTab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items?.length, 10, 'A-Z channel tab must have inline grid items ready on focus');
  assert.ok(manageTab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items?.length >= 4, 'Manage & Sync tab must have inline action tiles');

  // Verify endless A-Z channel scroll works past initial 12 items even with 55 channels and duplicate initial page
  const savedCh2 = [...dbChannels];
  const prevCacheFn = window.tzBridge.getCachedFeedJson;
  const mock55 = Array.from({ length: 55 }, (_, idx) => ({
    id: `UC_bulk_${String(idx).padStart(16, '0')}`,
    name: `Bulk Channel ${String(idx).padStart(2, '0')}`,
    groups: []
  }));
  dbChannels.length = 0;
  dbChannels.push(...mock55);
  window.tzBridge.getCachedFeedJson = () => {
    const out = {};
    for (let i = 0; i < mock55.length; i++) {
      out[mock55[i].id] = {
        fetchedAt: Date.now(),
        payload: {
          items: Array.from({ length: 12 }, (_, k) => ({
            id: `b_${i}_v_${k}`,
            cid: mock55[i].id,
            author: mock55[i].name,
            title: `Chan ${i} Vid ${k}`,
            publishedTs: nowTs - k * 3600,
            durationText: '10:00',
            durationSec: 600,
            isLive: false
          })),
          videosToken: i === 0 ? 'TOK_PAGE_1' : 'TOK_OTHER',
          videosDone: false,
          liveDone: true
        }
      };
    }
    return JSON.stringify(out);
  };
  const origBulkNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  const origBulkFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts?.body || '{}');
    if (body.continuation === 'TOK_PAGE_1') {
      // Simulate page 1 returning only duplicates + next continuation token TOK_PAGE_2
      return {
        ok: true,
        json: async () => ({
          onResponseReceivedActions: [{
            appendContinuationItemsAction: {
              continuationItems: [
                { richItemRenderer: { content: { videoRenderer: { videoId: 'b_0_v_0', title: { simpleText: 'Chan 0 Vid 0' }, publishedTimeText: { simpleText: '1h ago' }, lengthText: { simpleText: '10:00' } } } } },
                { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK_PAGE_2' } } } }
              ]
            }
          }]
        })
      };
    }
    if (body.continuation === 'TOK_PAGE_2') {
      return {
        ok: true,
        json: async () => ({
          onResponseReceivedActions: [{
            appendContinuationItemsAction: {
              continuationItems: Array.from({ length: 20 }, (_, m) => ({
                richItemRenderer: {
                  content: {
                    videoRenderer: {
                      videoId: `b_0_older_${m}`,
                      title: { simpleText: `Chan 0 Older ${m}` },
                      publishedTimeText: { simpleText: `${2 + m} days ago` },
                      lengthText: { simpleText: '11:11' }
                    }
                  }
                }
              })).concat([{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK_PAGE_3' } } } }])
            }
          }]
        })
      };
    }
    return { ok: false };
  };
  const bulkBrowse = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  const ch0Tab = bulkBrowse.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[0].tvSecondaryNavSectionRenderer.tabs.find((t) => t.tabRenderer?.title === 'Bulk Channel 00')?.tabRenderer;
  const ch0Cont = ch0Tab?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.continuations?.[0]?.nextContinuationData?.continuation;
  assert.ok(ch0Cont, 'Channel #0 in 55-channel list must keep its TZMF_NEXT continuation token without eviction');
  const ch0Page2 = await handleMyFeedBrowseRequest({ continuation: ch0Cont });
  const ch0Page2Items = ch0Page2.continuationContents.gridContinuation.items;
  assert.equal(ch0Page2Items.length, 20, 'Scrolling A-Z channel past duplicate page must advance and return 20 older videos');
  assert.ok(ch0Page2.continuationContents.gridContinuation.continuations?.[0]?.nextContinuationData?.continuation, 'Must emit next continuation for endless scroll to day 1');
  globalThis.fetch = origBulkFetch;
  if (origBulkNav) Object.defineProperty(globalThis, 'navigator', origBulkNav);
  else delete globalThis.navigator;
  window.tzBridge.getCachedFeedJson = prevCacheFn;
  dbChannels.length = 0;
  dbChannels.push(...savedCh2);
  dbGroups.length = 0;

  // Verify stale cache returns immediately (0ms) and does not block UI on background refresh
  const staleFetchedAt = Date.now() - (20 * 60 * 1000);
  const prevGetCached = window.tzBridge.getCachedFeedJson;
  window.tzBridge.getCachedFeedJson = () => JSON.stringify({
    UCBJycsmduvYEL83R_U4JriQ: {
      fetchedAt: staleFetchedAt,
      payload: {
        items: [{ id: 'stale_v1', cid: 'UCBJycsmduvYEL83R_U4JriQ', author: 'Marques Brownlee', title: 'Stale Cached Video', publishedTs: nowTs - 3600, durationText: '09:00', durationSec: 540, isLive: false }],
        videosDone: true,
        liveDone: true
      }
    }
  });
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  const origGlobalFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {}); // Hang forever if blocking
  const t0 = Date.now();
  const staleInstantRes = await handleMyFeedBrowseRequest({ browseId: 'FEtt_myfeed' });
  const elapsedMs = Date.now() - t0;
  globalThis.fetch = origGlobalFetch;
  if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
  else delete globalThis.navigator;
  window.tzBridge.getCachedFeedJson = prevGetCached;
  assert.ok(elapsedMs < 300, `Stale cached My Feed must return immediately without blocking (took ${elapsedMs}ms)`);
  const staleAllTab = staleInstantRes.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[0].tvSecondaryNavSectionRenderer.tabs[0].tabRenderer;
  assert.ok(staleAllTab.content.tvSurfaceContentRenderer.content.gridRenderer.items.some((x) => x.tileRenderer?.onSelectCommand?.watchEndpoint?.videoId === 'stale_v1'), 'Stale cached My Feed must still display cached video immediately');

  // Test Import & Sync + exact TzTubeStore preview/merge JSON fields open cleanly in showModal
  window.tzBridge.getWifiTransferStatusJson = () => JSON.stringify({
    running: true,
    url: 'http://192.168.1.50:41234/?t=abc',
    remainingSec: 240,
    pendingPreview: {
      ok: true,
      existingCount: 2,
      importedCount: 50,
      newCount: 49,
      duplicateCount: 1,
      removedInMirrorCount: 1,
      finalMergeCount: 51,
      finalMirrorCount: 50,
      importedGroupsCount: 0
    }
  });
  handleMyFeedModalAction('MF_SHOW_SYNC');
  const syncModal = [...capturedModals].reverse().find((c) => c?.openPopupAction?.uniqueId === 'tz-myfeed-sync');
  assert.ok(syncModal, 'Import & Sync must open inside native showModal');
  const syncStr = JSON.stringify(syncModal);
  assert.equal(syncStr.includes('undefined'), false, 'Import preview modal must never render undefined fields');
  assert.ok(syncStr.includes('Confirm Merge (+49 New Channels)'), 'Merge option must display new channel count');
  assert.ok(syncStr.includes('Confirm Mirror (Replace TV List -> 50)'), 'Mirror option must display finalMirrorCount');
  shutdownWifiSyncSession();

  delete globalThis.document;
  delete window._yttv;
  delete window.tzBridge;
  passed++;
  console.log('PASS: Native tvBrowseRenderer My Feed, showModal Settings/Sync, and @mkbhd channel addition work cleanly');
})();

// 11. Multi-profile isolation & supervised/restricted account detection
test('Profile manager isolates profile keys and detects supervised/restricted accounts', () => {
  window.ytcfg = {
    get: (k) => ({ DATASYNC_ID: 'prof_parent_001', LOGGED_IN: true }[k])
  };
  assert.equal(getProfileKey(), 'prof_parent_001');

  window.ytcfg = {
    get: (k) => ({ DATASYNC_ID: 'prof_kid_002', LOGGED_IN: true, IS_SUPERVISED_ACCOUNT: true }[k])
  };
  assert.equal(getProfileKey(), 'prof_kid_002');
  assert.equal(getRestrictionStatus().supervised, true);

  window.ytcfg = null;
  captureInnerTubeRequest(
    'https://www.youtube.com/youtubei/v1/browse?key=K1',
    { 'X-Goog-PageId': '11223344' },
    JSON.stringify({ context: { client: { clientName: 'TVHTML5' }, user: { lockedSafetyMode: true } } })
  );
  inspectAccountResponse('/youtubei/v1/account/account_menu', { flag: 'FAMILY_LINK' });
  const st = getRestrictionStatus();
  assert.equal(st.restricted, true);
  assert.equal(st.supervised, true);
  assert.equal(getProfileKey(), 'page_11223344');
});

// 11. MyFeedSession chronological ordering, dedupe, 7-day window, & autoplay skip completed
test('MyFeedSession orders newest first, dedupes IDs, and autoplay skips completed videos', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const store = new Map([
    ['vidCompleted', { p: 600, d: 600, c: 1 }],
    ['vidPartial', { p: 120, d: 600, c: 0 }]
  ]);
  window.tzBridge = {
    getWatchStatesJson: () => JSON.stringify(Object.fromEntries(store))
  };

  const session = new MyFeedSession();
  session._upsertVideo({ id: 'vOld', cid: 'UC1', title: '10 Days Ago', publishedTs: nowSec - 10 * 86400, isLive: false });
  session._upsertVideo({ id: 'vidCompleted', cid: 'UC1', title: 'Done Video', publishedTs: nowSec - 3600, isLive: false });
  session._upsertVideo({ id: 'vidPartial', cid: 'UC2', title: 'Half Watched', publishedTs: nowSec - 7200, isLive: false });
  session._upsertVideo({ id: 'vidPartial', cid: 'UC2', title: 'Half Watched Duplicate', publishedTs: nowSec - 7200, isLive: false });
  session._upsertVideo({ id: 'liveNow', cid: 'UC3', title: 'Ongoing Live', publishedTs: nowSec - 1800, isLive: true });

  const recent7d = session.getSortedVideos({ maxAgeSec: 7 * 86400, hideWatched: false });
  assert.deepEqual(recent7d.map((v) => v.id), ['liveNow', 'vidCompleted', 'vidPartial']);

  const hideWatchedList = session.getSortedVideos({ maxAgeSec: 7 * 86400, hideWatched: true });
  assert.deepEqual(hideWatchedList.map((v) => v.id), ['liveNow', 'vidPartial']);

  const unlimitedList = session.getSortedVideos({ maxAgeSec: null, hideWatched: false });
  assert.deepEqual(unlimitedList.map((v) => v.id), ['liveNow', 'vidCompleted', 'vidPartial', 'vOld']);

  window.__tzMyFeedQueue = { active: true, tab: 'all', currentId: 'liveNow', items: recent7d };
  const nextUp = getNextEligibleFeedVideo('liveNow');
  assert.equal(nextUp?.id, 'vidPartial', 'Autoplay must skip completed vidCompleted and pick vidPartial');

  // Verify transformJson rewrites /next autoplay.sets to next My Feed video (never random) & strips Super Thanks
  // Verify WatchNext autoplay rewrite to My Feed + Super Thanks stripping + CC & Speed adjacent + astScan arrow-IIFEs
  window.__tzMyFeedNextFn = getNextEligibleFeedVideo;
  const watchControls = transformJson({
    contents: {
      singleColumnWatchNextResults: {
        autoplay: {
          autoplay: {
            sets: [
              { nextVideoRenderer: { autoplayEndpointRenderer: { endpoint: { watchEndpoint: { videoId: 'RANDOM_YT_VID' } } } } }
            ]
          }
        }
      }
    },
    transportControls: {
      transportControlsRenderer: {
        promotedActions: [
          { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE', button: { buttonRenderer: { text: { simpleText: 'Like' } } } },
          { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS', button: { buttonRenderer: { icon: { iconType: 'CLOSED_CAPTION' } } } },
          { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SUPER_THANKS', button: { buttonRenderer: { icon: { iconType: 'MONEY_HEART' } } } }
        ]
      }
    }
  });
  assert.equal(
    watchControls.contents.singleColumnWatchNextResults.autoplay.autoplay.sets[0].nextVideoRenderer.autoplayEndpointRenderer.endpoint.watchEndpoint.videoId,
    'vidPartial',
    'WatchNext autoplay must be rewritten to next My Feed video'
  );
  assert.ok(window.__tzBlockedAutoplayIds?.has('RANDOM_YT_VID'), 'Random YouTube autoplay ID must be tracked for blocking');
  const promoTypes = watchControls.transportControls.transportControlsRenderer.promotedActions.map((x) => x.type);
  assert.equal(promoTypes.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_SUPER_THANKS'), false, 'Super Thanks must be stripped from promotedActions');

  const paired = filterAndPairSpeedActions(
    [
      { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE', button: { buttonRenderer: { icon: { iconType: 'LIKE' } } } },
      { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_OFFER_BUTTON_LIST', button: { offerButtonListRenderer: { offerButtons: [{ buttonRenderer: { text: { simpleText: 'Thanks' }, icon: { iconType: 'MONEY_HEART' } } }] } } },
      { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS', button: { buttonRenderer: { icon: { iconType: 'CLOSED_CAPTION' } } } },
      { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS', button: { buttonRenderer: { icon: { iconType: 'SETTINGS' } } } }
    ],
    { includeSpeed: true, speed: 1.25 }
  );
  const pairedTypes = paired.map((x) => x.type);
  assert.equal(pairedTypes.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_OFFER_BUTTON_LIST'), false);
  const ccPos = pairedTypes.indexOf('TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS');
  const spdPos = pairedTypes.indexOf('TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED');
  assert.ok(ccPos >= 0 && spdPos === ccPos + 1, `Speed must sit directly beside CC, got ${pairedTypes.join(',')}`);

  const toggleCcPaired = filterAndPairSpeedActions(
    [
      { button: { toggleButtonRenderer: { defaultIcon: { iconType: 'CAPTIONS_OFF' } } } },
      { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS', button: { buttonRenderer: { icon: { iconType: 'SETTINGS' } } } }
    ],
    { includeSpeed: true, speed: 1 }
  );
  assert.equal(toggleCcPaired[1]?.type, 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED', 'Speed must sit directly beside toggleButtonRenderer CC');

  const tcWatch = transformJson({
    transportControls: {
      transportControlsRenderer: {
        engagementActions: [{ type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE', button: { buttonRenderer: { icon: { iconType: 'LIKE' } } } }],
        buttons: [
          { button: { toggleButtonRenderer: { defaultIcon: { iconType: 'CAPTIONS_OFF' } } } },
          { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS', button: { buttonRenderer: { icon: { iconType: 'SETTINGS' } } } }
        ]
      }
    }
  });
  const tcBtnTypes = tcWatch.transportControls.transportControlsRenderer.buttons.map((x) => x.type);
  assert.equal(tcBtnTypes[1], 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED', 'transformJson must also pair Speed next to CC in tc.buttons');
  assert.ok(
    tcWatch.transportControls.transportControlsRenderer.engagementActions.some((x) => x.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_TZ_MYFEED'),
    'transformJson must also add + My Feed into tc.engagementActions'
  );

  // Verify WatchNext fallback ALSO inserts Speed for videos WITHOUT captions
  const tcNoCcWatch = transformJson({
    transportControls: {
      transportControlsRenderer: {
        settingActions: [
          { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS', button: { buttonRenderer: { icon: { iconType: 'SETTINGS' } } } }
        ]
      }
    }
  });
  const tcNoCcTypes = tcNoCcWatch.transportControls.transportControlsRenderer.settingActions.map((x) => x.type);
  assert.deepEqual(
    tcNoCcTypes,
    ['TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED', 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS'],
    'WatchNext fallback must insert Speed before Settings when no captions exist'
  );

  const extracted = extractAssignedFunctions(
    'class X{constructor(a){this.ea=(()=>{return this.props.data.engagementActions;})();this.la=(()=>{return TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS;})();}}'
  );
  assert.equal(extracted.find((f) => f.rhs.includes('props.data.engagementActions'))?.left, 'this.ea');
  assert.equal(extracted.find((f) => f.rhs.includes('TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS'))?.left, 'this.la');

  // Verify JSON.parse never recursively invokes getWatchStatesJson on non-watchNext JSON, and hasChannel caches state
  let watchBridgeCalls = 0;
  let stateBridgeCalls = 0;
  invalidateFeedStoreCache();
  window.tzBridge = {
    getStateJson: () => {
      stateBridgeCalls++;
      return JSON.stringify({ channels: [{ id: 'UC1234567890123456789012', name: 'C' }], groups: [] });
    },
    getWatchStatesJson: () => {
      watchBridgeCalls++;
      return '{"vidDone":{"p":100,"d":100,"c":1}}';
    }
  };
  window.__tzMyFeedQueue = { active: true, tab: 'all', currentId: 'vidDone', items: [{ id: 'vidDone' }, { id: 'vidPartial' }] };
  transformJson({ ok: true, nested: [1, 2, 3] });
  assert.equal(watchBridgeCalls, 0, 'Non-watchNext payloads must not query getWatchStatesJson');
  for (let i = 0; i < 25; i++) hasChannel('UC1234567890123456789012');
  assert.equal(stateBridgeCalls, 1, 'Repeated hasChannel checks must hit in-memory cache (1 bridge call)');

  delete window.__tzMyFeedNextFn;
  delete window.__tzBlockedAutoplayIds;
  delete window.__tzMyFeedQueue;
  delete window.tzBridge;
});

test('customUI prototype & constructor patch shows 1.5x pill beside CC for lexical callers and updates immediately', () => {
  configWrite('enablePatchingVideoPlayer', true);
  configWrite('enableSpeedControlsButton', true);
  configWrite('videoSpeed', 1);

  class FakeKU {
    constructor(props) {
      this.props = props;
      this.state = { hE: props.captionsAvailable, isAdActive: false, selectedIndex: 0 };
      this.el = { isConnected: true };
      this.renders = [];
      this.Z = () => this.props.data.settingActions || [];
      this.la = () => {
        const list = this.Z();
        const hasCc = this.state.hE;
        return list.filter((g) => {
          if (g.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS' && !hasCc) return false;
          if (g.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS') return !this.state.isAdActive;
          return true;
        });
      };
      this.ea = () => (this.props.data.engagementActions || []).slice();
      this.A = () => (this.props.data.promotedActions || []).slice();
    }
    fa() {}
    Da() {}
    K(delta) {
      this.state = Object.assign({}, this.state, delta);
      this.renders.push(this.template());
    }
    template() {
      const rightBtns = this.la().map((entry, idx) => ({
        type: 'BUTTON',
        props: { data: entry.button?.buttonRenderer || entry.button?.toggleButtonRenderer, shape: 6, hb: 'plain', focused: idx === this.state.selectedIndex },
        children: []
      }));
      const engBtns = this.ea().map((entry) => ({
        type: 'BUTTON',
        props: { data: entry.button?.buttonRenderer, shape: 6, hb: 'plain' },
        children: []
      }));
      return {
        type: 'host',
        props: {},
        children: [
          { type: 'div', props: { className: ['clJQEe', 'Meo7z'] }, children: [engBtns] },
          { type: 'div', props: { className: ['clJQEe', 'eJXGSd'] }, children: [rightBtns] }
        ]
      };
    }
  }

  const fakeMappings = new Map([['uhW9oe', { type: 'mapping', value: FakeKU }]]);
  const prevYttv = window._yttv;
  window._yttv = { kU: FakeKU, F: { mappings: fakeMappings } };
  try {
    assert.equal(applyPlayerActionPatches(window._yttv), 1, 'Should patch real kU class shape');
    const baseData = {
      engagementActions: [{ type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE_BUTTON', button: { buttonRenderer: { text: { runs: [{ text: 'Like' }] } } } }],
      settingActions: [
        { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_CAPTIONS', button: { toggleButtonRenderer: { icon: { iconType: 'CAPTIONS' } } } },
        { type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS', button: { buttonRenderer: { icon: { iconType: 'SETTINGS' } } } }
      ]
    };
    const instWithCc = new FakeKU({ data: baseData, captionsAvailable: true });
    instWithCc.fa();
    const v1 = instWithCc.template();
    const eJXGSd1 = v1.children[1].children[0];
    assert.equal(eJXGSd1.length, 3, 'Captions + Speed + Settings = 3 buttons');
    assert.equal(eJXGSd1[0].props.data.icon.iconType, 'CAPTIONS');
    assert.equal(eJXGSd1[1].props.data.text.runs[0].text, '1x');
    assert.equal(eJXGSd1[1].props.shape, 1, 'Speed button must use shape 1 so text is always visible');
    assert.equal(eJXGSd1[1].props.hb, 'tonal');
    assert.equal(eJXGSd1[2].props.data.icon.iconType, 'SETTINGS');

    configWrite('videoSpeed', 1.5);
    refreshPlayerActionsUI();
    const v2 = instWithCc.renders[instWithCc.renders.length - 1];
    const eJXGSd2 = v2.children[1].children[0];
    assert.equal(eJXGSd2.length, 3, 'Must never duplicate Speed button after speed change');
    assert.equal(eJXGSd2[1].props.data.text.runs[0].text, '1.5x');
    assert.equal(eJXGSd2[1].props.shape, 1);

    const instNoCc = new FakeKU({ data: baseData, captionsAvailable: false });
    instNoCc.fa();
    const vNoCc = instNoCc.template();
    const eNoCc = vNoCc.children[1].children[0];
    assert.equal(eNoCc.length, 2, 'No captions -> [1.5x, Settings]');
    assert.equal(eNoCc[0].props.data.text.runs[0].text, '1.5x');
    assert.equal(eNoCc[0].props.shape, 1);
    assert.equal(eNoCc[1].props.data.icon.iconType, 'SETTINGS');
    instWithCc.Da();
    instNoCc.Da();
  } finally {
    window._yttv = prevYttv;
  }
});

console.log(`\nALL ${passed} SOURCE TESTS PASSED!`);
