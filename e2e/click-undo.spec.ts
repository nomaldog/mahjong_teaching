import { expect, test, type Locator, type Page } from '@playwright/test';
import example from '../docs/decision-example.json' with { type: 'json' };

const { expectedDiscards } = example;

const board = (page: Page) => page.locator('.mahjong-board');
const hand = (page: Page) => board(page).locator('button[data-tile-id]');
const enabledHand = (page: Page) => hand(page).and(page.locator(':enabled'));
const river = (page: Page) => page.getByTestId('human-river').locator('.river-tile');
const undo = (page: Page) => page.getByRole('button', { name: /^待った/ });
const byCode = (page: Page, code: string) => hand(page).filter({ has: page.locator(`.mj-tile[data-code="${code}"]`) });
const activate = (button: Locator, touch: boolean) => touch ? button.tap() : button.click();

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
  await activate(page.getByRole('button', { name: '四人東風を始める' }), touch);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
  await expect(enabledHand(page)).toHaveCount(14);
}

async function resume(page: Page, touch: boolean, decision: string) {
  await page.reload();
  await activate(page.getByRole('button', { name: '続きから' }), touch);
  await expect(board(page)).toHaveAttribute('data-decision-id', decision);
}

async function position(page: Page) {
  return board(page).evaluate(table => {
    const codes = (root: Element, selector: string) => Array.from(root.querySelectorAll(selector), tile => tile.getAttribute('data-code'));
    return {
      id: table.getAttribute('data-decision-id'),
      round: table.querySelector('.table-round')?.textContent,
      counters: table.querySelector('.table-counters')?.textContent,
      scores: Array.from(table.querySelectorAll('.table-seat'), seat => seat.getAttribute('aria-label')),
      opponents: Array.from(table.querySelectorAll('.opponent-hand'), row => row.querySelectorAll('.mj-tile--back').length),
      rivers: Array.from(table.querySelectorAll('.table-river'), row => Array.from(row.querySelectorAll('.river-tile'), tile => ({
        code: tile.querySelector('.mj-tile')?.getAttribute('data-code'),
        called: tile.classList.contains('river-tile--called'),
        riichi: tile.classList.contains('river-tile--declaration'),
      }))),
      melds: Array.from(table.querySelectorAll('.melds'), row => codes(row, '.mj-tile')),
      dora: codes(table, '.dora-tiles .mj-tile:not(.mj-tile--back)'),
      hand: Array.from(table.querySelectorAll('button[data-tile-id]'), tile => ({
        id: tile.getAttribute('data-tile-id'),
        code: tile.querySelector('.mj-tile')?.getAttribute('data-code'),
        drawn: tile.classList.contains('is-drawn'),
      })),
    };
  });
}

async function noUndo(page: Page) {
  await expect(undo(page).and(page.locator(':enabled'))).toHaveCount(0);
}

test('each physical tile shows its own verified shanten and ukeire on the hand', async ({ page }) => {
  await page.goto('./#practice');
  const tiles = enabledHand(page);
  await expect(tiles).toHaveCount(14);
  await expect(tiles.getByTestId('tile-advice')).toHaveCount(14);
  await expect(byCode(page, 'p5')).toHaveCount(2);
  await expect(byCode(page, 'p5').and(page.locator('.is-drawn'))).toHaveCount(1);
  await expect(byCode(page, 's5')).toHaveCount(2);
  for (const tile of await tiles.all()) {
    const code = await tile.locator('.mj-tile').getAttribute('data-code');
    const expected = expectedDiscards[code as keyof typeof expectedDiscards];
    expect(expected, `independently calculated fixture value for ${code}`).toBeDefined();
    const shanten = expected.sh;
    const ukeire = Object.values(expected.waits).reduce((sum, count) => sum + (count ?? 0), 0);
    const advice = tile.getByTestId('tile-advice');
    await expect(advice).toBeVisible();
    await expect(advice).toHaveAttribute('data-shanten', String(shanten));
    await expect(advice).toHaveAttribute('data-ukeire', String(ukeire));
    await expect(advice).toContainText(new RegExp(`(?<!\\d)${shanten}(?!\\d)`));
    await expect(advice).toContainText(new RegExp(`(?<!\\d)${ukeire}(?!\\d)`));
  }
  await expect(river(page)).toHaveCount(8);
});

test('riichi badges distinguish legal declaration tiles from unavailable discards', async ({ page, isMobile }) => {
  await start(page, isMobile, 611);
  const actions = board(page).locator('.table-actions');
  await activate(actions.getByRole('button', { name: '立直', exact: true }), isMobile);
  await expect(enabledHand(page)).toHaveCount(2);
  await expect(enabledHand(page).getByTestId('tile-advice').and(page.locator('[data-shanten="0"][data-ukeire]'))).toHaveCount(2);
  const disabled = hand(page).and(page.locator(':disabled'));
  await expect(disabled).toHaveCount(12);
  await expect(disabled.locator('[data-advice-unavailable]')).toHaveCount(12);
  await expect(disabled.locator('[data-shanten], [data-ukeire]')).toHaveCount(0);
  await activate(actions.getByRole('button', { name: '立直をやめる', exact: true }), isMobile);
  await expect(enabledHand(page).getByTestId('tile-advice')).toHaveCount(14);
  await expect(river(page)).toHaveCount(0);
});

test('one click immediately discards, and practice undo from the result restores both physical copies', async ({ page, isMobile }) => {
  await page.goto('./#practice');
  const draw = byCode(page, 'p5').and(page.locator('.is-drawn'));
  await expect(draw).toBeEnabled();
  const before = await position(page);
  await activate(draw, isMobile);
  await expect(river(page)).toHaveCount(9);
  await expect(river(page).last().locator('[data-code="p5"]')).toHaveCount(1);
  await expect(byCode(page, 'p5')).toHaveCount(1);
  const result = page.getByRole('dialog', { name: '練習結果' });
  await expect(result).toBeVisible();
  await activate(result.getByRole('button', { name: /^待った/ }), isMobile);
  await expect(result).toHaveCount(0);
  await expect(draw).toBeEnabled();
  await expect.poll(() => position(page)).toEqual(before);
  await noUndo(page);
});

test('the result explains a concrete shape and defense tradeoff before advanced estimates', async ({ page, isMobile }) => {
  await page.goto('./#practice');
  await activate(byCode(page, 'p4'), isMobile);
  const result = page.getByRole('dialog', { name: '練習結果' });
  const recap = result.getByRole('region', { name: '打牌のふり返り' });
  await expect(recap).toBeVisible();
  await expect(recap.getByRole('listitem').filter({ hasText: '四筒を切る' })).toContainText('待ち最大4枚');
  await expect(recap.getByRole('listitem').filter({ hasText: '五筒を切る' })).toContainText('待ち最大8枚');
  await expect(recap).toContainText('五筒は北家の現物と確認できません');
  await expect(recap).toHaveAttribute('data-review-verdict', 'tradeoff');
  await expect(recap).toHaveAttribute('data-review-emphasis', 'none');
  await expect(recap).toContainText('次に試すこと');
  await expect(recap).not.toContainText('ミス');
});

test('saved undo survives the next draw and replays exactly before choosing a different discard', async ({ page, isMobile }) => {
  await start(page, isMobile);
  await noUndo(page);
  const before = await position(page);
  const opening = before.hand[0];
  const alternative = before.hand.find(tile => tile.code !== opening.code)!;
  const atId = (id: string | null) => hand(page).and(page.locator(`[data-tile-id="${id}"]`));
  await activate(atId(opening.id), isMobile);
  await expect(river(page)).toHaveCount(1);
  await expect(river(page).last().locator(`[data-code="${opening.code}"]`)).toHaveCount(1);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd2');
  await expect(undo(page)).toBeEnabled();
  const nextDraw = await position(page);
  expect(nextDraw.rivers.slice(1).some(row => row.length > 0)).toBe(true);

  await resume(page, isMobile, 'd2');
  await expect.poll(() => position(page)).toEqual(nextDraw);
  await activate(undo(page), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
  await expect.poll(() => position(page)).toEqual(before);
  await noUndo(page);

  await resume(page, isMobile, 'd1');
  await expect.poll(() => position(page)).toEqual(before);
  await noUndo(page);
  await activate(atId(opening.id), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd2');
  await expect.poll(() => position(page)).toEqual(nextDraw);

  await activate(undo(page), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
  await activate(atId(alternative.id), isMobile);
  await expect(river(page)).toHaveCount(1);
  await expect(river(page).last().locator(`[data-code="${alternative.code}"]`)).toHaveCount(1);
  await expect(undo(page)).toBeEnabled();
});

test('a confirmed call clears the previous discard undo', async ({ page, isMobile }) => {
  await start(page, isMobile);
  await activate(enabledHand(page).first(), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd2');
  await activate(enabledHand(page).first(), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd3');
  await expect(undo(page)).toBeEnabled();
  const actions = board(page).locator('.table-actions');
  await activate(actions.getByRole('button', { name: 'チー', exact: true }), isMobile);
  await activate(actions.locator('.action-chip--confirm'), isMobile);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd4');
  await expect(board(page).locator('.melds--self')).toBeVisible();
  await noUndo(page);
});

test('readings can be enabled and the in-table guide lists this round’s yakuhai without playing', async ({ page, isMobile }) => {
  await start(page, isMobile);
  const menu = page.getByRole('dialog', { name: '対局メニュー' });
  await activate(page.getByRole('button', { name: '対局メニュー', exact: true }), isMobile);
  await menu.getByLabel('牌の読み方').selectOption('on');
  await activate(menu.getByRole('button', { name: '役・役牌一覧' }), isMobile);
  const guide = page.getByRole('dialog', { name: '役・役牌一覧' });
  const current = guide.getByRole('region', { name: 'この局の役牌' });
  await expect(current.locator('[data-yakuhai="z1"]')).toContainText(/場風・自風\s*\/\s*2翻/);
  await expect(current.locator('[data-yakuhai="z5"]')).toContainText(/三元牌\s*\/\s*1翻/);
  await expect(current.getByRole('listitem')).toHaveCount(4); // East appears once as both the round and seat wind.
  await expect(guide).toContainText('それだけでは和了できません');
  await activate(guide.getByRole('button', { name: '閉じる', exact: true }), isMobile);
  await activate(menu.getByRole('button', { name: '閉じる', exact: true }), isMobile);
  await expect(hand(page).getByTestId('tile-reading')).toHaveCount(14);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd1');
  await expect(river(page)).toHaveCount(0);
});

test('a real ron animates to exact settlement totals and separates yaku, hand points, and the riichi stick', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The fixed seeded winning route tests full settlement once; touch and desktop share the result.');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await start(page, false, 14, true);
  const click = (id: string) => hand(page).and(page.locator(`[data-tile-id="${id}"]`)).click();
  const action = (name: string) => board(page).locator('.table-actions').getByRole('button', { name, exact: true });
  for (const id of ['hand-0-d1-0', 'hand-0-d2-13', 'hand-0-d3-5']) await click(id);
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd4');
  await action('見送る').click();
  await action('立直').click();
  await click('hand-0-d5-6');
  await click('hand-0-d6-13');
  await expect(board(page)).toHaveAttribute('data-decision-id', 'd7');
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('.settlement-score-panel[data-settled="false"]')) {
        document.documentElement.dataset.testObservedSettlementMotion = 'true';
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await action('ロン').click();
  const netScore = page.getByRole('dialog').locator('[data-result-change]');
  await expect(netScore).toBeInViewport();
  await expect(netScore).toHaveAttribute('data-result-change', '12000');
  await expect(netScore).toHaveAttribute('data-direction', 'plus');
  await expect(netScore).toHaveAttribute('data-strength', 'strong');
  expect(await netScore.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('own-result-emphasis');
  await expect(netScore.locator('.own-result-score__net')).toContainText('+12,000点');
  await expect(netScore).toContainText('局前25,000点');
  await expect(netScore).toContainText('37,000点');
  // A dealer win increases the next round's honba, but the summary and any
  // review should still describe the just-settled hand.
  await expect(page.getByRole('heading', { name: '打牌のふり返り' })).toBeVisible();
  const settlement = page.getByTestId('round-settlement');
  const winner = settlement.getByRole('region', { name: 'あなたのロン' });
  const yaku = winner.getByRole('list', { name: '成立した役' });
  for (const [name, count] of [['立直', 1], ['七対子', 2], ['裏ドラ', 2]]) {
    await expect(yaku.getByRole('listitem').filter({ hasText: String(name) })).toContainText(`${count}翻`);
  }
  await expect(winner.getByRole('img', { name: '和了牌 南' })).toBeVisible();
  await expect(winner.locator('.settlement-formula')).toContainText(/25符\s*5翻\s*満貫/);
  await expect(winner.locator('.settlement-formula')).toContainText('12,000点');
  await expect(winner.locator('.settlement-formula')).toContainText('+1,000点');
  await expect(winner.locator('.settlement-win-total')).toHaveAttribute('aria-label', '受け取り 13,000点');
  await expect(page.locator('html')).toHaveAttribute('data-test-observed-settlement-motion', 'true');
  await settlement.locator('.settlement-score-panel').scrollIntoViewIfNeeded();
  await expect(settlement.locator('.settlement-score-panel')).toHaveAttribute('data-settled', 'true');
  const row = settlement.locator('[data-score-seat="0"]');
  await expect(row).toHaveAttribute('data-before', '24000');
  await expect(row).toHaveAttribute('data-delta', '13000');
  await expect(row.locator('.settlement-score-current')).toHaveText('37,000');
  await expect(settlement.locator('[data-score-seat="2"] .settlement-score-current')).toHaveText('13,000');
  await noUndo(page);
});

test('an actual loss remains signed and strongly marked without motion when reduced motion is requested', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page, isMobile, 5, true);
  for (let turn = 1; turn <= 8; turn++) {
    await activate(enabledHand(page).and(page.locator(`[data-tile-id="hand-0-d${turn}-0"]`)), isMobile);
  }
  const result = page.getByRole('dialog', { name: '上家のロン' });
  const net = result.locator('[data-result-change]');
  await expect(net).toBeInViewport();
  await expect(net).toHaveAttribute('data-direction', 'minus');
  await expect(net).toHaveAttribute('data-strength', 'strong');
  await expect(net.locator('.own-result-score__net')).toContainText('-8,000点');
  expect(await net.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('none');
});
