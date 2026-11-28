import { expect, test, type Locator, type Page } from '@playwright/test';

const board = (page: Page) => page.locator('.mahjong-board');
const hand = (page: Page) => board(page).locator('button[data-tile-id]');
const enabledHand = (page: Page) => hand(page).and(page.locator(':enabled'));
const actions = (page: Page) => board(page).locator('.table-actions');
const indicator = (page: Page) => page.getByTestId('tenpai-indicator');
const live = (page: Page) => page.getByTestId('live-coach');
const leftClick = (locator: Locator, touch: boolean) => touch ? locator.tap() : locator.click();

async function start(page: Page, touch: boolean, seed = 19375, accelerateCpu = false) {
  await page.addInitScript(({ seed, accelerateCpu }) => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (array) => {
      if (array instanceof Uint32Array && array.length === 2) {
        array.set([seed, 0]);
        return array;
      }
      return random(array);
    };
    if (accelerateCpu) {
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = ((handler, delay, ...args) =>
        schedule(handler, delay === 220 ? 20 : delay, ...args)) as typeof window.setTimeout;
    }
  }, { seed, accelerateCpu });
  await page.goto('./');
  await leftClick(page.getByRole('button', { name: '四人東風を始める' }), touch);
  await turn(page, 1);
}

async function turn(page: Page, decision: number) {
  await expect(board(page)).toHaveAttribute('data-decision-id', `d${decision}`);
}

async function discardFirst(page: Page, touch: boolean) {
  await leftClick(enabledHand(page).first(), touch);
}

type Rect = { x: number; y: number; width: number; height: number };
type Frame = { hand: Rect[]; draw: Rect | null; rivals: Rect[][]; badge: Rect | null };
type FrameWindow = Window & { usabilityFrames?: Frame[] };

function near(actual: number, expected: number, tolerance: number, label: string) {
  expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(tolerance);
}

function sameRect(actual: Rect, expected: Rect, label: string, scale = 1, tolerance = 1, heightTolerance = tolerance) {
  for (const property of ['x', 'y', 'width', 'height'] as const) {
    near(actual[property], expected[property] * scale, property === 'height' ? heightTolerance : tolerance, `${label} ${property}`);
  }
}

async function recordFrames(page: Page) {
  await page.evaluate(() => {
    const table = document.querySelector('.mahjong-board')!;
    const frames: Frame[] = [];
    (window as FrameWindow).usabilityFrames = frames;
    const rect = (element: Element): Rect => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const snapshot = () => {
      const draw = table.querySelector('button[data-tile-id].is-drawn');
      const badge = table.querySelector('[data-testid="tenpai-indicator"]');
      const frame = {
        hand: Array.from(table.querySelectorAll('button[data-tile-id]:not(.is-drawn)'), rect),
        draw: draw ? rect(draw) : null,
        rivals: Array.from(table.querySelectorAll('.opponent-hand'), row =>
          Array.from(row.querySelectorAll('.mj-tile'), tile => rect(tile))),
        badge: badge ? rect(badge) : null,
      };
      if (JSON.stringify(frame) !== JSON.stringify(frames.at(-1))) frames.push(frame);
    };
    new MutationObserver(snapshot).observe(table, { subtree: true, childList: true, attributes: true });
    snapshot();
  });
}

async function frames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => (window as FrameWindow).usabilityFrames!);
}

async function requireTargets(locator: Locator, minimumHeight = 0) {
  const targets = await locator.evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return {
      label: button.getAttribute('aria-label') ?? button.textContent,
      height: rect.height,
      inside: rect.left >= -1 && rect.top >= -1 && rect.right <= window.innerWidth + 1 && rect.bottom <= window.innerHeight + 1,
      clear: button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)),
    };
  }));
  expect(targets.length).toBeGreaterThan(0);
  for (const { label, height, clear, inside } of targets) {
    expect(inside, `${label} inside the viewport`).toBe(true);
    expect(clear, `${label} centre unobstructed`).toBe(true);
    expect(height, `${label} hit height`).toBeGreaterThanOrEqual(minimumHeight);
  }
}

test('hand slots and concealed opponents stay put across a discard, draw, and chi', async ({ page, isMobile }) => {
  // The 320 px portrait layout has a second hand row. The same seed exercises real calls in both layouts.
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1920, height: 1080 });
  await start(page, isMobile);
  await expect(hand(page)).toHaveCount(14);
  await requireTargets(enabledHand(page), isMobile ? 44 : 0);
  const ownScore = (await board(page).locator('.table-seat--self').boundingBox())!;
  const readout = (await live(page).boundingBox())!;
  const sharedWidth = Math.min(ownScore.x + ownScore.width, readout.x + readout.width) - Math.max(ownScore.x, readout.x);
  const sharedHeight = Math.min(ownScore.y + ownScore.height, readout.y + readout.height) - Math.max(ownScore.y, readout.y);
  expect(Math.min(sharedWidth, sharedHeight), 'live advice leaves the player score visible').toBeLessThanOrEqual(0);
  await recordFrames(page);
  const firstTile = hand(page).first();
  const originalBounds = (await firstTile.boundingBox())!;
  const graphic = firstTile.locator('.mj-tile');
  const originalFace = (await graphic.boundingBox())!;
  const faceY = async () => (await graphic.boundingBox())!.y;
  const x = originalBounds.x + originalBounds.width / 2;
  const y = originalBounds.y + originalBounds.height - 2;
  const tapAt = () => isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  if (!isMobile) {
    await page.mouse.move(x, y);
    await expect.poll(faceY).toBeLessThanOrEqual(originalFace.y - 3);
    sameRect((await firstTile.boundingBox())!, originalBounds, 'hover hitbox');
  }
  await tapAt();
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(1);
  await turn(page, 2);
  await expect(hand(page)).toHaveCount(14);
  await requireTargets(enabledHand(page), isMobile ? 44 : 0);
  await discardFirst(page, isMobile);
  await turn(page, 3);
  await expect(hand(page)).toHaveCount(13);
  await requireTargets(actions(page).getByRole('button'), isMobile ? 44 : 0);
  await leftClick(actions(page).getByRole('button', { name: 'チー', exact: true }), isMobile);
  await requireTargets(actions(page).getByRole('button'), isMobile ? 44 : 0);
  await leftClick(actions(page).locator('.action-chip--confirm'), isMobile);
  await turn(page, 4);
  await expect(hand(page)).toHaveCount(11);
  await expect(hand(page).and(page.locator('.is-drawn'))).toHaveCount(0);
  await expect(board(page).locator('.melds--self')).toBeVisible();
  await requireTargets(enabledHand(page), isMobile ? 44 : 0);
  await discardFirst(page, isMobile);
  await turn(page, 5);
  await expect(hand(page)).toHaveCount(11);
  await requireTargets(enabledHand(page), isMobile ? 44 : 0);

  const [first, ...later] = await frames(page);
  expect(first.rivals.map(tiles => tiles.length)).toEqual([13, 13, 13]);
  const counts = new Set([first, ...later].map(frame => `${frame.hand.length}+${Number(!!frame.draw)}`));
  for (const count of ['13+1', '13+0', '11+0', '10+0', '10+1']) expect(counts.has(count), count).toBe(true);
  expect(first.badge).not.toBeNull();
  expect(first.draw).not.toBeNull();
  const bottomGap = page.viewportSize()!.height - first.draw!.y - first.draw!.height;
  expect(bottomGap, 'room below the player tiles').toBeGreaterThanOrEqual(isMobile ? 14 : 28);
  later.forEach((frame, frameIndex) => {
    frame.hand.forEach((tile, index) => sameRect(tile, first.hand[index], `frame ${frameIndex + 1} hand slot ${index + 1}`));
    if (frame.draw) sameRect(frame.draw, first.draw!, `frame ${frameIndex + 1} reserved draw slot`);
    expect(frame.badge).not.toBeNull();
    sameRect(frame.badge!, first.badge!, `frame ${frameIndex + 1} tenpai indicator`);
    frame.rivals.forEach((tiles, player) => tiles.slice(0, first.rivals[player].length).forEach((tile, index) =>
      sameRect(tile, first.rivals[player][index], `frame ${frameIndex + 1} opponent ${player + 1} slot ${index + 1}`)));
  });
  for (let player = 0; player < first.rivals.length; player++) {
    expect(later.some(frame => frame.rivals[player].length === 14), `opponent ${player + 1} drew a tile`).toBe(true);
  }
});

test('earlier discards keep their positions when a third river row fills', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Checks the landscape long-river threshold.');
  await start(page, false, 19375, true);
  for (let decision = 1; decision < 14; decision++) {
    if (decision === 3) {
      await actions(page).getByRole('button', { name: 'チー', exact: true }).click();
      await actions(page).locator('.action-chip--confirm').click();
    } else await discardFirst(page, false);
    await turn(page, decision + 1);
  }
  const rivers = () => page.locator('.table-river').evaluateAll(elements => elements.map(river =>
    Array.from(river.querySelectorAll('.river-tile'), tile => {
      const { x, y, width, height } = tile.getBoundingClientRect();
      return { x, y, width, height };
    })));
  const before = await rivers();
  expect(before.map(river => river.length)).toEqual([12, 12, 12, 12]);
  await discardFirst(page, false);
  await turn(page, 15);
  const after = await rivers();
  expect(after.map(river => river.length)).toEqual([13, 13, 13, 13]);
  before.forEach((river, player) => river.forEach((tile, index) =>
    sameRect(after[player][index], tile, `river ${player + 1}, old discard ${index + 1}`)));
  await requireTargets(enabledHand(page));
});

test('ordinary alternatives are visible and detail works without first selecting a discard', async ({ page, isMobile }) => {
  await start(page, isMobile);
  const primary = live(page).locator('[data-live-role="focus"]');
  const alternative = live(page).locator('[data-live-role="alternative"]');
  await expect(primary).toBeVisible();
  await expect(alternative).toBeVisible();
  const primaryChoice = await primary.locator('.live-coach__choice strong').textContent();
  const alternateChoice = await alternative.locator('.live-coach__choice strong').textContent();
  expect(alternateChoice).not.toBe(primaryChoice);
  const compare = board(page).getByRole('button', { name: '候補を比較', exact: true });
  await requireTargets(compare, isMobile ? 44 : 0);
  const handPositions = () => hand(page).evaluateAll(tiles => tiles.map(tile => {
    const { x, y, width, height } = tile.getBoundingClientRect();
    return { x, y, width, height };
  }));
  const initialHand = await handPositions();
  await leftClick(compare, isMobile);
  const detail = board(page).locator('.coach-panel');
  await expect(detail).toBeVisible();
  const showAll = detail.getByRole('button', { name: /全候補/ });
  if (await showAll.count()) await leftClick(showAll, isMobile);
  await expect(detail.locator('[data-coach-action]')).toHaveCount(14);
  await expect(enabledHand(page).getByTestId('tile-advice')).toHaveCount(14);
  await requireTargets(enabledHand(page), isMobile ? 44 : 0);
  (await handPositions()).forEach((tile, index) => sameRect(tile, initialHand[index], `with comparison open, slot ${index + 1}`));
  await leftClick(detail.getByRole('button', { name: '助言を閉じる' }), isMobile);
  await expect(detail).toHaveCount(0);
  if (!isMobile) await expect(compare).toBeFocused();
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(0);
});

test('the tenpai preview and tile numbers do not move the indicator or commit a discard', async ({ page, isMobile }) => {
  await start(page, isMobile, 611);
  const badge = indicator(page);
  await expect(badge).toHaveAttribute('data-shanten', '0');
  await expect(badge).not.toHaveAttribute('data-preview');
  const initial = await badge.boundingBox();
  const breaksTenpai = hand(page).filter({ has: page.locator('[data-code="m7"]') }).first();
  const keepsTenpai = hand(page).filter({ has: page.locator('[data-code="z4"]') });
  await expect(breaksTenpai.getByTestId('tile-advice')).toHaveAttribute('data-shanten', '1');
  await expect(keepsTenpai.getByTestId('tile-advice')).toHaveAttribute('data-shanten', '0');
  if (!isMobile) {
    await breaksTenpai.hover();
    await expect(badge).toHaveAttribute('data-shanten', '1');
    await expect(badge).toHaveAttribute('data-preview', '');
    sameRect((await badge.boundingBox())!, initial!, 'tenpai preview');
    await keepsTenpai.hover();
    await expect(badge).toHaveAttribute('data-shanten', '0');
    sameRect((await badge.boundingBox())!, initial!, 'tenpai-preserving preview');
    await page.mouse.move(0, 0);
    await expect(badge).not.toHaveAttribute('data-preview');
  } else {
    // On touch, checking the alternatives must not require tapping a tile to discard it.
    await page.getByRole('button', { name: '候補を比較', exact: true }).tap();
    await expect(board(page).locator('.coach-panel')).toBeVisible();
    await expect(badge).toHaveAttribute('data-shanten', '0');
    sameRect((await badge.boundingBox())!, initial!, 'tenpai indicator after opening the comparison');
  }
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(0);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
});

test('the compact live summary leaves the active table readable in both orientations', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Checks the touch layouts including a short rotated screen.');
  await page.goto('./#practice');
  // Focus the slower second-man choice without committing it. This creates
  // three rows (focused choice, speed alternative, safety alternative), the
  // tallest compact summary and the case that previously overlapped a river.
  const choice = hand(page).filter({ has: page.locator('.mj-tile[data-code="m2"]') });
  await page.keyboard.press('Tab');
  await choice.focus();
  await expect(choice).toHaveAttribute('data-advice-focus', '');
  const rows = live(page).locator('[data-live-role]');
  await expect(rows).toHaveCount(3);
  for (const [width, height] of [[320, 568], [360, 640], [568, 320], [640, 360], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect(live(page)).toBeVisible();
    await expect(rows).toHaveCount(3);
    const covered = await live(page).evaluate(readout => {
      const box = readout.getBoundingClientRect();
      const shouldStayVisible = '.table-centre, .table-seat, .river-tile .mj-tile, .opponent-hand .mj-tile, ' +
        '.coach-trigger, .table-actions button, .hand-tile, [data-testid="tile-advice"], .tenpai-indicator';
      return Array.from(document.querySelectorAll(shouldStayVisible)).filter(entry => {
        const r = entry.getBoundingClientRect();
        return Math.min(r.right, box.right) - Math.max(r.left, box.left) > 2 &&
          Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > 2;
      }).map(entry => entry.getAttribute('data-code') ?? entry.className);
    });
    expect(covered, `covered at ${width}×${height}`).toEqual([]);
    await requireTargets(enabledHand(page), 44);
    const advice = enabledHand(page).getByTestId('tile-advice');
    await expect(advice).toHaveCount(14);
    const fitted = await advice.evaluateAll(entries => entries.every(entry => {
      const box = entry.getBoundingClientRect();
      const slot = entry.closest('button')!.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.left >= slot.left - 1 && box.right <= slot.right + 1 &&
        box.top >= 0 && box.bottom <= window.innerHeight;
    }));
    expect(fitted, `tile advice fits each slot at ${width}×${height}`).toBe(true);
  }
  await expect(page.getByTestId('human-river').locator('.river-tile')).toHaveCount(8);
});

test('coach typography, anchors, and tenpai display scale with the 16:9 table', async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, 'Compact touch breakpoints preserve readable text and touch targets.');
  await start(page, false);
  const viewports = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }];
  const measure = () => page.evaluate(() => {
    const bounds = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing table element ${selector}`);
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height, font: Number.parseFloat(getComputedStyle(element).fontSize) };
    };
    return {
      panel: bounds('.live-coach'),
      heading: bounds('.live-coach__header h2'),
      choice: bounds('.live-coach__choice strong'),
      metrics: bounds('.live-coach__metrics'),
      trigger: bounds('.coach-trigger'),
      indicator: bounds('[data-testid="tenpai-indicator"]'),
      hand: bounds('.hand-tile .mj-tile'),
    };
  });
  await page.setViewportSize(viewports[0]);
  const reference = await measure();
  expect(reference.heading.font).toBeGreaterThanOrEqual(16);
  expect(reference.choice.font).toBeGreaterThanOrEqual(16);
  expect(reference.metrics.font).toBeGreaterThanOrEqual(14);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const actual = await measure();
    const scale = viewport.width / viewports[0].width;
    for (const key of ['panel', 'trigger', 'indicator', 'hand'] as const) {
      // Text line boxes and rounded borders accumulate a few extra pixels in the content-sized live panel.
      sameRect(actual[key], reference[key], `${key} at ${viewport.width}×${viewport.height}`, scale, 2, key === 'panel' ? 4 : 2);
    }
    for (const key of ['heading', 'choice', 'metrics', 'trigger'] as const) {
      near(actual[key].font, reference[key].font * scale, 0.5, `${key} font at ${viewport.width}×${viewport.height}`);
    }
    await requireTargets(enabledHand(page));
    await page.screenshot({ path: testInfo.outputPath(`coach-${viewport.width}x${viewport.height}.png`) });
  }

  await page.setViewportSize(viewports[0]);
  await board(page).getByRole('button', { name: '候補を比較', exact: true }).click();
  const detail = board(page).locator('.coach-panel');
  const measureDetail = async () => ({
    panel: (await detail.boundingBox())!,
    titleFont: await detail.getByRole('heading', { level: 2 }).evaluate(element =>
      Number.parseFloat(getComputedStyle(element).fontSize)),
  });
  const detailReference = await measureDetail();
  expect(detailReference.titleFont).toBeGreaterThanOrEqual(16);
  for (const viewport of viewports.slice(1)) {
    await page.setViewportSize(viewport);
    const detailActual = await measureDetail();
    const scale = viewport.width / viewports[0].width;
    sameRect(detailActual.panel, detailReference.panel, `detail at ${viewport.width}×${viewport.height}`, scale, 2.5);
    near(detailActual.titleFont, detailReference.titleFont * scale, 0.5, `detail font at ${viewport.width}×${viewport.height}`);
    await requireTargets(enabledHand(page));
  }
});
