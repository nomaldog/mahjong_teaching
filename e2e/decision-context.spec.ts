import { expect, test, type Page } from '@playwright/test';

const four = 'practice-hand-6-discard';
const drawnFive = 'practice-hand-13-discard';
const twoMan = 'practice-hand-0-discard';
const trigger = (page: Page) => page.getByRole('button', { name: '候補を比較', exact: true });
const compare = (page: Page) => page.getByRole('region', { name: '二候補を比較', exact: true });

async function expectVisibleChoiceNumbers(page: Page) {
  const pair = compare(page);
  for (const slot of ['A', 'B']) {
    const card = pair.locator(`[data-compare-slot="${slot}"]`);
    await expect(card).toBeInViewport({ ratio: 1 });
    const emphasis = await card.locator('.decision-pair__main small').evaluate(label => {
      const number = label.querySelector('strong')!;
      return parseFloat(getComputedStyle(number).fontSize) > parseFloat(getComputedStyle(label).fontSize);
    });
    expect(emphasis).toBe(true);
  }
  const covered = await page.locator('.coach-panel').evaluate(panel => {
    const boundary = panel.getBoundingClientRect();
    return [...document.querySelectorAll('.human-hand button[data-tile-id]')].filter(tile => {
      const rect = tile.getBoundingClientRect();
      return boundary.left < rect.right && boundary.right > rect.left && boundary.top < rect.bottom && boundary.bottom > rect.top;
    }).length;
  });
  expect(covered).toBe(0);
}

const frozenBoard = (page: Page) => page.locator('.mahjong-board').evaluate(board => {
  const face = (tile: Element) => tile.getAttribute('data-code');
  return {
    decision: board.getAttribute('data-decision-id'),
    hand: [...board.querySelectorAll('.human-hand button[data-tile-id]')].map(button =>
      [button.getAttribute('data-tile-id'), face(button.querySelector('.mj-tile')!), button.classList.contains('is-drawn')]),
    rivers: [...board.querySelectorAll('.table-river')].map(river => [...river.querySelectorAll('.mj-tile')].map(face)),
    scores: [...board.querySelectorAll('.table-seat .seat-reading b')].map(score => score.textContent),
    dora: [...board.querySelectorAll('.dora-tiles .mj-tile:not(.dora-slot--empty)')].map(face),
  };
});

test('keyboard pins two real discards, runs an exact 128-world comparison and then discards stale work', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Exercise the native keyboard and real numerical calculation once.');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('./#practice');
  await expect(page.getByRole('img', { name: '八萬', exact: true }).and(page.locator('.dora-tiles *'))).toBeVisible();
  await expect(page.locator('.table-dora__derived--landscape')).toHaveText('ドラ 九萬');
  const before = await frozenBoard(page);
  const open = trigger(page);
  await open.focus();
  await open.press('Enter');
  await expect(page.locator('.coach-panel h2')).toBeFocused();
  await expectVisibleChoiceNumbers(page);
  const context = page.getByRole('region', { name: '局面の判断材料' });
  await expect(context).toContainText('南家（子）');
  await expect(context).toContainText('山の残り 36枚');
  const publicFacts = context.getByLabel('持ち点・ドラ・相手の公開情報');
  await publicFacts.press('Enter');
  await expect(context.getByLabel('表示牌 八萬、ドラ 九萬')).toBeVisible();
  await publicFacts.press('Enter');

  const pair = compare(page);
  const a = pair.getByRole('combobox', { name: '候補A' });
  const b = pair.getByRole('combobox', { name: '候補B' });
  await a.press('Home');
  await expect(a).toHaveValue(twoMan);
  await b.press('End');
  await expect(b).toHaveValue(drawnFive);
  await expect(b.locator('option:checked')).toHaveText('ツモ・五筒');
  const aimFour = async () => {
    await a.press('Home');
    for (let index = 0; index < 6; index++) await a.press('ArrowDown');
    await expect(a).toHaveValue(four);
  };
  await aimFour();
  await expect(pair.locator('[data-compare-slot="A"]')).toContainText('待ち 最大4枚');
  await expect(pair.locator('[data-compare-slot="B"]')).toContainText('待ち 最大8枚');
  const paths = pair.getByRole('region', { name: '二候補の打点の道' });
  const pathsButton = pair.getByRole('button', { name: '打点の道' });
  await expect(paths).toHaveCount(0);
  await pathsButton.press('Enter');
  await expect(paths.getByRole('listitem')).toHaveCount(2);
  await expect(paths).toContainText('A · 四筒切り');
  await expect(paths).toContainText('B · 五筒切り');
  await expect(paths).toContainText(/\d[\d,]*点/);
  await pathsButton.press('Enter');
  await pair.getByRole('button', { name: '相手別の守備根拠' }).press('Enter');
  const evidence = pair.getByLabel('候補A 北家 現物の根拠');
  await evidence.press('Enter');
  await expect(evidence.locator('..')).toContainText('北家にはこの牌でロンされません');

  await pair.getByText('この二候補だけを試算', { exact: true }).press('Enter');
  const estimate = pair.getByRole('region', { name: '二候補の推定局収支' });
  await expect(estimate).toHaveAttribute('data-estimate-pin-a', four);
  await expect(estimate).toHaveAttribute('data-estimate-pin-b', drawnFive);
  await estimate.getByRole('button', { name: '試算（128局）' }).press('Enter');
  await expect(estimate.getByText('共通の仮想局 · 128局', { exact: true })).toBeVisible({ timeout: 18_000 });
  const rows = await estimate.locator('[data-estimate-balance]').evaluateAll(items => items.map(item => {
    const { estimateBalance, gain, loss, net, score, scoreLow, scoreHigh } = (item as HTMLElement).dataset;
    return { id: estimateBalance, gain: Number(gain), loss: Number(loss), net: Number(net),
      score: Number(score), low: Number(scoreLow), high: Number(scoreHigh) };
  }));
  await expect(estimate.getByRole('list', { name: '同じ局面条件での候補差' })).toContainText('差し引きの差（A − B）');
  expect(rows.map(row => row.id)).toEqual([four, drawnFive]);
  for (const row of rows) {
    expect(row.net).toBe(row.gain - row.loss);
    expect(row.score).toBeGreaterThanOrEqual(row.low);
    expect(row.score).toBeLessThanOrEqual(row.high);
    expect(row.score).toBeGreaterThanOrEqual(0);
    expect(row.score).toBeLessThanOrEqual(100);
  }

  await estimate.getByRole('button', { name: '精密解析（4,096局）' }).press('Enter');
  await expect(estimate.getByText(/^試算中 /)).toBeVisible();
  await a.press('Home');
  await expect(estimate).toHaveAttribute('data-estimate-pin-a', twoMan);
  await expect(estimate.getByText('収支スコア未試算', { exact: false })).toBeVisible();
  await expect(estimate.locator('[data-estimate-balance]')).toHaveCount(0);
  await aimFour();
  await expect(estimate.getByText('収支スコア未試算', { exact: false })).toBeVisible();
  await expect(estimate.getByText(/^試算中 /)).toHaveCount(0);
  await a.press('Escape');
  await expect(pair).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(await frozenBoard(page)).toEqual(before);
});

test('portrait touch can compare and read evidence at both narrow widths without altering the board', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Run with touch targets and the compact portrait hand.');
  for (const viewport of [{ width: 360, height: 640 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    await page.goto('./#practice');
    const before = await frozenBoard(page);
    await trigger(page).tap();
    const pair = compare(page);
    const a = pair.getByRole('combobox', { name: '候補A' });
    const b = pair.getByRole('combobox', { name: '候補B' });
    await expectVisibleChoiceNumbers(page);
    // Playwright uses selectOption for the device-native select popup.
    await a.selectOption(twoMan);
    await b.selectOption(drawnFive);
    await a.selectOption(four);
    await expect(pair.locator('[data-compare-slot="A"]')).toHaveAttribute('data-compare-code', 'p4');
    await expect(pair.locator('[data-compare-slot="B"]')).toHaveAttribute('data-compare-code', 'p5');
    await pair.getByRole('button', { name: '相手別の守備根拠' }).tap();
    const evidence = pair.getByLabel('候補A 北家 現物の根拠');
    await evidence.tap();
    await expect(evidence.locator('..').locator('p')).toBeVisible();
    const layout = await page.locator('.coach-body').evaluate(body => [body.clientWidth, body.scrollWidth]);
    expect(layout[1]).toBeLessThanOrEqual(layout[0] + 1);
    await page.getByRole('button', { name: '助言を閉じる' }).tap();
    expect(await frozenBoard(page)).toEqual(before);
  }
});

test('tablet and short landscape keep the actual dora, score and essential compare figures readable', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Exercise the coarse-pointer landscape and tablet portrait layouts.');
  for (const viewport of [{ width: 768, height: 1024 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.goto('./#practice');
    const dora = page.locator('.table-dora__derived:visible');
    await expect(dora).toHaveText('ドラ 九萬');
    expect(await dora.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(10);

    const overlap = await page.locator('.table-seat--self').evaluate(score => {
      const s = score.getBoundingClientRect();
      const badge = document.querySelector('.tenpai-indicator')!.getBoundingClientRect();
      return s.left < badge.right && s.right > badge.left && s.top < badge.bottom && s.bottom > badge.top;
    });
    expect(overlap).toBe(false);

    const open = trigger(page);
    await open.tap();
    const pair = compare(page);
    for (const slot of ['A', 'B']) {
      await expect(pair.locator(`[data-compare-slot="${slot}"] .decision-pair__main`)).toBeInViewport({ ratio: 1 });
    }
    const cover = await page.locator('.coach-panel').evaluate(panel => {
      const p = panel.getBoundingClientRect();
      const result = [...document.querySelectorAll('.coach-trigger, .human-hand button[data-tile-id]')].some(target => {
        const r = target.getBoundingClientRect();
        return r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top;
      });
      return { result, scroll: document.documentElement.scrollHeight > innerHeight + 1 };
    });
    expect(cover).toEqual({ result: false, scroll: false });
    await open.tap();
    await expect(pair).toHaveCount(0);
  }
});

test('point effects retain their signed values, respect reduced motion and stay neutral if evidence is held', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Exercise deterministic display branches once; the preceding test uses the real worker.');
  await page.addInitScript(() => {
    type Interval = { low: number; high: number; half: number };
    const interval = (low: number, high: number): Interval => ({ low, high, half: (high - low) / 2 });
    class OutcomeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      terminate() { /* control is synchronous; no running job to clean up */ }
      postMessage(message: { budget: string; candidates: { action: { id: string } }[] }) {
        const [a, b] = message.candidates.map(candidate => candidate.action.id);
        const uncertain = message.budget === 'deep';
        const scarce = a === 'practice-hand-0-discard';
        const sample = (id: string, mean: number, points: Interval) => ({
          id, mean, interval: points,
          gainMean: 4_000 + mean, lossMean: 4_000, gainHits: 12, lossHits: 10,
          gainInterval: interval(2_500, 7_500), lossInterval: interval(3_500, 4_500), riichiPaidMean: 0,
          won: 12, dealtIn: 4, immediate: 0, immediateSeats: [0, 0, 0, 0],
          winInterval: interval(.05, .25), dealInInterval: interval(.01, .1),
        });
        const first = scarce ? 120 : uncertain ? 600 : 3_000;
        const second = uncertain ? -800 : -1_000;
        const candidates = [
          sample(a, first, scarce ? interval(25, 215) : uncertain ? interval(-200, 1_400) : interval(2_500, 3_500)),
          sample(b, second, uncertain ? interval(-800, -800) : interval(-1_200, -800)),
        ];
        const pairBand = scarce ? interval(80, 2_160) : uncertain ? interval(-400, 3_200) : interval(3_800, 4_200);
        const differences = [{ a, b, mean: first - second, interval: pairBand, winRateDelta: 0, dealInRateDelta: 0 }];
        const result = message.budget === 'precise'
          ? { status: 'held', reason: 'time', n: 32, target: 4_096 }
          : { status: 'complete', n: uncertain ? 1_024 : 128, candidates, differences };
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { type: 'result', result } })));
      }
    }
    window.Worker = OutcomeWorker as unknown as typeof Worker;
  });

  await page.goto('./#practice');
  await trigger(page).click();
  const pair = compare(page);
  await pair.getByRole('button', { name: 'この二候補だけを試算' }).click();
  const estimate = pair.getByRole('region', { name: '二候補の推定局収支' });
  const results = estimate.locator('.estimate-balance');
  const difference = estimate.locator('.estimate-pair');
  await estimate.getByRole('button', { name: '試算（128局）', exact: true }).click();
  await expect(results.first()).toHaveAttribute('data-point-direction', 'plus');
  await expect(results.first()).toHaveAttribute('data-point-strength', 'strong');
  await expect(results.last()).toHaveAttribute('data-point-direction', 'minus');
  await expect(results.last()).toHaveAttribute('data-point-strength', 'medium');
  await expect(results.first().locator('.estimate-balance-net dd')).toHaveText('+3,000点');
  await expect(results.last().locator('.estimate-balance-net dd')).toHaveText('-1,000点');
  await expect(difference).toHaveAttribute('data-point-strength', 'strong');
  await expect(difference.locator('strong')).toHaveText('約+4,000点');
  expect(await difference.evaluate(element => getComputedStyle(element).animationName)).toBe('estimate-point-arrival');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await difference.evaluate(element => getComputedStyle(element).animationName)).toBe('none');
  await expect(difference).toHaveAttribute('data-point-direction', 'plus');

  await estimate.getByRole('button', { name: '精密解析（4,096局）' }).click();
  await expect(estimate.getByText(/^推定保留。/)).toBeVisible();
  await expect(estimate.locator('[data-point-direction]:not([data-point-direction="neutral"])')).toHaveCount(0);
  await expect(difference.locator('strong')).toHaveText('約+4,000点');

  await estimate.getByRole('button', { name: '追加解析（1,024局）' }).click();
  await expect(results.first().locator('.estimate-balance-net dd')).toHaveText('+600点');
  await expect(results.first()).toHaveAttribute('data-point-strength', 'none');
  await expect(results.last()).toHaveAttribute('data-point-strength', 'none');
  await expect(difference).toHaveAttribute('data-point-strength', 'none');

  await pair.getByRole('combobox', { name: '候補A' }).selectOption(twoMan);
  await estimate.getByRole('button', { name: '試算（128局）', exact: true }).click();
  await expect(results.first()).toHaveAttribute('data-point-direction', 'plus');
  await expect(results.first()).toHaveAttribute('data-point-strength', 'subtle');
  await expect(difference).toHaveAttribute('data-point-strength', 'none');
  await expect(difference).toContainText('差し引きの優劣は保留');
});
