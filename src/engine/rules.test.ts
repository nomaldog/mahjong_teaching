import { describe, expect, it } from 'vitest';

import Majiang from '@kobalab/majiang-core';

function coreAtSouthOne(dealerContinues: boolean) {
  const players = Array.from({ length: 4 }, () => ({
    action: (_message: Record<string, unknown>, callback?: (reply?: object) => void) => callback?.({}),
  }));
  const rule = Majiang.rule({
    '場数': 1,
    '最大同時和了数': 3,
    '連荘方式': 2,
    'オーラス止めあり': true,
    '延長戦方式': 2,
  });
  const game = new Majiang.Game(players, undefined, rule);
  game._sync = true;
  game._max_jushu = 4;
  game._lianzhuang = dealerContinues;
  game._no_game = false;
  game.model.qijia = 0;
  game.model.zhuangfeng = 1;
  game.model.jushu = 0;
  game.model.player_id = [0, 1, 2, 3];
  game.model.defen = [29000, 31000, 22000, 18000];
  return game;
}

describe('Jantama east-match boundary adapter', () => {
  it('continues South 1 when the dealer also wins a multiple-ron settlement', () => {
    const game = coreAtSouthOne(true);
    let nextRound = false;
    let matchEnd = false;
    game.qipai = () => { nextRound = true; };
    game.jieju = () => { matchEnd = true; };
    game.delay = (callback) => callback();

    game.last();

    expect(nextRound).toBe(true);
    expect(matchEnd).toBe(false);
    expect(game.model.zhuangfeng).toBe(1);
    expect(game.model.jushu).toBe(0);
  });

  it('ends after South 1 when a non-dealer reaches 30,000 and the dealer does not continue', () => {
    const game = coreAtSouthOne(false);
    let nextRound = false;
    let matchEnd = false;
    game.qipai = () => { nextRound = true; };
    game.jieju = () => { matchEnd = true; };
    game.delay = (callback) => callback();

    game.last();

    expect(matchEnd).toBe(true);
    expect(nextRound).toBe(false);
  });
});
