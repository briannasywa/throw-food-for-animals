// Phone layout (touch UI + joystick) vs desktop layout (WASD, no joystick).
import { devices } from '@playwright/test';
import { test, expect, openGame } from './fixtures.mjs';

// The device descriptor's browser (WebKit) cannot be switched inside a file; keep Chromium, emulate the phone.
const { defaultBrowserType: _webkit, ...iPhone13 } = devices['iPhone 13'];

test.describe('phone (iPhone 13)', () => {
  test.use(iPhone13);

  test('touch UI with a visible joystick', async ({ page }) => {
    await openGame(page);
    await expect(page.locator('.zt-root')).toHaveClass(/\bis-touch\b/);
    await expect(page.locator('#joystick')).toBeVisible();
    await expect(page.locator('#onboard-text')).toContainText('joystick');
    await expect(page.locator('#btn-mobile-menu')).toBeVisible();
    // the page itself must not scroll sideways on a phone
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('desktop', () => {
  test('no touch UI and no joystick', async ({ page }) => {
    await openGame(page);
    await expect(page.locator('.zt-root')).not.toHaveClass(/\bis-touch\b/);
    await expect(page.locator('#joystick')).toBeHidden();
    await expect(page.locator('#onboard-text')).toContainText('WASD');
  });
});
