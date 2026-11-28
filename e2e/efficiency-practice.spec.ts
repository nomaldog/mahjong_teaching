import { expect, test, type Locator } from '@playwright/test';

test('efficiency drills teach one shape decision at a time without changing the saved match', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const pick = (button: Locator) => isMobile ? button.tap() : button.click();
  const board = page.getByRole('region', { name: '麻雀卓' });
  const tiles = board.locator('.human-hand button[data-tile-id]:enabled');
  const byFace = (code: string) => tiles.filter({ has: page.locator(`.mj-tile[data-code="${code}"]`) }).first();
  const digest = () => board.evaluate(node => ({
    decision: node.getAttribute('data-decision-id'),
    hand: [...node.querySelectorAll('.human-hand button[data-tile-id]')].map(tile => tile.getAttribute('data-tile-id')),
    discards: [...node.querySelectorAll('.table-river .mj-tile')].map(tile => tile.getAttribute('data-code')),
    scores: node.querySelector('.table-scoreboard')?.textContent,
  }));
  await page.goto('./');
  await pick(page.getByRole('button', { name: '四人東風を始める' }));
  // Depending on the opening dealer, the first durable human decision can
  // be a call window instead of a discard. Preserve whichever was reached.
  await expect(board).toHaveAttribute('data-decision-id', /^d\d+$/, { timeout: 15_000 });
  const match = await digest();
  await pick(page.getByRole('button', { name: '対局メニュー' }));
  await pick(page.getByRole('button', { name: '対局を中断', exact: true }));
  await pick(page.getByRole('button', { name: '牌効率を練習' }));
  await expect(page).toHaveURL(/#efficiency$/);
  const feedback = page.locator('[data-efficiency-verdict]');
  const chosen = feedback.locator('[data-efficiency-card="chosen"]');
  const best = feedback.locator('[data-efficiency-card="best"]');
  const next = page.getByRole('button', { name: '次の問題へ' });

  await expect(board).toHaveAttribute('data-efficiency-drill', '1');
  await expect(board.locator('.table-turn')).toHaveText('まず向聴数を進める');
  await expect(tiles).toHaveCount(14);
  await expect(board.getByTestId('tile-advice')).toHaveCount(0);
  await expect(board.getByTestId('live-coach')).toHaveCount(0);
  await expect(board.getByRole('group', { name: '四家の点棒' })).toHaveCount(0);
  const first = await digest();
  await pick(byFace('m1'));
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'shanten');
  await expect(chosen).toHaveClass(/efficiency-result__choice--improve/);
  await expect(best).toHaveClass(/efficiency-result__choice--positive/);
  await expect(chosen).toContainText('2向聴');
  await expect(best).toContainText('1向聴');
  await expect(feedback.getByRole('list', { name: '同率の最速候補' })).toContainText('東切り');
  await expect(feedback.getByRole('list', { name: '同率の最速候補' })).toContainText('南切り');
  const retry = page.getByRole('button', { name: 'もう一度' });
  await expect(retry).toBeInViewport();
  expect(await page.locator('dialog .dialog-scroll').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await pick(retry);
  expect(await digest()).toEqual(first);
  // The alternative of the same shanten and ukeire is accepted, not treated as a miss.
  await pick(byFace('z2'));
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'best');
  await expect(chosen).toHaveClass(/efficiency-result__choice--positive/);
  await pick(next);

  await expect(board).toHaveAttribute('data-efficiency-drill', '2');
  await expect(feedback).toHaveCount(0);
  await pick(byFace('s2'));
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'ukeire');
  await expect(chosen).toContainText('43枚');
  await expect(best).toContainText('55枚');
  await pick(next);

  await expect(board).toHaveAttribute('data-efficiency-drill', '3');
  await expect(board.locator('.table-river .mj-tile[data-code="z2"]')).toHaveCount(3);
  await pick(byFace('z1'));
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'ukeire');
  await expect(chosen).toContainText('0枚');
  await pick(chosen.getByText('待ちの内訳', { exact: true }));
  const exhausted = chosen.getByRole('list', { name: '東切りの待ち' });
  await expect(exhausted.getByRole('img', { name: '南' })).toBeVisible();
  await expect(exhausted).toContainText('4枚とも見えている');
  await pick(retry);
  await pick(byFace('z2'));
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'best');
  await expect(chosen).toContainText('3枚');
  await pick(next);

  await expect(board).toHaveAttribute('data-efficiency-drill', '4');
  await pick(tiles.filter({ has: page.locator('.mj-tile[data-code="p5"]') }).last());
  await expect(feedback).toHaveAttribute('data-efficiency-verdict', 'best');
  await expect(chosen).toContainText('8枚');
  await expect(page.getByTestId('efficiency-completion')).toContainText('1/4');
  await pick(page.getByRole('button', { name: '対局選択へ', exact: true }));
  await pick(page.getByRole('button', { name: '続きから' }));
  await expect(board).toHaveAttribute('data-decision-id', match.decision!);
  expect(await digest()).toEqual(match);
});

test('the hand regains keyboard focus after retrying or advancing a drill', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard drill navigation uses the desktop project.');
  await page.goto('./#efficiency');
  const board = page.getByRole('region', { name: '麻雀卓' });
  const hand = board.locator('.human-hand button[data-tile-id]:enabled');
  const result = page.getByRole('dialog');
  const next = result.getByRole('button', { name: '次の問題へ' });

  await hand.first().focus();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(result.getByRole('button', { name: 'もう一度' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(board).toHaveAttribute('data-efficiency-drill', '1');
  await expect(hand.first()).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(hand.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(board).toHaveAttribute('data-efficiency-drill', '2');
  await expect(hand.first()).toBeFocused();
});

test('two-times text fits drill feedback and keeps live rivers clear on a narrow viewport', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const pick = (button: Locator) => isMobile ? button.tap() : button.click();
  const enlarge = () => page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.goto('./#efficiency');
  const drillFont = await enlarge();
  await pick(page.locator('.human-hand button:enabled').first());
  const feedback = page.getByRole('dialog');
  await expect(feedback).toContainText('2向聴');
  await expect(feedback).toContainText('1向聴');
  const bounds = await feedback.evaluate(dialog => {
    const body = dialog.querySelector('.dialog-scroll')!;
    const footer = dialog.querySelector('.dialog-fixed-footer')!;
    return {
      overflow: Math.max(body.scrollWidth - body.clientWidth, footer.scrollWidth - footer.clientWidth),
      labelsFit: [...footer.querySelectorAll('button')].every(button => {
        const box = button.getBoundingClientRect();
        const label = document.createRange();
        label.selectNodeContents(button);
        return [...label.getClientRects()].every(text => text.left >= box.left - 1 && text.right <= box.right + 1
          && text.top >= box.top - 1 && text.bottom <= box.bottom + 1);
      }),
    };
  });
  expect(bounds.overflow).toBeLessThanOrEqual(1);
  expect(bounds.labelsFit).toBe(true);
  await expect(feedback.getByRole('button', { name: '次の問題へ' })).toBeInViewport();

  await drillFont.evaluate(style => { style.parentNode?.removeChild(style); });
  await page.goto('./#practice');
  const board = page.getByRole('region', { name: '麻雀卓' });
  const summary = board.getByTestId('live-coach');
  await expect(summary).toBeVisible();
  await enlarge();
  await expect(summary).toBeHidden();
  await expect(board.getByTestId('tile-advice')).toHaveCount(14);
  const compare = board.getByRole('button', { name: '候補を比較' });
  await expect(compare).toBeInViewport();
  await pick(compare);
  await expect(board.getByRole('region', { name: '二候補を比較' })).toBeVisible();
});
