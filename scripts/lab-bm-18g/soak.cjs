const { start, context, page, url } = require('../lab-bm-18f/base.cjs');
const assert = require('node:assert/strict');
const cycles = Number(process.argv[2] || 200);
assert.ok(Number.isInteger(cycles) && cycles >= 1);

async function verify() {
  const browser = await start();
  try {
    const ctx = await context(browser);
    const tabs = [];
    for (let i = 0; i < 2; i++) {
      const p = await page(ctx);
      tabs.push(p);
      p.search = p.posts = p.errors = p.nav = 0;
      p.on('request', r => {
        if (r.url().includes('/__lab/bm-history?')) p.search++;
        if (r.method() === 'POST' && r.url().includes('Listen/channel')) p.posts++;
        if (r.isNavigationRequest() && r.frame() === p.mainFrame()) p.nav++;
      });
      p.on('pageerror', () => p.errors++);
      await p.goto(url(1, 50));
      await p.waitForFunction(() => res.use);
      await p.evaluate(() => go('/main/pedidos/p0'));
      await p.locator('#productos .btn.primary').first().click();
      p.input = p.locator('.product-search input').first();
    }
    const search = async (p, sku) => {
      await p.input.fill(sku ? 'MK00381' : 'Abrigo');
      await p.waitForFunction(code => document.querySelector('.bm-code')?.textContent.includes(code),
        sku ? 'MK-00381' : 'MX-');
      assert.equal(await p.locator('.bm-match').count(), sku ? 1 : 20);
      assert.equal(await p.getByText(/Historial no disponible/).count(), 0);
    };
    for (let i = 1; i <= cycles; i++) {
      await Promise.all(tabs.map(p => search(p, i % 2 === 0)));
      if (i === 10 || i % 50 === 0 || i === cycles) {
        const heap = await Promise.all(tabs.map(async p => {
          await p.cdp.send('HeapProfiler.collectGarbage');
          return +((await p.cdp.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(2);
        }));
        console.log(JSON.stringify({ i, heap }));
      }
    }
    for (const p of tabs) {
      assert.equal(p.search, cycles);
      assert.equal(p.errors, 0);
      assert.equal(p.nav, 1);
    }
    const owners = tabs.filter(p => p.posts > 0);
    assert.equal(owners.length, 1);
    const survivor = tabs.find(p => p !== owners[0]);
    const t = Date.now();
    await owners[0].close();
    await search(survivor, cycles % 2 === 1);
    const searchMs = Date.now() - t;
    while (!survivor.posts && Date.now() - t < 15000) await survivor.waitForTimeout(100);
    assert.ok(survivor.posts);
    console.log(JSON.stringify({ searchMs, observedListenMs: Date.now() - t }));
  } finally {
    await browser.close();
  }
}
verify().catch(e => { console.error(e); process.exitCode = 1; });
