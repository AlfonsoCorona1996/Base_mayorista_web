const { start, context, page, url } = require('./base.cjs');
const assert = require('node:assert/strict');
async function verify() {
  const browser = await start();
  try {
    const ctx = await context(browser);
    const tabs = [];
    for (let i = 0; i < 2; i++) {
      const p = await page(ctx);
      tabs.push(p);
      p.posts = 0;
      p.on('request', (r) => {
        if (r.method() === 'POST' && r.url().includes('Listen/channel')) p.posts++;
      });
      await p.goto(url(0, 50));
      await p.waitForFunction(() => res.use);
      await p.evaluate(() => go('/main/pedidos/p0'));
      await p.locator('#productos .btn.primary').first().click();
      await p.locator('.product-search input').first().fill('Abrigo');
      await p.locator('.bm-code').first().waitFor();
    }
    const active = tabs.filter((p) => p.posts > 0);
    assert.equal(active.length, 1);
    const survivor = tabs.find((p) => p !== active[0]);
    const then = Date.now();
    await active[0].close();
    await survivor.locator('.product-search input').first().fill('MK00381');
    await survivor
      .getByText(/SKU MK-00381/)
      .first()
      .waitFor({ timeout: 15000 });
    assert.ok(survivor.posts > 0);
    console.log(JSON.stringify({ handoverMs: Date.now() - then, posts: survivor.posts }));
  } finally {
    await browser.close();
  }
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
