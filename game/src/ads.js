// ---------- ads: rewarded "watch an ad to keep going" ----------
// Providers:
//  - 'adsense': Google H5 Games Ads (Ad Placement API). Used when the bundle was built with ADS_CLIENT=ca-pub-…
//    (ADS_TEST=1 builds ask Google for test ads). beforeReward only fires when an ad is actually available.
//  - 'dev':     a fake 3 s ad, on localhost and in the debug view, so the flow can be played and tested.
//  - 'none':    no ads configured: the revive button never shows.
const CLIENT = __ADS_CLIENT__, TEST = __ADS_TEST__;
const local = ['localhost', '127.0.0.1', ''].includes(location.hostname);
const provider = CLIENT ? 'adsense' : local || location.hash === '#debug' ? 'dev' : 'none';

let ready = false;
function initAds() {
  if (provider !== 'adsense' || ready) return;
  ready = true;
  const s = document.createElement('script');
  s.async = true; s.crossOrigin = 'anonymous';
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(CLIENT)}`;
  s.dataset.adClient = CLIENT;
  if (TEST) s.dataset.adbreakTest = 'on';
  document.head.appendChild(s);
  window.adsbygoogle = window.adsbygoogle || [];
  window.adBreak = window.adConfig = o => window.adsbygoogle.push(o);
  window.adConfig({ preloadAdBreaks: 'on', sound: 'on' });
}

// Ask for a rewarded ad. cb.available(show) is called when one can be shown (call show() when the player opts in),
// cb.unavailable() when there is none; after showing: cb.rewarded() or cb.dismissed(). cb.pause/resume wrap the ad.
function offerReward(cb) {
  if (provider === 'none') { cb.unavailable(); return; }
  if (provider === 'dev') { cb.available(() => fakeAd(cb)); return; }
  let offered = false;
  window.adBreak({
    type: 'reward', name: 'revive',
    beforeAd: () => cb.pause && cb.pause(),
    afterAd: () => cb.resume && cb.resume(),
    beforeReward: showAdFn => { offered = true; cb.available(showAdFn); },
    adViewed: () => cb.rewarded(),
    adDismissed: () => cb.dismissed && cb.dismissed(),
    adBreakDone: info => { if (!offered) cb.unavailable(info && info.breakStatus); },
  });
}

// dev stand-in for a rewarded ad: full-screen overlay with a countdown, can be skipped (= dismissed)
function fakeAd(cb) {
  if (cb.pause) cb.pause();
  const el = document.createElement('div');
  el.id = 'fakeAd';
  el.innerHTML = '<b>Ad (test)</b><span>3</span><button type="button">Close (no reward)</button>';
  document.body.appendChild(el);
  let n = 3, done = false;
  const finish = ok => { if (done) return; done = true; clearInterval(iv); el.remove(); if (cb.resume) cb.resume(); if (ok) cb.rewarded(); else if (cb.dismissed) cb.dismissed(); };
  const iv = setInterval(() => { n--; el.querySelector('span').textContent = String(n); if (n <= 0) finish(true); }, 1000);
  el.querySelector('button').onclick = () => finish(false);
}

export { initAds, offerReward, provider as adProvider };
