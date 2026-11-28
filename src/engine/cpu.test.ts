import { describe, expect, it } from 'vitest';

import Majiang from '@kobalab/majiang-core';

import { SimplePlayer } from './cpu';

function rule() {
  return Majiang.rule({
    '場数': 1,
    '赤牌': { m: 1, p: 1, s: 1 },
    '喰い替え許可レベル': 0,
    'ツモ番なしリーチあり': false,
  });
}

function start(hand: string): SimplePlayer {
  const player = new SimplePlayer();
  player.action({
    kaiju: {
      id: 0,
      rule: rule(),
      title: 'test',
      player: ['self', 'right', 'front', 'left'],
      qijia: 0,
    },
  }, () => {});
  player.action({
    qipai: {
      zhuangfeng: 0,
      jushu: 0,
      changbang: 0,
      lizhibang: 0,
      defen: [25000, 25000, 25000, 25000],
      baopai: 's1',
      shoupai: [hand, '', '', ''],
    },
  }, () => {});
  return player;
}

describe('SimplePlayer legal decisions', () => {
  it('offers riichi separately from the same ordinary discard', () => {
    const player = start('m123456789p123z1');
    player.action({ zimo: { l: 0, p: 'z2' } }, () => {});

    const ordinary = player.prompt?.options.find(
      (option) => option.kind === 'discard' && option.tile === 'z2_',
    );
    const riichi = player.prompt?.options.find(
      (option) => option.kind === 'riichi' && option.tile === 'z2_',
    );
    expect(ordinary?.reply).toEqual({ dapai: 'z2_' });
    expect(riichi?.reply).toEqual({ dapai: 'z2_*' });
  });

  it('offers chi and pass only for an upper-player discard', () => {
    const upper = start('m12p123456789z11');
    upper.action({ dapai: { l: 3, p: 'm3' } }, () => {});
    expect(upper.prompt?.options.map((option) => option.kind)).toEqual(
      expect.arrayContaining(['chi', 'pass']),
    );

    const opposite = start('m12p123456789z11');
    opposite.action({ dapai: { l: 2, p: 'm3' } }, () => {});
    expect(opposite.prompt?.options.some((option) => option.kind === 'chi') ?? false).toBe(false);
  });

  it('accepts a legal tsumo before considering discards', () => {
    const player = start('m123456789p123z1');
    player.action({ zimo: { l: 0, p: 'z1' } }, () => {});
    expect(player.prompt?.options.some((option) => option.kind === 'tsumo')).toBe(true);
    expect(player.selectedReply).toEqual({ hule: '-' });
  });
});
