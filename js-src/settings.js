import { ALLOWED_SPEEDS, configRead } from './config.js';
import resolveCommand from './resolveCommand.js';
import { getStoreState, getDiagnostics } from './feedStore.js';
import { showModal, buttonItem, overlayPanelItemListRenderer } from './ytUI.js';

function getSettingsTree() {
  const store = getStoreState();
  const diag = getDiagnostics();
  const curQuality = configRead('preferredVideoQuality');
  const curMax = configRead('maxResolution');
  const curCodec = configRead('videoPreferredCodec');
  const curSpeed = configRead('videoSpeed');

  return [
    {
      name: 'Playback',
      subtitle: `Max ${curMax}p • Preferred ${curQuality} • Speed ${curSpeed}x`,
      icon: 'VIDEO_QUALITY',
      value: null,
      menuId: 'tz-playback',
      menuHeader: { title: 'Playback', subtitle: '1080p Full HD hardware-first configuration' },
      options: [
        {
          name: 'Preferred Quality',
          subtitle: `Current: ${curQuality}`,
          icon: 'VIDEO_QUALITY',
          value: null,
          menuId: 'tz-pref-quality',
          options: ['1080p', '720p', '480p', '360p', 'auto'].map((q) => ({
            name: q === 'auto' ? 'Auto (up to Max Resolution)' : q,
            key: 'preferredVideoQuality',
            value: q
          }))
        },
        {
          name: 'Maximum Resolution',
          subtitle: `Current: ${curMax}p (1440p/4K/8K disabled)`,
          icon: 'TUNE',
          value: null,
          menuId: 'tz-max-res',
          options: [1080, 720, 480].map((r) => ({
            name: `${r}p Max`,
            key: 'maxResolution',
            value: r
          }))
        },
        {
          name: 'Playback Speed',
          subtitle: `Current: ${curSpeed}x`,
          icon: 'SPEEDOMETER',
          value: null,
          menuId: 'tz-speed',
          options: ALLOWED_SPEEDS.map((s) => ({
            name: `${s}x`,
            key: 'videoSpeed',
            value: s
          }))
        },
        {
          name: 'Codec Preference',
          subtitle: `Current: ${curCodec.toUpperCase()} (Hardware prioritized)`,
          icon: 'SETTINGS',
          value: null,
          menuId: 'tz-codec',
          options: [
            { name: 'Auto (Hardware First)', key: 'videoPreferredCodec', value: 'auto' },
            { name: 'VP9', key: 'videoPreferredCodec', value: 'vp9' },
            { name: 'H.264 (AVC1)', key: 'videoPreferredCodec', value: 'avc1' },
            { name: 'AV1', key: 'videoPreferredCodec', value: 'av01' }
          ]
        },
        { name: 'Ad Blocker', icon: 'DOLLAR_SIGN', value: 'enableAdBlock' },
        { name: 'Hide End-Screen Cards', icon: 'EYE_OFF', value: 'enableHideEndScreenCards' }
      ]
    },
    {
      name: 'SponsorBlock',
      subtitle: 'Auto-skip sponsors, intros, outros & highlights',
      icon: 'MONEY_HAND',
      value: null,
      menuId: 'tz-sb',
      menuHeader: { title: 'SponsorBlock', subtitle: 'https://sponsor.ajay.app/' },
      options: [
        { name: 'Enable SponsorBlock', icon: 'MONEY_HAND', value: 'enableSponsorBlock' },
        { name: 'Show Skip Toasts', icon: 'INFO', value: 'enableSponsorBlockToasts' },
        { name: 'Highlight Skip Button', icon: 'SKIP_NEXT', value: 'enableSponsorBlockHighlight' },
        {
          name: 'Auto-Skip Categories',
          icon: 'SETTINGS',
          value: null,
          menuId: 'tz-sb-cats',
          options: [
            { name: 'Sponsor', value: 'enableSponsorBlockSponsor' },
            { name: 'Intro', value: 'enableSponsorBlockIntro' },
            { name: 'Outro', value: 'enableSponsorBlockOutro' },
            { name: 'Interaction Reminder', value: 'enableSponsorBlockInteraction' },
            { name: 'Self-Promotion', value: 'enableSponsorBlockSelfPromo' },
            { name: 'Preview / Recap', value: 'enableSponsorBlockPreview' },
            { name: 'Tangent / Filler', value: 'enableSponsorBlockFiller' },
            { name: 'Non-Music Part', value: 'enableSponsorBlockMusicOfftopic' }
          ]
        },
        {
          name: 'Manual Skip (Prompt Only)',
          icon: 'DOLLAR_SIGN',
          value: null,
          arrayToEdit: 'sponsorBlockManualSkips',
          menuId: 'tz-sb-manual',
          options: [
            { name: 'Sponsor', value: 'sponsor' },
            { name: 'Intro', value: 'intro' },
            { name: 'Outro', value: 'outro' },
            { name: 'Interaction Reminder', value: 'interaction' },
            { name: 'Self-Promotion', value: 'selfpromo' },
            { name: 'Preview / Recap', value: 'preview' },
            { name: 'Tangent / Filler', value: 'filler' },
            { name: 'Non-Music Part', value: 'music_offtopic' }
          ]
        }
      ]
    },
    {
      name: 'My Feed',
      subtitle: `${store.channels.length} channels • ${store.groups.length} groups`,
      icon: 'SUBSCRIPTIONS',
      value: null,
      action: { customAction: { action: 'OPEN_MYFEED_SETTINGS_MODAL' } }
    },
    {
      name: 'Storage & Performance',
      subtitle: `Cache: ${diag.appCacheMb ?? 0} MB + ${diag.feedCacheKb ?? 0} KB • RAM free: ${diag.availRamMb ?? '?'} / ${diag.totalRamMb ?? '?'} MB`,
      icon: 'TUNE',
      value: null,
      menuId: 'tz-perf',
      menuHeader: { title: 'Storage & Performance' },
      options: [
        {
          name: `Current Cache Usage: ${diag.appCacheMb ?? 0} MB HTTP + ${diag.feedCacheKb ?? 0} KB Feed`,
          subtitle: 'Feed cache clears cleanly without affecting login or subscriptions',
          icon: 'INFO',
          value: null,
          action: { customAction: { action: 'NOOP' } }
        },
        {
          name: 'Clear Cache Now',
          subtitle: 'Preserves Google login, subscriptions, groups, backups & settings',
          icon: 'DELETE',
          value: null,
          action: { customAction: { action: 'CLEAR_TZ_CACHE' } }
        },
        {
          name: `Device: ${diag.model || 'Android TV'} (${diag.abi || 'arm'})`,
          subtitle: `Android ${diag.androidVersion || ''} • Free RAM ${diag.availRamMb ?? '?'} MB / ${diag.totalRamMb ?? '?'} MB`,
          icon: 'TV',
          value: null,
          action: { customAction: { action: 'NOOP' } }
        },
        { name: 'Low-RAM UI Mode (Disable Animations)', icon: 'TUNE', value: 'lowRamUi' },
        {
          name: 'Customize Sidebar',
          icon: 'VIEW_LIST',
          value: null,
          action: { customAction: { action: 'SHOW_GUIDE_SETTINGS' } }
        }
      ]
    },
    {
      name: 'About',
      subtitle: 'TZ-Tube Lite v1.4.6 • Open-Source Licences',
      icon: 'INFO',
      value: null,
      menuId: 'tz-about',
      menuHeader: { title: 'About TZ-Tube Lite', subtitle: 'Lightweight Android TV YouTube Client' },
      options: [
        { name: 'TZ-Tube Lite Version: 1.4.6 (com.tztube.lite)', icon: 'INFO', value: null, action: { customAction: { action: 'NOOP' } } },
        { name: 'Base: TizenTube Cobalt v2.0.3 (Cobalt 27.lts.10 / Chromium 138.0.7204.311)', icon: 'INFO', value: null, action: { customAction: { action: 'NOOP' } } },
        { name: 'Licences: Combined APK/JS (GPL-3.0-only), TizenTube (GPL-3.0-only), TizenTubeCobalt & Cobalt (Apache-2.0), Chromium (BSD-3-Clause), NewPipe format (GPL-3.0-or-later), SponsorBlock (LGPL-3.0). Full texts in APK assets/.', icon: 'INFO', value: null, action: { customAction: { action: 'NOOP' } } }
      ]
    }
  ];
}

export default function modernUI(update = false, parameters = {}) {
  const tree = getSettingsTree();
  const items = tree.map((opt) => {
    const val = opt.value ? configRead(opt.value) : null;
    const cmds = val !== null
      ? [
          { setClientSettingEndpoint: { settingDatas: [{ clientSettingEnum: { item: opt.value }, boolValue: !val }] } },
          { customAction: { action: 'SETTINGS_UPDATE', parameters: { selectedIndex: parameters?.selectedIndex || 0 } } }
        ]
      : [opt.action || { customAction: { action: 'OPTIONS_SHOW', parameters: opt } }];
    return buttonItem(
      { title: opt.name, subtitle: opt.subtitle },
      {
        icon: opt.icon || 'SETTINGS',
        secondaryIcon: val === null ? 'CHEVRON_RIGHT' : val ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK'
      },
      cmds
    );
  });

  showModal(
    { title: 'TZ-Tube Lite Settings', subtitle: 'Optimised for 1 GB RAM Full HD Android TV' },
    overlayPanelItemListRenderer(items, parameters?.selectedIndex || 0),
    'tz-settings-main',
    update
  );
}

export function optionShow(option, update = false) {
  const items = [];
  for (let i = 0; i < (option.options || []).length; i++) {
    const opt = option.options[i];
    if (opt.action) {
      const cmds = Array.isArray(opt.action) ? opt.action : [opt.action];
      items.push(buttonItem({ title: opt.name, subtitle: opt.subtitle }, { icon: opt.icon || 'CHEVRON_RIGHT' }, cmds));
      continue;
    }
    if (opt.options) {
      items.push(
        buttonItem(
          { title: opt.name, subtitle: opt.subtitle },
          { icon: opt.icon || 'CHEVRON_RIGHT', secondaryIcon: 'CHEVRON_RIGHT' },
          [{ customAction: { action: 'OPTIONS_SHOW', parameters: { ...opt, update: false } } }]
        )
      );
      continue;
    }

    let isChecked = false;
    let nextEndpoint;
    if (option.arrayToEdit) {
      const arr = configRead(option.arrayToEdit);
      isChecked = arr.includes(opt.value);
      nextEndpoint = {
        setClientSettingEndpoint: {
          settingDatas: [{ clientSettingEnum: { item: option.arrayToEdit }, arrayValue: opt.value }]
        }
      };
    } else if (opt.key) {
      isChecked = configRead(opt.key) === opt.value;
      nextEndpoint = {
        setClientSettingEndpoint: {
          settingDatas: [{ clientSettingEnum: { item: opt.key }, [typeof opt.value === 'number' ? 'intValue' : 'stringValue']: opt.value }]
        }
      };
    } else {
      isChecked = !!configRead(opt.value);
      nextEndpoint = {
        setClientSettingEndpoint: {
          settingDatas: [{ clientSettingEnum: { item: opt.value }, boolValue: !isChecked }]
        }
      };
    }

    items.push(
      buttonItem(
        { title: opt.name, subtitle: opt.subtitle },
        { icon: opt.icon || 'CHECK', secondaryIcon: isChecked ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK' },
        [
          nextEndpoint,
          ...(opt.key === 'videoSpeed' ? [{ customAction: { action: 'SET_PLAYER_SPEED', parameters: opt.value } }] : []),
          { customAction: { action: 'OPTIONS_SHOW', parameters: { ...option, update: true, selectedIndex: i } } }
        ]
      )
    );
  }

  showModal(
    option.menuHeader || { title: option.name, subtitle: option.subtitle },
    overlayPanelItemListRenderer(items, option.selectedIndex || 0),
    option.menuId || 'tz-settings-sub',
    update
  );
}
