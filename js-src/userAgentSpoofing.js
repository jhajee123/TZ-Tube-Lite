const PROFILES = [
  'Mozilla/5.0 (Linux armeabi-v7a; Android 14) Cobalt/25.lts.30.1034958-gold (unlike Gecko) v8/8.8.278.17-jit gles Starboard/15, Google_ATV_sabrina_2020/UTTC.250917.004 (google, Chromecast) com.google.android.youtube.tv/5.30.301',
  'Mozilla/5.0 (Linux armeabi-v7a; Android 12) Cobalt/25.lts.30.1034958-gold (unlike Gecko) v8/8.8.278.17-jit gles Starboard/15, TCL_ATV_merak_2023/STT2.221228.001 (TCL, Smart TV Pro) com.google.android.youtube.tv/5.30.301',
  'Mozilla/5.0 (Linux armeabi-v7a; Android 7.1.2) Cobalt/25.lts.30.1034958-gold (unlike Gecko) v8/8.8.278.17-jit gles Starboard/15, Amazon_ATV_mt8695_0/NS6294 (Amazon, AFTMM) com.google.android.youtube.tv/5.30.301'
];

let spoofed = false;
function checkSpoof() {
  if (spoofed) return true;
  if (document.querySelector('.content-container') && window.h5vcc?.tizentube?.SetUserAgent) {
    spoofed = true;
    let ua = localStorage.getItem('userAgent');
    if (!ua) {
      ua = PROFILES[Math.floor(Math.random() * PROFILES.length)];
      localStorage.setItem('userAgent', ua);
    }
    window.h5vcc.tizentube.SetUserAgent(ua);
    location.reload();
    return true;
  }
  return false;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', checkSpoof, { once: true });
} else {
  checkSpoof();
}

let tries = 0;
const timer = setInterval(() => {
  tries++;
  if (checkSpoof() || tries >= 20) clearInterval(timer);
}, 300);
