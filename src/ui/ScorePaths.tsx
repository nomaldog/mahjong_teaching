import { scorePath } from '../coach/score-path';
import type { CoachDiscard, CoachObservation } from '../coach/types';
import TileFace, { tileName } from './Tile';
import './score-paths.css';

const points = new Intl.NumberFormat('ja-JP');

export default function ScorePaths({ position, choices }: {
  position: CoachObservation;
  choices: readonly [CoachDiscard, CoachDiscard];
}) {
  return <section className="score-paths" aria-label="二候補の打点の道">
    <ul>{choices.map((choice, index) => {
      const path = scorePath(position, choice);
      return <li key={choice.action.id}>
        <strong>{index === 0 ? 'A' : 'B'} · {tileName(choice.code)}切り</strong>
        {path ? <>
          <div className="score-paths__target">
            {path.targetCode && <TileFace code={path.targetCode} />}
            <b>{path.title}</b>
            {!!path.points && <b className="score-paths__points">{points.format(path.points)}点</b>}
          </div>
          <p>{path.detail}</p>
        </> : <p>今の形から、打点につながる具体的な役や待ちはまだ絞れません。</p>}
      </li>;
    })}</ul>
  </section>;
}
