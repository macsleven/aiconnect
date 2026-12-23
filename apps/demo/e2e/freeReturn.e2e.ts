// A page left open once TensorPass's free answers ended, the gateway played and the page's clock moved forward.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { asVisitorBrowser, playFreeAnswers, playGateway, SITE_KEY } from './playedGateway.ts';

test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) '
  + 'Chrome/143.0.0.0 Safari/537.36' });

const HOUR = 3_605_000;

async function ask(page: Page, question: string) {
  await page.getByRole('textbox', { name: 'Ask a question' }).fill(question);
  await page.getByRole('button', { name: 'Send' }).click();
}

test('a question that waits stays on screen when the free answers are back, until the visitor sends it', async ({
  page, context,
}) => {
  const free = { left: 0, calls: [] as string[] };
  await playFreeAnswers(context, free);
  await asVisitorBrowser(page);
  await page.clock.install();
  await page.goto(`/?module=inline&siteKey=${SITE_KEY}`);
  await ask(page, 'A calm book');
  await expect(page.locator('.aic-invite')).toBeVisible();

  free.left = 3;
  free.calls.length = 0;
  await page.clock.fastForward(HOUR);
  await expect(page.locator('.aic-invite')).toHaveCount(0);
  await page.waitForTimeout(1_500);
  expect(free.calls).toEqual([]);
  await expect(page.locator('.aic-question')).toContainText('A calm book');

  await page.locator('.aic-turn').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.aic-answer')).toHaveText('Try Piranesi.');
  await expect(page.locator('.aic-question')).toHaveCount(1);
});

test('a question that waits still goes out on its own once the visitor signs in', async ({ page, context }) => {
  await playGateway(context, { active: true });
  await playFreeAnswers(context, { left: 0 });
  await asVisitorBrowser(page);
  await page.goto(`/?module=inline&siteKey=${SITE_KEY}`);
  await ask(page, 'A calm book');
  await expect(page.locator('.aic-invite')).toBeVisible();

  // The visitor signs in on another tab of the site.
  await page.evaluate(() => {
    const key = 'aiconnect:web-account';
    localStorage.setItem(key, JSON.stringify({
      account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000,
    }));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await expect(page.locator('.aic-answer')).toHaveCount(1);
  await expect(page.locator('.aic-invite')).toHaveCount(0);
});

test('the invitation after the last free answer stays for a day, not for an hour', async ({ page, context }) => {
  const free = { left: 1, calls: [] as string[] };
  await playFreeAnswers(context, free);
  await asVisitorBrowser(page);
  await page.clock.install();
  await page.goto(`/?module=inline&siteKey=${SITE_KEY}`);
  await ask(page, 'A calm book');
  await expect(page.locator('.aic-answer')).toHaveText('Try Piranesi.');
  await expect(page.locator('.aic-invite')).toBeVisible();

  await page.clock.fastForward(HOUR);
  await page.waitForTimeout(500);
  await expect(page.locator('.aic-invite')).toBeVisible();
  await page.clock.fastForward(24 * HOUR);
  await expect(page.locator('.aic-invite')).toHaveCount(0);
});
