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
  await startEast(page, false, 611);
  await expect(page.locator('.action-chip--riichi')).toBeVisible();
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
      action: bounds('.action-chip--riichi'),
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
  near(baseline.action.width, 252, 3, 'action button width at the reference resolution');
  near(baseline.action.height, 70, 3, 'action button height at the reference resolution');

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

test('touch layout remains playable after rotation', async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, 'Rotation is checked in the touch project.');
  await startEast(page, true);
  const choice = (await enabledTiles(page).last().getAttribute('data-tile-id'))!;
  const chosenTile = page.locator(`button[data-tile-id="${choice}"]`);
  const river = page.getByTestId('human-river').locator('.river-tile');
  await expect(river).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(chosenTile).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('landscape-table.png') });
  await checkPlayfield(page, true);
  await expect(river).toHaveCount(0);
  await chosenTile.tap();
  await expect(river).toHaveCount(1);
});

test('in-table menu closes without committing a discard', async ({ page, isMobile }) => {
  await startEast(page, isMobile);
  const tile = enabledTiles(page).first();
  const discard = page.getByTestId('human-river').locator('.river-tile');
  await activate(menuButton(page), isMobile);
  await expect(menuDialog(page)).toBeVisible();
  await expect(menuDialog(page).getByRole('button', { name: '対局を中断' })).toBeVisible();
  if (isMobile) await menuDialog(page).getByRole('button', { name: '閉じる', exact: true }).tap();
  else await page.keyboard.press('Escape');
  await expect(menuDialog(page)).toBeHidden();
  if (!isMobile) await expect(menuButton(page)).toBeFocused();
  await expect(discard).toHaveCount(0);
  await activate(tile, isMobile);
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
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await expect(page.getByTestId('live-coach')).toBeHidden();
  await expect(actions.locator('.table-action-hint')).toBeInViewport({ ratio: 1 });
  await expect(pass).toBeInViewport({ ratio: 1 });
  await pass.tap();
  await expect(decisionBoard(page)).not.toHaveAttribute('data-decision-id', responseDecision!);
});

test('touch players can cancel riichi before cutting the declaration tile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Touch players cannot use Escape to cancel.');
  await startEast(page, true, 611); // This dealer's opening hand already offers riichi.
  const actions = page.locator('.mahjong-board .table-actions');
  const river = page.getByTestId('human-river').locator('.river-tile');
  await actions.getByRole('button', { name: '立直', exact: true }).tap();
  await expect(enabledTiles(page)).toHaveCount(2);
  await actions.getByRole('button', { name: '立直をやめる', exact: true }).tap();
  await expect(actions.locator('.action-chip--confirm')).toHaveCount(0);
  await expect(enabledTiles(page)).toHaveCount(14);
  await expect(river).toHaveCount(0);
});

test('practice comparison shows the two waits without cutting a tile', async ({ page, isMobile }, testInfo) => {
  await page.goto('./#practice');
  const board = decisionBoard(page);
  const panel = board.locator('.coach-panel');
  const ownRiver = page.getByTestId('human-river').locator('.river-tile');
  const four = board.locator('button[data-tile-id]:has([data-code="p4"])');
  const pick = (locator: Locator) => activate(locator, isMobile);
  const initialId = await board.getAttribute('data-decision-id');
  const initialRiver = await ownRiver.count();

  await pick(board.getByRole('button', { name: '対局メニュー' }));
  await page.getByLabel('卓上の助言').selectOption('manual');
  await pick(page.getByRole('button', { name: '閉じる', exact: true }));
  await pick(board.getByRole('button', { name: '考えるヒント', exact: true }));
  await expect(panel).toContainText('北家の河');
  await expect(panel.locator('[data-coach-action]')).toHaveCount(0);
  await pick(panel.getByRole('button', { name: '候補を比較', exact: true }));
  await expect(panel.getByRole('button', { name: /四筒.*テンパイ.*最大4枚/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /五筒.*テンパイ.*最大8枚/ })).toBeVisible();
  await checkPlayfield(page, isMobile);
  await page.screenshot({ path: testInfo.outputPath('practice-comparison.png') });
  if (isMobile) {
    const portrait = page.viewportSize()!;
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(panel).toBeVisible();
    await expect(four).toBeEnabled();
    await checkPlayfield(page, true);
    await page.setViewportSize(portrait);
  }

  await pick(panel.getByRole('button', { name: /五筒.*テンパイ.*最大8枚/ }));
  await expect(panel.locator('.coach-focused')).toContainText('五筒を切る');
  await expect(ownRiver).toHaveCount(initialRiver);
  await expect(board).toHaveAttribute('data-decision-id', initialId!);

  await pick(panel.getByRole('button', { name: /全候補/ }));
  await expect(panel.locator('[data-coach-action]')).toHaveCount(14);
  await pick(panel.getByRole('button', { name: /四筒.*テンパイ.*最大4枚/ }));
  await pick(panel.getByRole('button', { name: '北家の河を確認' }));
  await expect(panel).toHaveCount(0);
  await expect(board.locator('.river-tile--coach [data-code="p4"]')).toHaveCount(1);
  await pick(four);
  await expect(ownRiver).toHaveCount(initialRiver + 1);
  await expect(ownRiver.last().locator('[data-code="p4"]')).toHaveCount(1);
  await expect(board).toHaveCount(0);
});

test('live teaching updates counts and river evidence without confirming the tile', async ({ page, isMobile }) => {
  await page.goto('./#practice');
  const live = page.getByTestId('live-coach');
  const board = decisionBoard(page);
  const four = board.locator('button[data-tile-id]:has([data-code="p4"])');
  const five = board.locator('button[data-tile-id]:has([data-code="p5"])').first();
  const focus = live.locator('[data-live-role="focus"]');
  await expect(live).toBeVisible();
  await expect(board.locator('[data-coach-badge="efficiency"]')).toHaveCount(1);
  await expect(four).toHaveAttribute('data-coach-badge', 'safety');
  await expect(four.getByTestId('tile-advice')).toHaveAttribute('data-ukeire', '4');
  await expect(five.getByTestId('tile-advice')).toHaveAttribute('data-ukeire', '8');
  await expect(board.locator('.river-tile--coach [data-code="p4"]')).toHaveCount(1);
  await checkPlayfield(page, isMobile);
  if (!isMobile) {
    await four.hover();
    await expect(focus).toContainText('四筒');
    await expect(focus).toContainText(/最大\s*4枚/);
    await expect(live.locator('[data-live-role="efficiency"]')).toContainText(/最大\s*8枚/);
    await expect(live.locator('[data-live-bar]')).toHaveCount(2);
    await five.hover();
    await expect(focus).toContainText('五筒');
    await expect(board.locator('.river-tile--coach')).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(board.locator('.river-tile--coach [data-code="p4"]')).toHaveCount(1);
  }
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(8);
});

test('the worker estimates paired outcomes before and after the same decision', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The extended worker job is exercised once on desktop.');
  test.setTimeout(105_000);
  await page.goto('./#practice');
  const board = decisionBoard(page);
  await board.getByRole('button', { name: '候補を比較', exact: true }).click();
  const panel = page.locator('.coach-panel');
  const estimate = panel.getByRole('region', { name: '推定局収支' });
  await expect(estimate.getByRole('heading', { name: /収支スコア.*0〜100/ })).toBeInViewport();
  await expect(estimate.getByText('収支スコア未試算', { exact: false })).toBeVisible();
  await panel.getByRole('button', { name: /四筒.*テンパイ.*最大4枚/ }).click();
  await estimate.getByRole('button', { name: '試算（128局）', exact: true }).click();
  await estimate.getByRole('button', { name: '試算を取り消す' }).click();
  await expect(estimate.getByText('試算を取り消しました。')).toBeVisible();
  const balances = estimate.getByRole('list', { name: '候補ごとの収支期待値' });
  await estimate.getByRole('button', { name: '試算（128局）', exact: true }).click();
  await expect(estimate.getByText('共通の仮想局 · 128局')).toBeAttached({ timeout: 14_000 });
  await expect(balances.locator('[data-score]')).toHaveCount(2);
  await estimate.getByRole('button', { name: '精密解析（4,096局）' }).click();
  await expect(estimate.getByText(/試算中 .*\/4,096局/)).toBeVisible();
  await expect(estimate.getByText('共通の仮想局 · 128局')).toBeAttached();
  await estimate.getByRole('button', { name: '試算を取り消す' }).click();
  await expect(estimate.getByText('共通の仮想局 · 128局')).toBeAttached();
  await estimate.getByRole('button', { name: '追加解析（1,024局）' }).click();
  await expect(estimate.getByText('共通の仮想局 · 1,024局')).toBeAttached({ timeout: 65_000 });
  await expect(balances.getByRole('listitem')).toHaveCount(2);
  const values = await balances.locator('[data-estimate-balance]').evaluateAll(items => items.map(item => {
    const data = (item as HTMLElement).dataset;
    return { gain: Number(data.gain), loss: Number(data.loss), net: Number(data.net),
      score: Number(data.score), low: Number(data.scoreLow), high: Number(data.scoreHigh) };
  }));
  expect(values.every(({ gain, loss, net }) => gain >= 0 && loss >= 0 && gain - loss === net)).toBe(true);
  expect(values.every(({ score, low, high }) => 0 <= low && low <= score && score <= high && high <= 100)).toBe(true);
  const range = estimate.locator('.estimate-range').first();
  await expect(range).toHaveAttribute('aria-label', /約95％の区間/);
  const description = await range.getAttribute('aria-label');
  await expect(board).toHaveAttribute('data-decision-id', 'practice-east1-south-nine');
  await board.locator('button[data-tile-id]:has([data-code="p4"])').click();
  const result = page.getByRole('dialog', { name: '練習結果' });
  await result.getByText('この対局の一手を試算する', { exact: true }).click();
  await result.getByRole('button', { name: '追加解析（1,024局）' }).click();
  await expect(result.locator('.estimate-range').first()).toHaveAttribute('aria-label', description!);
});

test('a chee can be reconsidered without advancing the game', async ({ page, isMobile }) => {
  await startEast(page, isMobile);
  const pick = (locator: Locator) => activate(locator, isMobile);
  for (let turn = 0; turn < 2; turn++) {
    const id = await enabledTiles(page).first().getAttribute('data-tile-id');
    const tile = page.locator(`button[data-tile-id="${id}"]`);
    await pick(tile);
  }
  const chi = page.locator('.action-chip--chi').first();
  await expect(chi).toBeEnabled();
  const id = await decisionBoard(page).getAttribute('data-decision-id');
  await pick(page.getByRole('button', { name: '鳴きを比較' }));
  const panel = page.locator('.coach-panel');
  await expect(panel.getByRole('button', { name: /見送る/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /チー/ })).toBeVisible();
  await pick(panel.getByRole('button', { name: '助言を閉じる' }));
  await pick(chi);
  await expect(page.getByRole('button', { name: 'チーを確定' })).toBeEnabled();
  await expect(decisionBoard(page)).toHaveAttribute('data-decision-id', id!);
  await pick(page.getByRole('button', { name: '選び直す' }));
  await expect(chi).toBeEnabled();
  await expect(decisionBoard(page)).toHaveAttribute('data-decision-id', id!);
  await pick(chi);
  await pick(page.getByRole('button', { name: 'チーを確定' }));
  await expect(page.locator('.melds--self .meld')).toHaveCount(1);
  await expect(decisionBoard(page)).not.toHaveAttribute('data-decision-id', id!);
});

test('riichi and damaten can be compared without declaring riichi', async ({ page, isMobile }) => {
  await startEast(page, isMobile, 611);
  const pick = (locator: Locator) => activate(locator, isMobile);
  await pick(page.getByRole('button', { name: '立直', exact: true }));
  await pick(page.getByRole('button', { name: '候補を比較', exact: true }));
  const panel = page.locator('.coach-panel');
  await expect(panel.getByRole('heading', { name: '立直とダマ' })).toBeAttached();
  await expect(panel.getByRole('heading', { name: 'ダマ', exact: true })).toBeAttached();
  await expect(panel.getByRole('heading', { name: '立直', exact: true })).toBeAttached();
  await expect(panel).toContainText('1,000点');
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(0);
  await pick(panel.getByRole('button', { name: '助言を閉じる' }));
  await expect(page.getByRole('button', { name: '立直をやめる', exact: true })).toBeEnabled();
});

test('the keyboard can focus and discard a tile with one press of Enter', async ({ page, isMobile }) => {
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
  await expect(river).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(river).toHaveCount(1);
});

test('a result reopens the actual discard as a separate exercise and saves only its practice history', async ({ page, isMobile, browserName }) => {
  // Windows WebKit emulation schedules the same persisted CPU steps more slowly.
  test.setTimeout(browserName === 'webkit' ? 130_000 : 65_000);
  await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => timer(callback, delay === 220 ? 5 : delay, ...args);
  });
  await startEast(page, isMobile);
  const pick = (locator: Locator) => activate(locator, isMobile);
  const retry = page.getByRole('button', { name: 'この局面を解き直す' });
  const next = page.getByRole('button', { name: '次局へ', exact: true });
  const choice = page.locator('button.action-chip--tsumo:enabled, button.action-chip--ron:enabled, button.action-chip--pass:enabled');
  const board = decisionBoard(page);
  const snapshots = new Map<string, { hand: string[]; rivers: string[]; score: string }>();
  async function snapshot() {
    return page.locator('.mahjong-board').evaluate(node => ({
      hand: [...node.querySelectorAll('.human-hand button[data-tile-id]')].map(tile => tile.getAttribute('data-tile-id')!),
      rivers: [...node.querySelectorAll('.table-river')].map(river =>
        JSON.stringify([...river.querySelectorAll('.river-tile')].map(tile => [
          tile.querySelector('[data-code]')?.getAttribute('data-code'),
          tile.classList.contains('river-tile--declaration'), tile.classList.contains('river-tile--called'),
        ]))),
      score: node.querySelector('.table-scoreboard')?.textContent ?? '',
    }));
  }
  for (let step = 0; step < 45 && !(await next.isVisible()); step++) {
    await expect.poll(async () => (await next.isVisible()) || (await choice.count()) + (await enabledTiles(page).count()) > 0,
      { timeout: 10_000, intervals: [30, 80, 150] }).toBe(true);
    if (await next.isVisible()) break;
    if (await choice.count()) await pick(choice.first());
    else {
      const id = await board.getAttribute('data-decision-id');
      snapshots.set(id!, await snapshot());
      await pick(enabledTiles(page).first());
    }
  }
  await expect(next).toBeVisible();
  await expect(next).toBeInViewport();
  const reviewJump = page.getByRole('button', { name: '振り返り', exact: true });
  await expect(reviewJump).toBeInViewport();
  await pick(reviewJump);
  await expect(retry).toBeVisible();
  const resultTitle = await page.getByRole('dialog').getByRole('heading', { level: 1 }).innerText();
  const before = await snapshot();
  const review = page.getByRole('region', { name: '打牌のふり返り' });
  await expect(review.getByRole('heading')).toBeInViewport();
  await expect(review).toContainText(/リアルタイム.*助言/);
  await pick(retry);
  await expect(board.locator('.table-turn')).toContainText('この一打を解き直す');
  await expect(page.getByTestId('tile-advice')).toHaveCount(0);
  const rewindId = (await board.getAttribute('data-decision-id'))!;
  expect(await snapshot()).toEqual(snapshots.get(rewindId));
  await expect(page.getByRole('button', { name: '考えるヒント' })).toBeVisible();
  await pick(enabledTiles(page).last());
  const exercise = page.getByRole('dialog', { name: '解き直しの結果' });
  await expect(exercise).toContainText(/前回は.*今回は/);
  await pick(exercise.getByRole('button', { name: '元の振り返りに戻る' }));
  await expect(page.getByRole('dialog', { name: resultTitle })).toBeVisible();
  await expect(review.getByRole('heading')).toBeInViewport();
  await expect(page.getByTestId('rehearsal-history')).toContainText('解き直し 1回・前回は助言を開かず');
  expect(await snapshot()).toEqual(before);
  await page.reload();
  await pick(startDialog(page).getByRole('button', { name: '続きから' }));
  await expect(page.getByTestId('rehearsal-history')).toContainText('解き直し 1回・前回は助言を開かず');
  expect(await snapshot()).toEqual(before);
});

test('manual assistance persists after reload without counting a closed hint as an unassisted choice', async ({ page, isMobile }) => {
  await openFromEast(page);
  const pick = (locator: Locator) => activate(locator, isMobile);
  const menu = startDialog(page);
  await pick(menu.getByText('対局設定', { exact: true }));
  await menu.getByRole('combobox', { name: '卓上の助言' }).selectOption('manual');
  await pick(menu.getByRole('button', { name: '四人東風を始める' }));
  const clue = page.getByRole('button', { name: '考えるヒント' });
  await expect(clue).toBeVisible();
  await expect(page.getByTestId('tile-advice')).toHaveCount(0);
  await pick(clue);
  await expect(page.getByRole('heading', { name: '考えるヒント' })).toBeVisible();
  await pick(page.getByRole('button', { name: '助言を閉じる' }));
  await page.reload();
  await pick(startDialog(page).getByRole('button', { name: '続きから' }));
  await expect(clue).toBeVisible();
  await pick(enabledTiles(page).first());
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(1);
  const savedAssistance = async () => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open('mahjong-teaching');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const events = database.transaction('events').objectStore('events').getAll();
      events.onerror = () => { database.close(); reject(events.error); };
      events.onsuccess = () => {
        database.close();
        resolve(events.result.filter(record => record.event.operation.type === 'action')
          .map(record => record.event.operation.assistance));
      };
    };
  }));
  await expect.poll(savedAssistance).toEqual(['hint']);
  await page.reload();
  await pick(startDialog(page).getByRole('button', { name: '続きから' }));
  await expect(clue).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('tile-advice')).toHaveCount(0);
  await pick(enabledTiles(page).first());
  await expect.poll(savedAssistance).toEqual(['hint', 'none']);
});

test('the CPU saves individual steps in fewer atomic writes without losing the next decision', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const scope = window as Window & { testEventWrites?: number };
    scope.testEventWrites = 0;
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(names, mode, options) {
      if (this.name === 'mahjong-teaching' && mode === 'readwrite' &&
        (typeof names === 'string' ? names === 'events' : Array.from(names).includes('events'))) {
        scope.testEventWrites = (scope.testEventWrites ?? 0) + 1;
      }
      return transaction.call(this, names, mode, options);
    };
  });
  await startEast(page, isMobile);
  const read = async () => page.evaluate(() => new Promise<{ keys: number[]; writes: number }>((resolve, reject) => {
    const request = indexedDB.open('mahjong-teaching');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const events = database.transaction('events').objectStore('events').getAll();
      events.onerror = () => { database.close(); reject(events.error); };
      events.onsuccess = () => {
        database.close();
        resolve({ keys: events.result.map(event => event.seq), writes: (window as Window & { testEventWrites?: number }).testEventWrites ?? 0 });
      };
    };
  }));
  const before = await read();
  const firstId = await decisionBoard(page).getAttribute('data-decision-id');
  await activate(enabledTiles(page).first(), isMobile);
  await expect.poll(() => decisionBoard(page).getAttribute('data-decision-id', { timeout: 9000 }), { timeout: 15_000 })
    .not.toBe(firstId);
  await expect(enabledTiles(page).first()).toBeEnabled({ timeout: 15_000 });
  const after = await read();
  expect(after.keys).toEqual(Array.from({ length: after.keys.length }, (_, i) => i + 1));
  expect(after.keys.length - before.keys.length).toBeGreaterThan(after.writes - before.writes);
  expect(after.writes - before.writes).toBeGreaterThan(1);
  const restoredId = (await decisionBoard(page).getAttribute('data-decision-id'))!;
  await page.reload();
  await activate(startDialog(page).getByRole('button', { name: '続きから' }), isMobile);
  await expect(decisionBoard(page)).toHaveAttribute('data-decision-id', restoredId);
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
  await start.getByRole('button', { name: '四人東風を始める' }).click();
  const ranking = page.getByRole('list', { name: '最終順位' });
  // The previous result may still be visible while its transition is being
  // saved. Do not queue a second click on a disabled button about to unmount.
  const next = page.getByRole('button', { name: '次局へ', exact: true }).and(page.locator(':enabled'));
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
      await expect(next).toHaveCount(0);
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
