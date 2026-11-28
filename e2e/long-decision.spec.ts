import { expect, test, type Page } from '@playwright/test';

declare const process: { env: { MAHJONG_E2E_LONG_THINK?: string; MAHJONG_E2E_FULL_ESTIMATE?: string } };

const handFour = 'practice-hand-6-discard';
const drawnFive = 'practice-hand-13-discard';
const twoMan = 'practice-hand-0-discard';
const reactionBudget = 2_500;
const checkpoints = [0, 7_500, 15_000, 22_500, 30_000, 37_500, 45_000];

const observedBoard = (page: Page) => page.locator('.mahjong-board').evaluate(board => {
  const text = (selector: string) => [...board.querySelectorAll(selector)].map(element => element.textContent?.trim());
  const codes = (selector: string, parent: ParentNode = board) =>
    [...parent.querySelectorAll(selector)].map(element => element.getAttribute('data-code'));
  return {
    decision: board.getAttribute('data-decision-id'),
    hand: [...board.querySelectorAll('.human-hand [data-tile-id]')].map(element => ({
      id: element.getAttribute('data-tile-id'),
      code: element.querySelector('.mj-tile')?.getAttribute('data-code'),
      drawn: element.classList.contains('is-drawn'),
      legal: !element.matches(':disabled'),
    })),
    rivers: [...board.querySelectorAll('.table-river')].map(river => codes('.mj-tile', river)),
    melds: [...board.querySelectorAll('.melds')].map(melds => codes('.mj-tile', melds)),
    opposingHands: [...board.querySelectorAll('.opponent-hand')].map(hand => hand.querySelectorAll('.mj-tile').length),
    score: text('.table-seat .seat-reading b'),
    counts: text('.table-round, .table-turn, .table-counters > span, .dora-counters > span'),
    dora: codes('.dora-tiles .mj-tile:not(.dora-slot--empty)'),
  };
});

async function waitThrough(start: number, elapsed: number) {
  // This deliberately uses monotonic real time, not page.clock or fake timers.
  while (performance.now() - start < elapsed) {
    const remaining = Math.max(1, Math.ceil(elapsed - (performance.now() - start)));
    await new Promise<void>(resolve => setTimeout(resolve, remaining));
  }
}

test('a full 45 seconds of real deliberation with an active precision worker does not play the hand', async ({ page }, testInfo) => {
  test.skip(process.env.MAHJONG_E2E_LONG_THINK !== '1', 'Set MAHJONG_E2E_LONG_THINK=1 to use real wall time.');
  test.skip(testInfo.project.name !== 'desktop', 'One browser is sufficient for the real-time precision soak.');
  test.setTimeout(90_000);

  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./#practice');
  const before = await observedBoard(page);
  expect(before.hand).toHaveLength(14);
  const draw = before.hand.find(tile => tile.drawn && tile.code === 'p5')!;
  const heldFive = before.hand.find(tile => !tile.drawn && tile.code === 'p5')!;
  expect(draw.id).toBe('practice-hand-13');
  expect(heldFive.id).toBe('practice-hand-7');

  const open = page.getByRole('button', { name: '候補を比較', exact: true });
  await open.press('Enter');
  const panel = page.locator('.coach-panel');
  await expect(panel.locator('h2')).toBeFocused();
  const pair = panel.getByRole('region', { name: '二候補を比較' });
  const a = pair.getByRole('combobox', { name: '候補A' });
  const b = pair.getByRole('combobox', { name: '候補B' });
  await a.selectOption(twoMan);
  await b.selectOption(drawnFive);
  await a.selectOption(handFour);
  await pair.getByRole('button', { name: 'この二候補だけを試算' }).press('Enter');
  const estimate = pair.getByRole('region', { name: '二候補の推定局収支' });
  const precision = estimate.getByRole('button', { name: '精密解析（4,096局）' });
  const active = estimate.getByText(/^試算中 [1-9][0-9,]*\/4,096局$/);
  await precision.press('Enter');
  // Ensure the worker really did work before timing the pin control.
  await expect(active).toBeVisible({ timeout: 16_000 });
  const pinStart = performance.now();
  await a.press('Home', { timeout: reactionBudget });
  await expect(a).toBeFocused({ timeout: reactionBudget });
  await expect(estimate).toHaveAttribute('data-estimate-pin-a', twoMan, { timeout: reactionBudget });
  await expect(estimate.getByText('収支スコア未試算', { exact: false })).toBeVisible({ timeout: reactionBudget });
  const pinMs = performance.now() - pinStart;
  expect(pinMs).toBeLessThan(reactionBudget);
  await expect(estimate.locator('[data-estimate-balance]')).toHaveCount(0);

  await precision.press('Enter');
  await expect(estimate.getByRole('status').filter({ hasText: /^試算中 / })).toBeVisible();
  const idleStart = performance.now();
  const checked: number[] = [];
  // No input at all between checkpoints. Read each public value, not just a
  // single still-present heading or a duration whose timer could have advanced.
  for (const elapsed of checkpoints) {
    await waitThrough(idleStart, elapsed);
    await expect(panel).toBeVisible();
    await expect(estimate).toHaveAttribute('data-estimate-pin-b', drawnFive);
    expect(await observedBoard(page), `public snapshot at ${elapsed}ms`).toEqual(before);
    checked.push(Math.round(performance.now() - idleStart));
  }
  expect(checked.at(-1)).toBeGreaterThanOrEqual(45_000);

  const exitStart = performance.now();
  await a.press('Escape', { timeout: reactionBudget });
  await expect(panel).toHaveCount(0, { timeout: reactionBudget });
  await expect(open).toBeFocused({ timeout: reactionBudget });
  const exitMs = performance.now() - exitStart;
  expect(exitMs).toBeLessThan(reactionBudget);
  expect(await observedBoard(page)).toEqual(before);

  const action = page.locator(`button[data-tile-id="${draw.id}"]`);
  await expect(action).toBeEnabled();
  const own = page.getByTestId('human-river').locator('.river-tile');
  const ownBefore = await own.count();
  await action.press('Enter');
  await expect(own).toHaveCount(ownBefore + 1);
  await expect(own.last().locator('[data-code="p5"]')).toHaveCount(1);
  await expect(action).toHaveCount(0);
  await expect(page.locator(`button[data-tile-id="${heldFive.id}"] [data-code="p5"]`)).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: '練習結果' })).toBeVisible();
  expect(errors).toEqual([]);

  await testInfo.attach('real-time-checkpoints', {
    body: JSON.stringify({ checkpointMs: checked, pinResponseMs: Math.round(pinMs), panelExitMs: Math.round(exitMs) }),
    contentType: 'application/json',
  });
});

test('a pinned comparison reports only after all 4,096 shared rounds finish', async ({ page }, testInfo) => {
  test.skip(process.env.MAHJONG_E2E_FULL_ESTIMATE !== '1' || testInfo.project.name !== 'desktop',
    'Opt in with MAHJONG_E2E_FULL_ESTIMATE=1 on desktop.');
  test.setTimeout(245_000);
  await page.goto('./#practice');
  const before = await observedBoard(page);
  await page.getByRole('button', { name: '候補を比較', exact: true }).click();
  const pair = page.getByRole('region', { name: '二候補を比較' });
  await pair.getByRole('combobox', { name: '候補A' }).selectOption(twoMan);
  await pair.getByRole('combobox', { name: '候補B' }).selectOption(drawnFive);
  await pair.getByRole('combobox', { name: '候補A' }).selectOption(handFour);
  await pair.getByRole('button', { name: 'この二候補だけを試算' }).click();
  const estimate = pair.getByRole('region', { name: '二候補の推定局収支' });
  const start = performance.now();
  await estimate.getByRole('button', { name: '精密解析（4,096局）' }).click();
  await expect(estimate.getByRole('status').filter({ hasText: /^試算中 / })).toBeVisible();
  await expect(estimate.locator('[data-estimate-balance]')).toHaveCount(0);
  await expect(estimate.getByText('共通の仮想局 · 4,096局', { exact: true })).toBeAttached({ timeout: 220_000 });
  const rows = await estimate.locator('[data-estimate-balance]').evaluateAll(items => items.map(item => {
    const { estimateBalance, gain, loss, net, score } = (item as HTMLElement).dataset;
    return { id: estimateBalance, gain: Number(gain), loss: Number(loss), net: Number(net), score: Number(score) };
  }));
  expect(rows.map(row => row.id)).toEqual([handFour, drawnFive]);
  for (const row of rows) {
    expect(row.net).toBe(row.gain - row.loss);
    expect(row.score).toBeGreaterThanOrEqual(0);
    expect(row.score).toBeLessThanOrEqual(100);
  }
  expect(await observedBoard(page)).toEqual(before);
  await testInfo.attach('precision-comparison', { body: JSON.stringify({ ms: Math.round(performance.now() - start), rows }),
    contentType: 'application/json' });
});
