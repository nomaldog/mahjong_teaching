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
