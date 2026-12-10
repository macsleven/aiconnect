// The search bar's query takes the direction of its own words, as the question box's text does: in a Hebrew or
// Arabic module, an English query reads from the left with its question mark at its end, and a Hebrew query from
// the right. The empty bar keeps the module's direction, so its placeholder reads from the right.

import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

const direction = (field: Locator) => field.evaluate((input) => getComputedStyle(input).direction);

for (const lang of ['he', 'ar']) {
  test(`the ${lang} search bar reads an English query from the left and keeps its own direction when empty`, async ({
    page,
  }) => {
    await page.goto(`/?module=search&lang=${lang}`);
    const field = page.locator('.aic-search-input');
    expect(await direction(field)).toBe('rtl');

    await field.fill('What is SKU-12?');
    expect(await direction(field)).toBe('ltr');

    await field.fill('מה זה SKU-12?');
    expect(await direction(field)).toBe('rtl');

    await field.fill('');
    expect(await direction(field)).toBe('rtl');
  });
}
