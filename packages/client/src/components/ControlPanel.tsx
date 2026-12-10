import type { ReactNode } from "react";

/**
 * ControlPanel
 * Single responsibility: UI for display parameters.
 * Contains no mathematics - it emits changes upward.
 */
export function ControlPanel({
  floorDb,
  onFloorChange,
  radiusGamma,
  onRadiusGammaChange,
  symmetryAssumption,
  rangeDb,
  frontBackDifferenceDb,
  error,
  children,
}: {
  floorDb: number;
  onFloorChange: (value: number) => void;
  radiusGamma: number;
  onRadiusGammaChange: (value: number) => void;
  symmetryAssumption: "axial" | "none" | null;
  rangeDb: { min: number; max: number } | null;
  frontBackDifferenceDb: number | null;
  error: string | null;
  children?: ReactNode;
}) {
  return (
    <aside className="h-full w-full min-w-0 p-5 bg-[#111827] flex flex-col gap-5 overflow-x-hidden overflow-y-auto text-[#f3f4f6] text-sm [zoom:1]">
      <h2 className="text-[#67e8f9] text-lg font-bold border-b border-[#475569] pb-2">
        Visualización
      </h2>

      <div className="flex flex-col gap-1">
        <label htmlFor="floor-db" className="text-sm text-[#d1d5db]">
          Límite inferior del rango dinámico: <b className="text-white">{floorDb} dB</b>
        </label>
        <input
          id="floor-db"
          type="range"
          min={-60}
          max={-10}
          step={1}
          value={floorDb}
          onChange={(event) => onFloorChange(Number(event.target.value))}
        />
          <p className="text-xs text-[#a1a1aa]">
          Las magnitudes iguales o inferiores a este nivel se dibujan en el origen.
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="radius-gamma" className="text-sm text-[#d1d5db]">
          Contraste de forma: <b className="text-white">{radiusGamma.toFixed(1)}</b>
        </label>
        <input
          id="radius-gamma"
          type="range"
          min={1}
          max={3}
          step={0.1}
          value={radiusGamma}
          onChange={(event) => onRadiusGammaChange(Number(event.target.value))}
        />
          <p className="text-xs text-[#a1a1aa]">
          Los valores altos estrechan visualmente las regiones de bajo nivel. Los valores dB no cambian.
        </p>
      </div>

      {rangeDb && (
        <p className="text-xs text-[#d1d5db]">
          Rango del patrón: {rangeDb.min} dB a {rangeDb.max} dB
        </p>
      )}

      {symmetryAssumption === "axial" && (
        <p className="text-[11px] text-[#ffcc66] border border-[#5a4a20] p-2">
          Reconstruido suponiendo simetría axial. Es una simplificación, no un resultado de precisión equivalente.
        </p>
      )}

      {frontBackDifferenceDb !== null && (
        <p className="text-xs text-[#d1d5db]">
          Diferencia frente/espalda: {frontBackDifferenceDb.toFixed(2)} dB
        </p>
      )}

      {children}

      {error && (
        <p role="alert" className="text-[11px] text-[#ff8080]">
          {error}
        </p>
      )}
    </aside>
  );
}
