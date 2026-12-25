const { start, context, page, url } = require('./base.cjs');
const assert = require('node:assert/strict');
const all = (pages, fn) => Promise.all(pages.map(fn));
const heap = async (p) => {
  await p.cdp.send('HeapProfiler.collectGarbage');
  return Math.round((await p.cdp.send('Runtime.getHeapUsage')).usedSize / 104857.6) / 10;
};
async function run(browser, version, n, slow = false) {
  const ctx = await context(browser);
  try {
    const tabs = await all(Array(n).fill(0), async () => {
      const p = await page(ctx, slow);
      p.setDefaultTimeout(25000);
      p.count = { search: 0, listen: 0, reload: 0, crash: 0, errors: 0 };
      p.on('request', (r) => {
        if (r.url().includes('/__lab/bm-history?')) p.count.search++;
        if (r.url().includes('Listen/channel') && r.method() === 'POST') p.count.listen++;
        if (r.isNavigationRequest() && r.frame() === p.mainFrame()) p.count.reload++;
      });
      p.on('crash', () => p.count.crash++);
      p.on('pageerror', () => p.count.errors++);
      return p;
    });
    const dash = await all(tabs, async (p) => {
      await p.goto(url(version, 50));
      await p.waitForFunction(() => res.use);
      return p.evaluate(() => res.use);
    });

    await all(tabs, async (p) => {
      await p.evaluate(() => go('/main/pedidos/p0'));
      await p.locator('#productos .btn.primary').first().click();
      p.input = p.locator('.product-search input').first();
      await p.input.waitFor();
    });
    const before = await all(tabs, heap);
    const startPosts = tabs.map((p) => p.count.listen);
    const query = async (p, q) => {
      const t = Date.now();
      await p.input.fill(q);
      await p.waitForFunction(
        (code) => document.querySelector('.bm-code')?.textContent.includes(code),
        q === 'MK00381' ? 'MK-00381' : 'MX-',
      );
      const elapsed = Date.now() - t;
      if (await p.getByText(/Historial no disponible/).count()) {
        console.error(JSON.stringify({ version, n, slow, dash, q, elapsed, fallbackUnexpected: true }));
        throw new Error('Respaldo inesperado al consultar el historial');
      }
      assert.equal(await p.locator('.bm-match').count(), q === 'MK00381' ? 1 : 20);
      return elapsed;
    };
    const first = await all(tabs, (p) => query(p, 'Abrigo'));
    const warm = await all(tabs, heap);
    const cycles = [];
    for (let i = 0; i < (slow ? 1 : 3); i++) {
      for (const q of ['MK00381', 'Abrigo']) cycles.push(await all(tabs, (p) => query(p, q)));
    }
    const after = await all(tabs, heap);
    const posts = tabs.reduce((a, p, i) => a + p.count.listen - startPosts[i], 0);
    console.log(
      JSON.stringify({
        version,
        n,
        slow,
        dash,
        first,
        before,
        warm,
        cycles,
        after,
        posts,
        counts: tabs.map((p) => p.count),
      }),
    );
    for (const p of tabs) {
      assert.equal(p.count.search, 1 + cycles.length);
      assert.equal(p.count.reload, 1);
      assert.equal(p.count.errors + p.count.crash, 0);
    }
    if (n === 2 && !slow) {
      const p = tabs[0],
        pattern = '**/__lab/bm-history*';
      await p.route(pattern, (r) => r.abort('connectionfailed'));
      const t = Date.now();
      await p.input.fill('Blusa');
      await p
        .getByText(/Historial no disponible/)
        .first()
        .waitFor();
      await p.locator('.bm-match').first().waitFor();
      const fallback = Date.now() - t;
      await p.unroute(pattern);
      const recovery = await query(p, 'MK00381');
      const other = await query(tabs[1], 'MK00381');
      console.log(JSON.stringify({ version, fallback, recovery, other }));
    }
  } finally {
    await ctx.close();
  }
}
(async () => {
  const b = await start();
  try {
    for (const n of process.argv.includes('--slow-only') ? [-2] : [1, 2, 4, -2]) {
      const versions = process.argv.includes('--candidate-only') ? [1] : (n === 1 || n === 4 ? [0, 1] : [1, 0]);
      for (const version of versions) {
        try {
          await run(b, version, Math.abs(n), n < 0);
        } catch (e) {
          console.error(version, n, e.message);
          process.exitCode = 1;
        }
      }
    }
  } finally {
    await b.close();
  }
})();
