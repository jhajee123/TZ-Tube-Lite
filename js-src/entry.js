(function () {
  if (!location.hostname.endsWith('youtube.com')) return;
  if (window.__tzLiteLoaded) return;
  window.__tzLiteLoaded = true;

  require('./userAgentSpoofing.js');
  require('./profileManager.js');
  require('./feedStore.js');
  require('./feedExtractor.js');
  require('./adblock.js');
  require('./sponsorblock.js');
  require('./qualityEnforcer.js');
  require('./speedControl.js');
  require('./captionPersist.js');
  require('./customUI.js');
  require('./ui.js');
})();
