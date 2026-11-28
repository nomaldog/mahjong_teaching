import type { MatchView } from '../engine/types';
import TileFace from './Tile';
import { tileReading } from './tile-reading';
import './yaku-guide.css';

const YAKU = [
  { title: 'まず覚えたい役', open: true, entries: [
    ['立直', '1翻・門前', '鳴かずにテンパイしたとき、1,000点を供託して宣言。'],
    ['役牌', '各1翻', '白・發・中や、この局の場風・自風を同じ牌3枚（カンなら4枚）そろえる。'],
    ['断么九', '1翻', '1・9と字牌を使わない。鳴いても成立する。'],
    ['門前清自摸和', '1翻・門前', '鳴かずに、自分で引いた牌で和了。'],
    ['平和', '1翻・門前', 'すべて順子、役牌でない雀頭、最後は両面待ち。'],
    ['七対子', '2翻・門前', '異なる7種類の対子（同じ牌2枚の組）をそろえる。'],
  ] },
  { title: 'そのほかの1〜2翻', entries: [
    ['一盃口', '1翻・門前', '同じ色・同じ数字の並びの順子を2組。'],
    ['一発', '1翻・門前', '立直から次の自分のツモまでに和了。途中の鳴き（カンを含む）で消える。'],
    ['海底摸月・河底撈魚', '1翻', '局の最後のツモ・最後の打牌で和了。'],
    ['嶺上開花・槍槓', '1翻', 'カンの補充牌でツモ、または相手の加カンにロン。'],
    ['ダブル立直', '2翻・門前', '誰も鳴いていない最初の自分の打牌で立直。'],
    ['三色同順・一気通貫', '2翻／鳴くと1翻', '3色で同じ順子を作るか、1色で123・456・789を作る。'],
    ['混全帯么九', '2翻／鳴くと1翻', 'すべての組と雀頭に1・9・字牌を含み、順子と字牌を使う。'],
    ['対々和', '2翻', '4組すべてが同じ牌の3枚組（刻子）またはカン。'],
    ['三暗刻・三槓子', '2翻', '鳴かずに作った刻子・暗カンが3組、またはカンが3組。'],
    ['三色同刻', '2翻', '同じ数字の刻子またはカンを萬子・筒子・索子でそろえる。'],
    ['混老頭', '2翻', '1・9と字牌だけで作る。'],
    ['小三元', '2翻＋役牌', '三元牌のうち2種類を3枚組、もう1種類を2枚組にする。'],
  ] },
  { title: '3翻以上の役', entries: [
    ['混一色', '3翻／鳴くと2翻', '萬子・筒子・索子のうち1色と字牌だけ。'],
    ['純全帯么九', '3翻／鳴くと2翻', 'すべての組と雀頭に1か9を含み、字牌は使わず順子を使う。'],
    ['二盃口', '3翻・門前', '一盃口に当たる順子の組を2組。'],
    ['清一色', '6翻／鳴くと5翻', '萬子・筒子・索子のうち1色だけ。字牌は使わない。'],
  ] },
  { title: '役満', entries: [
    ['国士無双', '門前', '13種類すべての1・9・字牌と、そのうち1種類の対子。'],
    ['四暗刻', '門前', '鳴かずに作った刻子または暗カンを4組。'],
    ['大三元・小四喜・大四喜', '役満', '三元牌をすべて3枚組にするか、風牌を3組＋雀頭、または4組そろえる。'],
    ['字一色・清老頭・緑一色', '役満', '字牌だけ、1・9だけ、または緑の牌（二三四六八索・發）だけ。'],
    ['九蓮宝燈', '門前', '同じ色で1112345678999をそろえ、同じ色の牌をもう1枚加える。'],
    ['天和・地和', '門前', '親が配牌で和了、または子が鳴きのない最初のツモで和了。'],
    ['四槓子', '役満', '自分でカンを4組完成させて和了。'],
  ] },
] as const;

export default function YakuGuide({ view }: { view: MatchView }) {
  const ownWind = view.players.find(player => player.seat === view.human)?.wind;
  const labels = new Map<string, string[]>();
  const add = (code: string, label: string) => labels.set(code, [...(labels.get(code) ?? []), label]);
  add(`z${view.roundWind + 1}`, '場風');
  if (ownWind !== undefined) add(`z${ownWind + 1}`, '自風');
  for (const code of ['z5', 'z6', 'z7']) add(code, '三元牌');
  return <div className="yaku-guide">
    <section className="yaku-guide__current" aria-label="この局の役牌">
      <h2>この局の役牌</h2>
      <p>同じ牌を3枚そろえると役になります。鳴いてもOKです。</p>
      <ul>{[...labels].map(([code, tags]) => <li key={code} data-yakuhai={code}>
        <TileFace code={code} /><b>{tileReading(code)}</b><small>{tags.join('・')} / {tags.length}翻</small>
      </li>)}</ul>
    </section>
    <p className="yaku-guide__reminder"><b>役が1つ必要です。</b> ドラ・赤ドラ・裏ドラは点数を増やしますが、それだけでは和了できません。</p>
    {YAKU.map(group => <details key={group.title} open={'open' in group ? group.open : undefined}>
      <summary>{group.title}</summary>
      <dl>{group.entries.map(([title, han, text]) => <div key={title}>
        <dt>{title}<span>{han}</span></dt><dd>{text}</dd>
      </div>)}</dl>
    </details>)}
  </div>;
}
