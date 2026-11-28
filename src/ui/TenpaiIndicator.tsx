import './tenpai-indicator.css';

export default function TenpaiIndicator({ distance, preview, previewName }: { distance: number; preview: boolean; previewName?: string }) {
  const label = distance < 0 ? '和了形' : distance === 0 ? 'テンパイ' : 'テンパイまで';
  return <output className="tenpai-indicator" data-testid="tenpai-indicator"
    data-shanten={distance} data-preview={preview ? '' : undefined}
    data-ready={distance <= 0 ? '' : undefined}>
    <span className="tenpai-indicator__caption">{label}</span>
    {distance > 0 && <b className="tenpai-indicator__value" aria-label={`${distance}向聴`}>{distance}</b>}
    <small className="tenpai-indicator__note">{preview ? previewName ? `${previewName}を切ると` : '打牌後の形' : distance > 0 ? '向聴数' : ''}</small>
  </output>;
}
