import type { PatternView, ReconstructionMethod } from "schema";
import { buildViewProfileSvgPoints } from "../core/viewProfile";
import { DEFAULT_FLOOR_DB, DEFAULT_RADIUS_GAMMA } from "../core/radiusMapping";

export function ViewProfilesOverlay({
  views,
  floorDb = DEFAULT_FLOOR_DB,
  radiusGamma = DEFAULT_RADIUS_GAMMA,
  reconstructionMethod = "revolution",
}: {
  views: PatternView[];
  floorDb?: number;
  radiusGamma?: number;
  reconstructionMethod?: ReconstructionMethod | null;
}) {
  if (views.length === 0) return null;

  return (
    <aside
      aria-label="Original 2D input views"
      className="absolute bottom-4 left-4 z-10 grid max-h-64 grid-cols-2 gap-2 rounded bg-[#171725]/95 p-2 shadow"
    >
      {views.map((view) => (
        <figure key={view.plane} className="w-32">
          <figcaption className="mb-1 text-center text-[10px] text-[#ddd]">
            {view.plane} {view.plane === "XY" ? "horizontal" : view.plane === "XZ" ? "vertical" : "view"}
          </figcaption>
          <svg viewBox="0 0 100 100" role="img" aria-label={`${view.plane} 2D profile`} className="w-full">
            <circle cx="50" cy="50" r="42" fill="none" stroke="#44445a" strokeWidth="0.6" />
            <line x1="8" y1="50" x2="92" y2="50" stroke="#343447" strokeWidth="0.5" />
            <line x1="50" y1="8" x2="50" y2="92" stroke="#343447" strokeWidth="0.5" />
            <polyline
              points={buildViewProfileSvgPoints(view, floorDb, radiusGamma, reconstructionMethod)}
              fill="none"
              stroke={view.plane === "XY" ? "#5eead4" : "#fbbf24"}
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </figure>
      ))}
    </aside>
  );
}
