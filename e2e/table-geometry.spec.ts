import { expect, test, type Page } from '@playwright/test';

type Face = {
  group: string; turned: boolean; x: number; y: number; w: number; h: number;
  axis: number; angleError: number; scale: number; planar: boolean;
};

async function faces(page: Page, selector: string): Promise<Face[]> {
  return page.locator('.mahjong-board').evaluate((board, css) => [...board.querySelectorAll(css)].map(tile => {
    const { x, y, width: w, height: h } = tile.getBoundingClientRect();
    let matrix = new DOMMatrix();
    for (let node: Element | null = tile; node && node !== board; node = node.parentElement) {
      const transform = getComputedStyle(node).transform;
      if (transform !== 'none') matrix.preMultiplySelf(new DOMMatrix(transform));
    }
    const angle = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI;
    const quarter = Math.round(angle / 90);
    return { group: tile.closest('.table-river, .opponent-hand, .melds')?.className ?? '',
      turned: tile.classList.contains('mj-tile--sideways'), x, y, w, h,
      angleError: Math.abs(angle - quarter * 90), axis: Math.abs(quarter) % 2,
      scale: Math.hypot(matrix.a, matrix.b), planar: matrix.is2D };
  }), selector);
}

function consistentlySized(tiles: Face[], caption: string) {
  expect(tiles.length, caption).toBeGreaterThan(0);
  const short = Math.min(tiles[0].w, tiles[0].h);
  const long = Math.max(tiles[0].w, tiles[0].h);
  for (const tile of tiles) {
    expect(tile.planar, `${caption} ${tile.group} uses no 3D transform`).toBe(true);
    expect(tile.angleError, `${caption} ${tile.group} faces along a table axis`).toBeLessThan(.08);
    expect(Math.abs(tile.scale - 1), `${caption} ${tile.group} does not shrink on rotation`).toBeLessThan(.003);
    expect(Math.abs(Math.min(tile.w, tile.h) - short), `${caption} same short edge`).toBeLessThan(.2);
    expect(Math.abs(Math.max(tile.w, tile.h) - long), `${caption} same long edge`).toBeLessThan(.2);
  }
  for (const tile of tiles.filter(tile => tile.turned)) {
    const ordinary = tiles.find(other => other.group === tile.group && !other.turned);
    if (ordinary) expect(tile.axis, `${caption} turned tile is a full quarter-turn from its neighbours`).not.toBe(ordinary.axis);
  }
}

function noCollisions(tiles: Face[], caption: string) {
  tiles.forEach((a, index) => tiles.slice(index + 1).forEach(b => {
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    expect(Math.min(overlapX, overlapY), `${caption} ${a.group} / ${b.group} do not overlap`).toBeLessThanOrEqual(.2);
  }));
}

test('each seat uses the same flat, full-size tiles, including a sideways declaration', async ({ page, isMobile }) => {
  const profiles = isMobile ? [{ width: 320, height: 568 }, { width: 768, height: 1024 }, { width: 844, height: 390 }]
    : [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }];
  await page.goto('./#practice');
  const marker = page.locator('.table-river .river-tile--declaration');
  await expect(marker).toHaveCount(1);
  for (const viewport of profiles) {
    await page.setViewportSize(viewport);
    const name = `${viewport.width}×${viewport.height}`;
    const river = await faces(page, '.table-river .mj-tile');
    const backs = await faces(page, '.opponent-hand .mj-tile');
    expect(new Set(river.map(tile => tile.group)).size).toBe(4);
    expect(new Set(backs.map(tile => tile.group)).size).toBe(3);
    consistentlySized(river, `${name} discards`);
    consistentlySized(backs, `${name} concealed backs`);
    noCollisions(river, name);
    const hand = await page.locator('.human-hand .mj-tile').first().boundingBox();
    expect(hand?.height).toBeGreaterThan(Math.max(river[0].w, river[0].h));
  }
  const original = await faces(page, '.table-river--self .mj-tile');
  // A deliberately long visual fixture exercises the rare fifth row; no game input is applied.
  await page.locator('.table-river--self').evaluate(river => {
    const first = river.querySelector('.river-tile')!;
    while (river.children.length < 27) river.append(first.cloneNode(true));
  });
  const extended = await faces(page, '.table-river--self .mj-tile');
  expect(extended).toHaveLength(27);
  expect(extended.slice(0, original.length)).toEqual(original);
  consistentlySized(extended, 'fifth row');
  noCollisions(extended, 'fifth row');
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(page.getByTestId('live-coach')).toBeHidden();
    consistentlySized(await faces(page, '.table-river--self .mj-tile'), 'fifth row at 320px');
  }
});

test('a real chi and opponent pon use the same tile size, preserving the called markers', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 2) { array.set([127, 0]); return array; }
      return random(array);
    };
  });
  await page.goto('./');
  await page.getByRole('button', { name: '四人東風を始める' }).click();
  for (const id of ['hand-0-d1-0', 'hand-0-d2-0']) {
    const tile = page.locator(`.human-hand button[data-tile-id="${id}"]`);
    await (isMobile ? tile.tap() : tile.click());
  }
  await page.locator('.table-actions').getByRole('button', { name: 'チー', exact: true }).click();
  await page.getByRole('button', { name: 'チーを確定' }).click();
  await expect(page.locator('.mahjong-board')).toHaveAttribute('data-decision-id', 'd4');
  const melds = await faces(page, '.melds .mj-tile');
  expect(new Set(melds.map(tile => tile.group)).size).toBe(2);
  expect(melds.filter(tile => tile.turned)).toHaveLength(2);
  consistentlySized(melds, 'visible melds');
  noCollisions(melds, 'visible melds');
});
