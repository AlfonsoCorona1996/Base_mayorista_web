const { chromium } = require('playwright');
async function start() {
  return chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: [
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--no-proxy-server',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
}
async function context(b) {
  return b.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
}
async function page(ctx, slow = false) {
  let p = await ctx.newPage(),
    cdp = await ctx.newCDPSession(p);
  p.cdp = cdp;
  p.on('pageerror', (e) => console.error('pageerror', e.message.slice(0, 160)));
  p.on('console', (m) => {
    if (!m.text().includes('Failed to load resource') && m.type() === 'error')
      console.error('err', m.text().slice(0, 140));
  });
  if (slow) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 75,
      downloadThroughput: 750000,
      uploadThroughput: 250000,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await p.addInitScript(() => {
    window.res = {};
    new MutationObserver(() => {
      if (!res.use && document.querySelector('.kpi-grid a.kpi-card'))
        res.use = Math.round(performance.now());
    }).observe(document, { subtree: true, childList: true });
  });
  return p;
}
function url(i, ms) {
  return 'http://127.0.0.1:' + (9200 + i) + '/main/dashboard?perf=1&ms=' + ms;
}
module.exports = { start, context, page, url };
