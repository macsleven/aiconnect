// Stop leaves once the answer ends, and the focus it held goes to the question field instead of the page's body:
// when the visitor stops the answer from the keyboard, in the chat, the popup and the search bar, and when the
// answer ends on its own while Stop held the focus. The gateway of a signed in TensorPass account is played, and
// holds each answer until the test lets it go.

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, Route } from '@playwright/test';

const SITE_KEY = 'tpk_e2eSiteKeyOfTheDemo0000';
const GATEWAY = 'https://plan.tensorpass.app';
const CORS = {
  'access-control-allow-origin': 'http://localhost:4615',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST',
};
const ANSWER = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Try Piranesi.' }, finish_reason: 'stop' }] })}`
  + '\n\ndata: [DONE]\n\n';

// The gateway, with the answers it holds: `release` sends the oldest one.
async function playGateway(context: BrowserContext) {
  const held: Route[] = [];
  await context.route(`${GATEWAY}/**`, (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (new URL(route.request().url()).pathname === '/v1/chat/completions') {
      held.push(route);
      return undefined;
    }
    return route.fulfill({ headers: CORS, json: { status: 'active', plans: [] } });
  });
  return {
    release: () => held.shift()?.fulfill({ headers: { ...CORS, 'content-type': 'text/event-stream' }, body: ANSWER }),
  };
}

async function signedIn(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('aiconnect:web-account', JSON.stringify({
      account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000,
    }));
  });
}

// Asks from the keyboard, then tabs from the field to Stop.
async function askThenTabToStop(page: Page, field: string, question: string) {
  await page.locator(field).fill(question);
  await page.locator(field).press('Enter');
  const stop = page.getByRole('button', { name: 'Stop' });
  await expect(stop).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(stop).toBeFocused();
}

test('Stop from the keyboard hands the focus to the question box, in the chat and in the popup', async ({
  page, context,
}) => {
  await playGateway(context);
  await signedIn(page);
  await page.goto(`/?module=inline&siteKey=${SITE_KEY}`);
  await askThenTabToStop(page, '.aic-field-input', 'A calm book');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aic-turn').last()).toContainText('Answer stopped');
  await expect(page.locator('.aic-field-input')).toBeFocused();

  await page.goto(`/?module=popup&siteKey=${SITE_KEY}`);
  await page.locator('.aic-fab').click();
  await askThenTabToStop(page, '.aic-popup .aic-field-input', 'A short book');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aic-popup .aic-field-input')).toBeFocused();
});

test('Stop from the keyboard hands the focus to the search bar', async ({ page, context }) => {
  await playGateway(context);
  await signedIn(page);
  await page.goto(`/?module=search&siteKey=${SITE_KEY}`);
  await askThenTabToStop(page, '.aic-search-input', 'A calm book');
  await page.keyboard.press('Enter');
  await expect(page.locator('.aic-search-result')).toContainText('Answer stopped');
  await expect(page.locator('.aic-search-input')).toBeFocused();
});

test('an answer that ends while Stop holds the focus hands it to the question box', async ({ page, context }) => {
  const gateway = await playGateway(context);
  await signedIn(page);
  await page.goto(`/?module=inline&siteKey=${SITE_KEY}`);
  await askThenTabToStop(page, '.aic-field-input', 'A calm book');
  await gateway.release();
  await expect(page.locator('.aic-answer')).toHaveText('Try Piranesi.');
  await expect(page.locator('.aic-field-input')).toBeFocused();
});
