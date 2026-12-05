// Warm up the Vite dev server before the tests start.
// On a cold start (CI, or after package-lock.json changed) Vite optimizes dependencies while the first page loads.
// When its import crawl finds more deps it re-bundles them: requests for the old bundles fail with
// "504 (Outdated Optimize Dep)" and every open page is reloaded. Tests running in parallel would see those console
// errors and lose their state mid-test. So: load the game here until a load completes with no 504 and no reload.
import { chromium } from '@playwright/test';

export default async function globalSetup(config) {
  const project = config.projects[0];
  const { baseURL, channel, launchOptions } = project.use;
  const browser = await chromium.launch({ ...launchOptions, channel });
  const page = await browser.newPage();
  // Same as the test fixture: no network dependency on Google Fonts
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,
    (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));

  let outdated = 0;
  let navigations = 0;
  page.on('response', (r) => { if (r.status() === 504) outdated++; });
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations++; });

  const started = Date.now();
  try {
    for (let attempt = 1; attempt <= 6; attempt++) {
      outdated = 0;
      navigations = 0;
      await page.goto(`${baseURL}/?mode=hard`, { waitUntil: 'load', timeout: 120_000 });
      await page.waitForFunction(() => Boolean(window.__zt?.world), null, { timeout: 120_000 }).catch(() => {});
      await page.waitForTimeout(1500); // a late "new dependencies optimized, reloading" would show up here
      if (outdated === 0 && navigations === 1) {
        process.stderr.write(`[e2e] dev server warm after ${attempt} load(s), ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
        return;
      }
      process.stderr.write(`[e2e] warm-up load ${attempt}: ${outdated} outdated dep response(s), ${navigations} navigation(s); retrying\n`);
    }
    console.warn('[e2e] dev server did not settle during warm-up; tests may see Vite dep re-optimization');
  } finally {
    await browser.close();
  }
}
