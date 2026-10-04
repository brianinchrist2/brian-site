const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  for (const [name, url] of [
    ['index', 'http://127.0.0.1:8932/oikos_church/en/courseware/index.html'],
    ['chapter', 'http://127.0.0.1:8932/oikos_church/en/courseware/chapter.html?c=preface'],
    ['review', 'http://127.0.0.1:8932/oikos_church/en/courseware/review.html'],
  ]) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `/tmp/en_translation_review/fix/shot_${name}.png` });
    const t = await page.evaluate(() => document.body.innerText.slice(0, 700));
    console.log(name.toUpperCase() + '-TEXT:', JSON.stringify(t.slice(0, 700)));
  }
  console.log('ERRORS:', errs.length ? errs.join(' | ') : 'none');
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
