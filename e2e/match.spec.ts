import { expect, test, type Page } from '@playwright/test';

async function openFromEast(page: Page) {
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (typedArray) => {
      if (typedArray instanceof Uint32Array && typedArray.length === 2) {
        typedArray.set([19375, 0]);
        return typedArray;
      }
      return random(typedArray);
    };
  });
  await page.goto('./');
}

test('first visit, human decision, and durable resume at the Pages subpath', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await openFromEast(page);
  await expect(page).toHaveTitle('麻雀検討卓');
  await page.getByRole('button', { name: '四人東風を始める' }).click();

  const tiles = page.locator('button[data-tile-id]:enabled');
  const river = page.getByTestId('human-river');
  const discards = river.locator('.river-tile');
  const decision = page.locator('[data-decision-id]:not([data-decision-id=""])');
  await expect(tiles.first()).toBeVisible({ timeout: 15_000 });
  const firstDecision = await decision.getAttribute('data-decision-id');
  const chosenTile = (await tiles.first().getAttribute('data-tile-id'))!;
  const button = page.locator(`button[data-tile-id="${chosenTile}"]`);
  const before = await discards.count();
  await button.click();
  await expect(discards).toHaveCount(before);
  await button.click();
  await expect(discards).toHaveCount(before + 1);
  await expect.poll(async () => {
    return (await decision.count()) ? decision.getAttribute('data-decision-id') : null;
  }, { timeout: 15_000 }).not.toBe(firstDecision);

  // Continue waiting for a stable human input. A call window counts as an input too.
  await expect(decision).toBeVisible({ timeout: 15_000 });
  const savedId = await decision.getAttribute('data-decision-id');
  const savedRiver = await river.innerHTML();
  const reopened = await context.newPage();
  await reopened.goto('./');
  await reopened.getByRole('button', { name: '続きから' }).click();
  await expect(reopened.locator('[data-decision-id]:not([data-decision-id=""])')).toHaveAttribute('data-decision-id', savedId!);
  await expect.poll(() => reopened.getByTestId('human-river').innerHTML()).toBe(savedRiver);
  await expect(page.getByText('別のタブで対局を開いたため', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '開始画面へ戻る' }).click();
  await expect(page.getByRole('button', { name: '続きから' })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('new match fits the viewport', async ({ page }, testInfo) => {
  await openFromEast(page);
  await page.getByRole('button', { name: '四人東風を始める' }).click();
  await expect(page.locator('button[data-tile-id]:enabled').first()).toBeVisible();
  const layout = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('button[data-tile-id]')];
    const board = document.querySelector('.mahjong-board')!.getBoundingClientRect();
    const first = tiles[0].getBoundingClientRect();
    const last = tiles.at(-1)!.getBoundingClientRect();
    return {
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      lastTile: last.bottom,
      tilesFit: first.left >= board.left && last.right <= board.right,
      height: window.innerHeight,
      size: last.width,
      touchHeight: last.height,
    };
  });
  await page.screenshot({ path: testInfo.outputPath('table.png') });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  expect(layout.tilesFit).toBe(true);
  expect(layout.lastTile).toBeLessThanOrEqual(layout.height);
  expect(layout.size).toBeGreaterThanOrEqual(24);
  expect(layout.touchHeight).toBeGreaterThanOrEqual(44);
});

test('learning mode can select and confirm using only the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard navigation is checked in the desktop project.');
  await openFromEast(page);
  await page.getByRole('button', { name: '四人東風を始める' }).focus();
  await page.keyboard.press('Enter');
  const tiles = page.locator('button[data-tile-id]:enabled');
  await expect(tiles.first()).toBeVisible();
  await tiles.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tiles.nth(1)).toBeFocused();
  const river = page.getByTestId('human-river').locator('.river-tile');
  await page.keyboard.press('Enter');
  await expect(tiles.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(river).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(river).toHaveCount(1);
});

test('continuous play reaches the final ranking and can reopen the result', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The complete match is exercised in the desktop project.');
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    // Remove only the presentation pause. IndexedDB commits and engine steps still run normally.
    window.setTimeout = (callback, delay, ...args) => timer(callback, delay === 220 ? 5 : delay, ...args);
  });
  await openFromEast(page);
  await page.getByRole('button', { name: /^通常操作/ }).click();
  await page.getByRole('button', { name: '四人東風を始める' }).click();
  const ranking = page.getByRole('list', { name: '最終順位' });
  const next = page.getByRole('button', { name: '次局へ' });
  const win = page.locator('button.action-chip--ron:enabled, button.action-chip--tsumo:enabled');
  const pass = page.locator('button.action-chip--pass:enabled');
  const discard = page.locator('button[data-tile-id]:enabled');
  let rounds = 0;
  for (let i = 0; i < 240 && !(await ranking.isVisible()); i++) {
    await expect.poll(async () =>
      (await ranking.isVisible()) || (await next.isVisible()) ||
      (await win.count()) + (await pass.count()) + (await discard.count()) > 0,
    ).toBe(true);
    if (await ranking.isVisible()) break;
    if (await next.isVisible()) {
      await next.click();
      rounds++;
    } else if (await win.count()) {
      await win.first().click();
    } else if (await pass.count()) {
      await pass.first().click();
    } else {
      await discard.first().click();
    }
  }
  await expect(ranking.getByRole('listitem')).toHaveCount(4);
  expect(rounds).toBeGreaterThan(0);
  const summary = await ranking.innerText();
  await page.reload();
  await page.getByRole('button', { name: '続きから' }).click();
  await expect(ranking).toHaveText(summary, { useInnerText: true });
});
