const fs = require('fs');
const path = require('path');

const smaliDir = process.argv[2];
const isTablet = process.argv.includes('--tablet');
if (!smaliDir) {
  console.error('Usage: node patch-smali.js <smali2-dir> [--tablet]');
  process.exit(1);
}

function edit(rel, fn) {
  const p = path.join(smaliDir, rel);
  const txt = fs.readFileSync(p, 'utf8');
  const next = fn(txt, p);
  if (next === txt) {
    throw new Error('Expected smali patch did not match in ' + rel);
  }
  fs.writeFileSync(p, next);
  console.log('Patched', rel);
}

// 1. BaseStarboardBridge: expose mAppContext + disable auto-updater installAppFromURL
edit('dev/cobalt/coat/BaseStarboardBridge.smali', (t) => {
  let out = t.replace(
    '.field private final mAppContext:Landroid/content/Context;',
    '.field protected final mAppContext:Landroid/content/Context;'
  );
  out = out.replace(
    /\.method protected installAppFromURL\(Ljava\/lang\/String;\)Z[\s\S]*?\.end method/,
    `.method protected installAppFromURL(Ljava/lang/String;)Z
    .registers 3
    .param p1, "url"    # Ljava/lang/String;

    const/4 v0, 0x0
    return v0
.end method`
  );
  return out;
});

// 2. StarboardBridge: attach TizenTubeLiteObserver in setWebContents
edit('dev/cobalt/coat/StarboardBridge.smali', (t) => {
  if (!t.includes('mLiteObserver')) {
    t = t.replace(
      '.field private final mCobaltMediaSession:Ldev/cobalt/coat/CobaltMediaSession;',
      '.field private final mCobaltMediaSession:Ldev/cobalt/coat/CobaltMediaSession;\n\n.field private mLiteObserver:Ldev/cobalt/coat/TizenTubeLiteObserver;'
    );
  }
  return t.replace(
    /\.method public setWebContents\(Lorg\/chromium\/content_public\/browser\/WebContents;\)V[\s\S]*?\.end method/,
    `.method public setWebContents(Lorg/chromium/content_public/browser/WebContents;)V
    .registers 4
    .param p1, "webContents"    # Lorg/chromium/content_public/browser/WebContents;

    iget-object v0, p0, Ldev/cobalt/coat/StarboardBridge;->mCobaltMediaSession:Ldev/cobalt/coat/CobaltMediaSession;
    invoke-virtual {v0, p1}, Ldev/cobalt/coat/CobaltMediaSession;->setWebContents(Lorg/chromium/content_public/browser/WebContents;)V

    iget-object v0, p0, Ldev/cobalt/coat/StarboardBridge;->mVolumeStateReceiver:Ldev/cobalt/coat/VolumeStateReceiver;
    invoke-virtual {v0, p1}, Ldev/cobalt/coat/VolumeStateReceiver;->setWebContents(Lorg/chromium/content_public/browser/WebContents;)V

    iget-object v0, p0, Ldev/cobalt/coat/StarboardBridge;->mLiteObserver:Ldev/cobalt/coat/TizenTubeLiteObserver;
    if-eqz v0, :cond_14
    const/4 v1, 0x0
    invoke-virtual {v0, v1}, Ldev/cobalt/coat/TizenTubeLiteObserver;->observe(Lorg/chromium/content_public/browser/WebContents;)V

    :cond_14
    if-eqz p1, :cond_21
    new-instance v0, Ldev/cobalt/coat/TizenTubeLiteObserver;
    iget-object v1, p0, Ldev/cobalt/coat/BaseStarboardBridge;->mAppContext:Landroid/content/Context;
    invoke-direct {v0, p1, v1}, Ldev/cobalt/coat/TizenTubeLiteObserver;-><init>(Lorg/chromium/content_public/browser/WebContents;Landroid/content/Context;)V
    iput-object v0, p0, Ldev/cobalt/coat/StarboardBridge;->mLiteObserver:Ldev/cobalt/coat/TizenTubeLiteObserver;

    :cond_21
    return-void
.end method`
  );
});

// 3. CommandLineOverrideHelper: 1 GB RAM tuning (preserving Voice Search!)
edit('dev/cobalt/coat/CommandLineOverrideHelper.smali', (t) => {
  let out = t.replace(
    /const-string v1, "--num-raster-threads=2"\s+invoke-interface \{v0, v1\}, Ljava\/util\/List;->add\(Ljava\/lang\/Object;\)Z/,
    `const-string v1, "--num-raster-threads=1"
    invoke-interface {v0, v1}, Ljava/util/List;->add(Ljava/lang/Object;)Z
    const-string v1, "--enable-low-end-device-mode"
    invoke-interface {v0, v1}, Ljava/util/List;->add(Ljava/lang/Object;)Z
    const-string v1, "--disable-notifications"
    invoke-interface {v0, v1}, Ljava/util/List;->add(Ljava/lang/Object;)Z`
  );
  out = out.replace(
    /const-string v1, "LogJsConsoleMessages"\s+invoke-virtual \{v0, v1\}, Ljava\/util\/StringJoiner;->add\(Ljava\/lang\/CharSequence;\)Ljava\/util\/StringJoiner;\s*/g,
    ''
  );
  out = out.replace('LimitImageDecodeCacheSize:mb/24', 'LimitImageDecodeCacheSize:mb/12');
  out = out.replace(
    /const-string v1, "--no-concurrent-marking"\s+invoke-virtual \{v0, v1\}, Ljava\/util\/StringJoiner;->add\(Ljava\/lang\/CharSequence;\)Ljava\/util\/StringJoiner;/,
    `const-string v1, "--no-concurrent-marking"
    invoke-virtual {v0, v1}, Ljava/util/StringJoiner;->add(Ljava/lang/CharSequence;)Ljava/util/StringJoiner;
    const-string v1, "--optimize-for-size"
    invoke-virtual {v0, v1}, Ljava/util/StringJoiner;->add(Ljava/lang/CharSequence;)Ljava/util/StringJoiner;
    const-string v1, "--max-old-space-size=160"
    invoke-virtual {v0, v1}, Ljava/util/StringJoiner;->add(Ljava/lang/CharSequence;)Ljava/util/StringJoiner;`
  );
  return out;
});

// 4. CobaltActivity: keep DIAL casting enabled, disable MediaCodec debug dump
// (TzTubeBridge is registered exclusively in TizenTubeLiteObserver with explicit YouTube origin allowlist)
edit('dev/cobalt/coat/CobaltActivity.smali', (t) => {
  return t.replace(/invoke-static \{\}, Ldev\/cobalt\/media\/MediaCodecCapabilitiesLogger;->dumpAllDecoders\(\)V\s*/g, '');
});

// 5. DIALServer: identify casting target as "TZ-Tube Lite"
edit('dev/cobalt/dial/DIALServer.smali', (t) => {
  return t
    .replace('"TizenTube ("', '"TZ-Tube Lite ("')
    .replace('"TizenTube"', '"TZ-Tube Lite"');
});

// 6. AdvertisingId: disable GMS AdId lookup & background executor
edit('dev/cobalt/coat/AdvertisingId.smali', (t) => {
  let out = t.replace(
    /invoke-static \{\}, Ljava\/util\/concurrent\/Executors;->newSingleThreadExecutor\(\)Ljava\/util\/concurrent\/ExecutorService;\s+move-result-object v0\s+iput-object v0, p0, Ldev\/cobalt\/coat\/AdvertisingId;->mSingleThreadExecutor:Ljava\/util\/concurrent\/ExecutorService;[\s\S]*?invoke-virtual \{p0\}, Ldev\/cobalt\/coat\/AdvertisingId;->refresh\(\)V/,
    `const/4 v0, 0x0
    iput-object v0, p0, Ldev/cobalt/coat/AdvertisingId;->mSingleThreadExecutor:Ljava/util/concurrent/ExecutorService;
    iput-object v0, p0, Ldev/cobalt/coat/AdvertisingId;->mAdvertisingIdInfo:Lcom/google/android/gms/ads/identifier/AdvertisingIdClient$Info;`
  );
  out = out.replace(/\.method public refresh\(\)V[\s\S]*?\.end method/, '.method public refresh()V\n    .registers 1\n    return-void\n.end method');
  out = out.replace(/\.method public shutdown\(\)V[\s\S]*?\.end method/, '.method public shutdown()V\n    .registers 1\n    return-void\n.end method');
  return out;
});

// 7. ResourceOverlay: cap Cobalt video buffer budget at 24 MB & disable 360 spherical overhead
edit('dev/cobalt/coat/ResourceOverlay.smali', (t) => {
  let out = t.replace(
    /\.method public getMaxVideoBufferBudget\(\)I[\s\S]*?\.end method/,
    `.method public getMaxVideoBufferBudget()I
    .registers 2

    const/16 v0, 0x18
    return v0
.end method`
  );
  out = out.replace(
    /\.method public getSupportsSphericalVideos\(\)Z[\s\S]*?\.end method/,
    `.method public getSupportsSphericalVideos()Z
    .registers 2

    const/4 v0, 0x0
    return v0
.end method`
  );
  return out;
});

// 8. MediaCodecUtil: prioritize hardware decoders & omit redundant software video decoders
edit('dev/cobalt/media/MediaCodecUtil.smali', (t) => {
  return t.replace(
    /(check-cast v2, \[Ldev\/cobalt\/media\/MediaCodecUtil\$CodecCapabilityInfo;\s+)(return-object v2)/,
    `$1invoke-static {v2}, Ldev/cobalt/media/MediaCodecPolicy;->filterAndPrioritize([Ldev/cobalt/media/MediaCodecUtil$CodecCapabilityInfo;)[Ldev/cobalt/media/MediaCodecUtil$CodecCapabilityInfo;
    move-result-object v2

    $2`
  );
});

// 9. Tablet Touch Edition only (--tablet): attach TabletTouchOverlay + dispatchTouchEvent hook
if (isTablet) {
  edit('dev/cobalt/coat/CobaltActivity.smali', (t) => {
    let out = t.replace(
      /(\.method protected onCreate\(Landroid\/os\/Bundle;\)V[\s\S]*?)(\s+return-void\s+\.end method)/,
      `$1\n\n    invoke-static {p0}, Ldev/cobalt/coat/TabletTouchOverlay;->attach(Ldev/cobalt/coat/CobaltActivity;)V$2`
    );
    if (!out.includes('dispatchTouchEvent(Landroid/view/MotionEvent;)Z')) {
      out += `\n.method public dispatchTouchEvent(Landroid/view/MotionEvent;)Z
    .registers 3
    .param p1, "ev"    # Landroid/view/MotionEvent;

    invoke-static {p0, p1}, Ldev/cobalt/coat/TabletTouchOverlay;->onActivityTouch(Ldev/cobalt/coat/CobaltActivity;Landroid/view/MotionEvent;)Z
    move-result v0
    if-eqz v0, :cond_super
    const/4 v0, 0x1
    return v0

    :cond_super
    invoke-super {p0, p1}, Ldev/cobalt/coat/BaseCobaltActivity;->dispatchTouchEvent(Landroid/view/MotionEvent;)Z
    move-result v0
    return v0
.end method\n`;
    }
    return out;
  });
}
