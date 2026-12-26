import resolveCommand from './resolveCommand.js';

export function showToast(title, subtitle) {
  resolveCommand({
    openPopupAction: {
      popupType: 'TOAST',
      popup: {
        overlayToastRenderer: {
          title: { simpleText: title || '' },
          subtitle: { simpleText: subtitle || '' }
        }
      }
    }
  });
}

export function showModal(header, content, id = 'tz-lite-modal', update = false) {
  const titleObj = typeof header === 'string' ? { title: header, subtitle: '' } : header;
  const headerRenderer = header?.overlayPanelHeaderRenderer || {
    title: { simpleText: titleObj?.title || 'TZ-Tube Lite' }
  };
  if (titleObj?.subtitle) {
    headerRenderer.subtitle = { simpleText: titleObj.subtitle };
  }
  const cmd = {
    openPopupAction: {
      popupType: 'MODAL',
      popup: {
        overlaySectionRenderer: {
          overlay: {
            overlayTwoPanelRenderer: {
              actionPanel: {
                overlayPanelRenderer: {
                  header: { overlayPanelHeaderRenderer: headerRenderer },
                  content
                }
              },
              backButton: {
                buttonRenderer: {
                  accessibilityData: { accessibilityData: { label: 'Back' } },
                  command: { signalAction: { signal: 'POPUP_BACK' } }
                }
              }
            }
          },
          dismissalCommand: { signalAction: { signal: 'POPUP_BACK' } }
        }
      },
      uniqueId: id
    }
  };
  if (update) {
    cmd.openPopupAction.shouldMatchUniqueId = true;
    cmd.openPopupAction.updateAction = true;
  }
  resolveCommand(cmd);
}

export function overlayPanelItemListRenderer(items, selectedIndex = 0) {
  return { overlayPanelItemListRenderer: { items, selectedIndex: Math.max(0, selectedIndex) } };
}

export function buttonItem(title, icon, commands) {
  const b = {
    compactLinkRenderer: {
      serviceEndpoint: {
        commandExecutorCommand: {
          commands: Array.isArray(commands) ? commands : [commands]
        }
      }
    }
  };
  if (title) b.compactLinkRenderer.title = { simpleText: title.title || '' };
  if (title?.subtitle) b.compactLinkRenderer.subtitle = { simpleText: title.subtitle };
  if (icon?.icon) b.compactLinkRenderer.icon = { iconType: icon.icon };
  if (icon?.secondaryIcon) b.compactLinkRenderer.secondaryIcon = { iconType: icon.secondaryIcon };
  return b;
}

export function timelyAction(text, icon, command, triggerTimeMs, timeoutMs) {
  return {
    timelyActionRenderer: {
      actionButtons: [
        {
          buttonRenderer: {
            isDisabled: false,
            text: { runs: [{ text }] },
            icon: { iconType: icon },
            trackingParams: null,
            command
          }
        }
      ],
      triggerTimeMs,
      timeoutMs,
      type: ''
    }
  };
}

export function SettingsCategory(categoryId, items) {
  return {
    settingCategoryCollectionRenderer: {
      items,
      categoryId,
      focused: false,
      trackingParams: 'null'
    }
  };
}

export function SettingActionRenderer(title, itemId, serviceEndpoint, summary, thumbnail) {
  return {
    settingActionRenderer: {
      title: { runs: [{ text: title }] },
      serviceEndpoint,
      summary: { runs: [{ text: summary }] },
      trackingParams: 'null',
      actionLabel: { runs: [{ text: title }] },
      itemId,
      ...(thumbnail ? { thumbnail: { thumbnails: [{ url: thumbnail }] } } : {})
    }
  };
}

export function ButtonRenderer(disabled, text, iconType, command) {
  return {
    isDisabled: !!disabled,
    text: { runs: [{ text }] },
    icon: { iconType },
    command,
    trackingParams: null
  };
}

function readBtnText(br) {
  if (!br) return '';
  return (
    br.text?.simpleText ||
    (Array.isArray(br.text?.runs) ? br.text.runs.map((r) => r?.text || '').join('') : '') ||
    br.defaultText?.simpleText ||
    (Array.isArray(br.defaultText?.runs) ? br.defaultText.runs.map((r) => r?.text || '').join('') : '') ||
    br.toggledText?.simpleText ||
    br.tooltip ||
    br.accessibilityData?.accessibilityData?.label ||
    br.accessibility?.label ||
    ''
  )
    .trim()
    .toLowerCase();
}

export function isSuperThanksAction(item) {
  if (!item || typeof item !== 'object') return false;
  const t = String(item.type || '');
  if (t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_SUPER_THANKS') return true;
  const offer = item.button?.offerButtonListRenderer || item.offerButtonListRenderer;
  if (offer || t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_OFFER_BUTTON_LIST') {
    const rawOffer = offer ? JSON.stringify(offer).toLowerCase() : '';
    if (!offer || rawOffer.includes('thanks') || rawOffer.includes('money_heart') || rawOffer.includes('super_thanks')) {
      return true;
    }
  }
  const br =
    item.button?.buttonRenderer ||
    item.buttonRenderer ||
    item.button?.toggleButtonRenderer ||
    item.toggleButtonRenderer;
  const icon = String(br?.icon?.iconType || br?.defaultIcon?.iconType || '');
  if (icon === 'MONEY_HEART' || icon === 'SUPER_THANKS' || icon === 'THANKS' || icon === 'MONETIZATION_ON') return true;
  const txt = readBtnText(br);
  return txt === 'thanks' || txt === 'super thanks' || txt.includes('super thanks');
}

export function isCaptionsAction(item) {
  if (!item || typeof item !== 'object') return false;
  const t = String(item.type || '');
  if (t.includes('CAPTION') || t.includes('SUBTITLE')) return true;
  const br =
    item.button?.buttonRenderer ||
    item.buttonRenderer ||
    item.button?.toggleButtonRenderer ||
    item.toggleButtonRenderer ||
    item.button?.captionsButtonRenderer ||
    item.captionsButtonRenderer;
  const icon = String(br?.icon?.iconType || br?.defaultIcon?.iconType || br?.toggledIcon?.iconType || '');
  if (icon.includes('CAPTION') || icon.includes('SUBTITLE')) return true;
  const txt = readBtnText(br);
  return txt === 'cc' || txt === 'captions' || txt === 'subtitles' || txt.startsWith('captions') || txt.startsWith('subtitles');
}

export function makeMyFeedActionButton(added = false) {
  return {
    type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_TZ_MYFEED',
    button: {
      buttonRenderer: ButtonRenderer(
        false,
        added ? 'In My Feed' : '+ My Feed',
        'SUBSCRIPTIONS',
        { customAction: { action: 'TOGGLE_CURRENT_CHANNEL_MYFEED' } }
      )
    }
  };
}

export function makeSpeedActionButton(speed = 1) {
  const s = Number(speed) || 1;
  const label = `${s}x`;
  return {
    type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED',
    button: {
      buttonRenderer: {
        ...ButtonRenderer(false, label, 'SPEEDOMETER', {
          customAction: { action: 'TZ_SPEED_SETTINGS_SHOW' }
        }),
        tooltip: `Playback speed (${label})`,
        accessibilityData: { accessibilityData: { label: `Playback speed ${label}` } }
      }
    }
  };
}

export function filterAndPairSpeedActions(list, { includeSpeed = false, speed = 1, myFeedButton = null } = {}) {
  if (!Array.isArray(list)) return list;
  const out = [];
  let thanksIdx = -1;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const t = String(item.type || '');
    if (
      t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_SHOPPING' ||
      t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_YOUCHAT_BUTTON' ||
      t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPEED' ||
      t === 'TRANSPORT_CONTROLS_BUTTON_TYPE_TZ_MYFEED'
    ) {
      continue;
    }
    if (isSuperThanksAction(item)) {
      if (thanksIdx === -1) thanksIdx = out.length;
      continue;
    }
    out.push(item);
  }
  if (myFeedButton) out.push(myFeedButton);
  if (includeSpeed) {
    const speedBtn = makeSpeedActionButton(speed);
    const ccIdx = out.findIndex(isCaptionsAction);
    if (ccIdx >= 0) {
      out.splice(ccIdx + 1, 0, speedBtn);
    } else if (thanksIdx >= 0) {
      out.splice(Math.min(thanksIdx, out.length), 0, speedBtn);
    } else {
      const settingsIdx = out.findIndex((i) => i?.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS');
      if (settingsIdx >= 0) out.splice(settingsIdx, 0, speedBtn);
      else out.push(speedBtn);
    }
  }
  return out;
}
