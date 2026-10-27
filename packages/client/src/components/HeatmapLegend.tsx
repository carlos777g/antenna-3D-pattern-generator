import { HEATMAP_RANGE_DB } from "../core/ColorMapper";

const LABELS = [10, 0, -10, -20, -30, -40];

function formatDb(value: number): string {
  return `${value > 0 ? "+" : ""}${value} dB`;
}

export function HeatmapLegend() {
  return (
    <div
      className="absolute top-4 right-4 flex items-stretch gap-2 rounded bg-[#101020]/90 p-2 text-[10px] text-white"
      aria-label={`Heatmap scale from ${HEATMAP_RANGE_DB.min} to ${HEATMAP_RANGE_DB.max} dB`}
    >
      <div
        className="h-40 w-3 rounded"
        style={{
          background:
            "linear-gradient(to top, #0000ff 0%, #00ffff 25%, #00ff00 50%, #ffff00 75%, #ff0000 100%)",
        }}
      />
      <div className="flex h-40 flex-col justify-between">
        {LABELS.map((value) => (
          <span key={value}>{formatDb(value)}</span>
        ))}
      </div>
    </div>
  );
}
