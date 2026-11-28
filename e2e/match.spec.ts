import { expect, test, type Locator, type Page } from '@playwright/test';

async function openFromEast(page: Page, matchSeed = 19375) {
  await page.addInitScript(seed => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (typedArray) => {
      if (typedArray instanceof Uint32Array && typedArray.length === 2) {
        typedArray.set([seed, 0]);
        return typedArray;
      }
      return random(typedArray);
    };
  }, matchSeed);
  await page.goto('./');
}

const startDialog = (page: Page) => page.getByRole('dialog', { name: '四人東風', exact: true });
const menuButton = (page: Page) => page.getByRole('button', { name: '対局メニュー', exact: true });
const menuDialog = (page: Page) => page.getByRole('dialog', { name: '対局メニュー', exact: true });
const decisionBoard = (page: Page) => page.locator('.mahjong-board[data-decision-id]:not([data-decision-id=""])');
const enabledTiles = (page: Page) => page.locator('button[data-tile-id]:enabled');
const activate = (button: Locator, touch: boolean) => touch ? button.tap() : button.click();

async function startEast(page: Page, touch = false, matchSeed?: number) {
  await openFromEast(page, matchSeed);
  await activate(startDialog(page).getByRole('button', { name: '四人東風を始める' }), touch);
  await expect(enabledTiles(page).first()).toBeVisible();
}

async function checkPlayfield(page: Page, touch: boolean) {
  const layout = await page.evaluate(() => {
    const board = document.querySelector<HTMLElement>('.mahjong-board')!;
    const bounds = board.getBoundingClientRect();
    const targets = [...board.querySelectorAll<HTMLButtonElement>('button[data-tile-id]')];
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const within = (rect: DOMRect) => rect.left >= -1 && rect.top >= -1 &&
      rect.right <= width + 1 && rect.bottom <= height + 1 &&
      rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
      rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
    const rectangles = targets.map(target => target.getBoundingClientRect());
    return {
      corners: [bounds.left, bounds.top, width - bounds.right, height - bounds.bottom],
      targetCount: targets.length,
      tilesFit: rectangles.every(within),
      minTileWidth: Math.min(...rectangles.map(rect => rect.width)),
      minTileHeight: Math.min(...rectangles.map(rect => rect.height)),
      pageFits: document.documentElement.scrollWidth <= width + 1 &&
        document.documentElement.scrollHeight <= height + 1,
      tilesUncovered: rectangles.every((rect, index) => {
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit?.closest('button') === targets[index];
      }),
    };
  });
  for (const gap of layout.corners) expect(Math.abs(gap)).toBeLessThanOrEqual(2);
  expect(layout.targetCount).toBe(14);
  expect(layout.pageFits).toBe(true);
  expect(layout.tilesFit).toBe(true);
  expect(layout.tilesUncovered).toBe(true);
  expect(layout.minTileWidth).toBeGreaterThanOrEqual(touch ? 24 : 48);
  expect(layout.minTileHeight).toBeGreaterThanOrEqual(touch ? 44 : 64);
}

test('first visit, human decision, and durable resume at the Pages subpath', async ({ page, context, isMobile }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await openFromEast(page);
  await expect(page).toHaveTitle('麻雀検討卓');
  await expect(page.locator('main.table-stage > section.mahjong-board')).toBeVisible();
  await activate(startDialog(page).getByRole('button', { name: '四人東風を始める' }), isMobile);
  await expect(startDialog(page)).toBeHidden();

  const tiles = enabledTiles(page);
  const river = page.getByTestId('human-river');
  const discards = river.locator('.river-tile');
  const decision = decisionBoard(page);
  await expect(tiles.first()).toBeVisible({ timeout: 15_000 });
  const firstDecision = await decision.getAttribute('data-decision-id');
  const chosenTile = (await tiles.first().getAttribute('data-tile-id'))!;
  const button = page.locator(`button[data-tile-id="${chosenTile}"]`);
  const before = await discards.count();
  await activate(button, isMobile);
  await expect(discards).toHaveCount(before);
  await activate(button, isMobile);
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
  await activate(startDialog(reopened).getByRole('button', { name: '続きから' }), isMobile);
  await expect(decisionBoard(reopened)).toHaveAttribute('data-decision-id', savedId!);
  await expect.poll(() => reopened.getByTestId('human-river').innerHTML()).toBe(savedRiver);
  await expect(page.getByText('別のタブで対局を開いたため', { exact: false })).toBeVisible();
  await activate(menuButton(page), isMobile);
  await activate(menuDialog(page).getByRole('button', { name: '対局を中断' }), isMobile);
  await expect(startDialog(page).getByRole('button', { name: '続きから' })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('new match fills the viewport with no external controls', async ({ page, isMobile }, testInfo) => {
  await startEast(page, isMobile);
  await expect(page.locator('.app-header, .mobile-pane-switch, .board-status, .table-heading')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '卓を見る' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '操作を選ぶ' })).toHaveCount(0);
  await expect(page.locator('.mahjong-board').getByRole('button', { name: '対局メニュー' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('table.png') });
  await checkPlayfield(page, isMobile);
});

test('landscape table scales proportionally at matching aspect ratios', async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, 'Landscape scaling is measured independently of the compact touch layout.');
  const reference = { width: 1920, height: 1080 };
  await page.setViewportSize(reference);
  await startEast(page);
  await enabledTiles(page).first().click();
  await expect(page.locator('.action-chip--confirm')).toBeVisible();
  await page.mouse.move(0, 0);

  const measure = () => page.evaluate(() => {
    const bounds = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing table element: ${selector}`);
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      handTile: bounds('.hand-tile:not(.is-selected) .mj-tile'),
      centre: bounds('.table-centre'),
      seatScore: bounds('.table-seat--self'),
      opponentTile: bounds('.opponent-hand--across .mj-tile'),
      doraTile: bounds('.dora-tiles .mj-tile'),
      menuButton: bounds('.table-gear'),
      menuIcon: bounds('.table-gear svg'),
      confirm: bounds('.action-chip--confirm'),
    };
  });

  const baseline = await measure();
  const near = (actual: number, expected: number, tolerance: number, label: string) => {
    expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(tolerance);
  };
  near(baseline.handTile.width, 104, 2, 'hand tile width at the reference resolution');
  near(baseline.handTile.height, 154, 2, 'hand tile height at the reference resolution');
  near(baseline.centre.width, 348, 8, 'centre display width at the reference resolution');
  near(baseline.centre.height, 248, 12, 'centre display height at the reference resolution');
  near(baseline.opponentTile.width, 49, 3, 'opponent tile width at the reference resolution');
  near(baseline.opponentTile.height, 66, 3, 'opponent tile height at the reference resolution');
  near(baseline.doraTile.width, 53, 3, 'dora tile width at the reference resolution');
  near(baseline.doraTile.height, 76, 3, 'dora tile height at the reference resolution');
  near(baseline.confirm.width, 252, 3, 'action button width at the reference resolution');
  near(baseline.confirm.height, 70, 3, 'action button height at the reference resolution');

  const verifyScale = async (
    anchor: Awaited<ReturnType<typeof measure>>,
    anchorWidth: number,
    viewports: { width: number; height: number }[],
  ) => {
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await checkPlayfield(page, false);
      const actual = await measure();
      const scale = viewport.width / anchorWidth;
      for (const element of Object.keys(actual) as (keyof typeof actual)[]) {
        for (const property of ['x', 'y', 'width', 'height'] as const) {
          near(actual[element][property], anchor[element][property] * scale, 2,
            `${element} ${property} at ${viewport.width}×${viewport.height}`);
        }
      }
      await page.screenshot({ path: testInfo.outputPath(`table-${viewport.width}x${viewport.height}.png`) });
    }
  };

  await verifyScale(baseline, reference.width, [
    { width: 960, height: 540 }, reference, { width: 2560, height: 1440 },
  ]);
  const wide = { width: 1280, height: 640 };
  await page.setViewportSize(wide);
  await verifyScale(await measure(), wide.width, [wide, { width: 2560, height: 1280 }]);
});

test('touch layout remains playable when rotated mid-selection', async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, 'Rotation is checked in the touch project.');
  await startEast(page, true);
  const choice = (await enabledTiles(page).last().getAttribute('data-tile-id'))!;
  const chosenTile = page.locator(`button[data-tile-id="${choice}"]`);
  const river = page.getByTestId('human-river').locator('.river-tile');
  await chosenTile.tap();
  await expect(chosenTile).toHaveAttribute('aria-pressed', 'true');
  await expect(river).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(chosenTile).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('landscape-table.png') });
  await checkPlayfield(page, true);
  await expect(river).toHaveCount(0);
  await chosenTile.tap();
  await expect(river).toHaveCount(1);
});

test('in-table menu closes without committing the selected tile', async ({ page, isMobile }) => {
  await startEast(page, isMobile);
  const tile = enabledTiles(page).first();
  const discard = page.getByTestId('human-river').locator('.river-tile');
  const confirm = page.locator('.mahjong-board .action-chip--confirm');
  await expect(confirm).toHaveCount(0);
  await activate(tile, isMobile);
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(confirm).toHaveAccessibleName(/を切る$/);
  await activate(menuButton(page), isMobile);
  await expect(menuDialog(page)).toBeVisible();
  await expect(menuDialog(page).getByRole('button', { name: '対局を中断' })).toBeVisible();
  if (isMobile) await menuDialog(page).getByRole('button', { name: '閉じる', exact: true }).tap();
  else await page.keyboard.press('Escape');
  await expect(menuDialog(page)).toBeHidden();
  if (!isMobile) await expect(menuButton(page)).toBeFocused();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(discard).toHaveCount(0);
  await activate(confirm, isMobile);
  await expect(discard).toHaveCount(1);
});

test('call and pass appear on the touch table without hiding the hand', async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, 'This covers the compact touch action layout.');
  await startEast(page, true);
  // With the fixed East seed, the first legal discard on each of the first
  // two decisions leads to a chi-or-pass response on decision three.
  for (let turn = 0; turn < 2; turn++) {
    const tile = enabledTiles(page).first();
    const tileId = await tile.getAttribute('data-tile-id');
    const choice = page.locator(`button[data-tile-id="${tileId}"]`);
    const decision = await decisionBoard(page).getAttribute('data-decision-id');
    await choice.tap();
    await choice.tap();
    await expect(decisionBoard(page)).not.toHaveAttribute('data-decision-id', decision!);
  }

  const actions = page.locator('.mahjong-board .table-actions');
  const chi = actions.locator('.action-chip--chi');
  const pass = actions.locator('.action-chip--pass');
  await expect(chi).toBeEnabled();
  await expect(pass).toBeEnabled();
  const hand = page.locator('button[data-tile-id]');
  await expect(hand).toHaveCount(13);
  await expect(hand.first()).toBeInViewport({ ratio: 1 });
  await expect(hand.last()).toBeInViewport({ ratio: 1 });
  await expect(chi).toBeInViewport({ ratio: 1 });
  await expect(pass).toBeInViewport({ ratio: 1 });
  const responseDecision = await decisionBoard(page).getAttribute('data-decision-id');
  await page.screenshot({ path: testInfo.outputPath('call-options.png') });
  await pass.tap();
  await expect(decisionBoard(page)).not.toHaveAttribute('data-decision-id', responseDecision!);
});

test('touch players can cancel riichi after choosing the declaration tile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Touch players cannot use Escape to cancel.');
  await startEast(page, true, 611); // This dealer's opening hand already offers riichi.
  const actions = page.locator('.mahjong-board .table-actions');
  const river = page.getByTestId('human-river').locator('.river-tile');
  await actions.getByRole('button', { name: '立直', exact: true }).tap();
  await expect(enabledTiles(page)).toHaveCount(2);
  await enabledTiles(page).first().tap();
  await expect(actions.locator('.action-chip--confirm')).toBeVisible();
  await actions.getByRole('button', { name: '立直をやめる', exact: true }).tap();
  await expect(actions.locator('.action-chip--confirm')).toHaveCount(0);
  await expect(enabledTiles(page)).toHaveCount(14);
  await expect(river).toHaveCount(0);
});

test('learning mode can select and confirm using only the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard navigation is checked in the desktop project.');
  await openFromEast(page);
  await startDialog(page).getByRole('button', { name: '四人東風を始める' }).focus();
  await page.keyboard.press('Enter');
  const tiles = enabledTiles(page);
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
  const start = startDialog(page);
  const normalMode = start.getByRole('button', { name: /^通常操作/ });
  if (!(await normalMode.isVisible())) await start.getByText('対局設定', { exact: true }).click();
  await normalMode.click();
  await start.getByRole('button', { name: '四人東風を始める' }).click();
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
  await startDialog(page).getByRole('button', { name: '続きから' }).click();
  await expect(ranking).toHaveText(summary, { useInnerText: true });
});
