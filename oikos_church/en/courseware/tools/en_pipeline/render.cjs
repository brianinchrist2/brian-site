const { chromium } = require('/Users/brianw/projects/brian-site/node_modules/playwright');
(async () => {
  const errors = [];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.goto(process.argv[2], { waitUntil: 'networkidle' });
  const title = await page.title();
  const h1 = await page.textContent('h1.chapter-title');
  const bodyLen = (await page.textContent('article.body-text')).trim().length;
  const h3 = await page.locator('article.body-text h3').count();
  const h4 = await page.locator('article.body-text h4').count();
  const active = await page.textContent('.toc-item.active');
  const meta = await page.textContent('.chapter-meta');
  const sidebarN = await page.locator('.toc-item').count();
  console.log(JSON.stringify({ title, h1, bodyLen, h3, h4, active, meta, sidebarN }, null, 1));
  console.log('ERRORS:', errors.length ? errors : 'none');
  await page.screenshot({ path: '/tmp/en_translation_review/fix/guide_render.png', fullPage: false });
  await browser.close();
  if (!title.includes('Study and Discussion Guide') || bodyLen < 50000 || h3 !== 23 || h4 !== 113 || errors.length) {
    console.log('ASSERT: FAIL'); process.exit(1);
  }
  console.log('ASSERT: PASS');
})().catch(e => { console.error('FATAL', e.message); process.exit(2); });
