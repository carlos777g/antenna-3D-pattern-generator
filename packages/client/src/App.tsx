import { useRef, useState } from "react";
import type { Pattern3d, PatternSample } from "schema";
import { DEFAULT_FLOOR_DB, DEFAULT_RADIUS_GAMMA } from "./core/radiusMapping";
import { GeometryBuilder } from "./core/GeometryBuilder";
import { buildMeshExport } from "./core/meshExport";
import {
  submitReconstruction,
  submitJsonReconstruction,
  type JsonReconstructionOptions,
  type ReconstructionInput,
} from "./core/reconstructionService";
import { useThreeScene } from "./hooks/useThreeScene";
import { Viewport } from "./components/Viewport";
import { ControlPanel } from "./components/ControlPanel";
import { ExportButtons } from "./components/ExportButtons";
import { ReconstructionForm } from "./components/ReconstructionForm";
import { HeatmapLegend } from "./components/HeatmapLegend";
import type { PatternProbe } from "./core/patternProbe";

function download(filename: string, href: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
}

/**
 * App
 * Single responsibility: state orchestration.
 * Owns the loaded pattern and the display floor, and never imports Three.js.
 */
export default function App() {
  const [pattern, setPattern] = useState<Pattern3d | null>(null);
  const [sourcePattern, setSourcePattern] = useState<PatternSample[] | null>(null);
  const [probe, setProbe] = useState<PatternProbe | null>(null);
  const [floorDb, setFloorDb] = useState(DEFAULT_FLOOR_DB);
  const [radiusGamma, setRadiusGamma] = useState(DEFAULT_RADIUS_GAMMA);
  const [frontBackDifferenceDb, setFrontBackDifferenceDb] = useState<number | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { error: renderError, sceneRef } = useThreeScene(
    canvasRef,
    pattern,
    floorDb,
    radiusGamma,
    setProbe,
    sourcePattern,
  );

  const handleReconstruction = async (input: ReconstructionInput) => {
    setRequestLoading(true);
    setRequestError(null);
    try {
      const session = await submitReconstruction(input);
      setPattern(session.pattern3d ?? null);
      setSourcePattern(session.views[0]?.pattern ?? null);
      setProbe(null);
      setFrontBackDifferenceDb(session.diagnostics?.frontBackDifferenceDb ?? null);
    } catch (caught) {
      setRequestError(String(caught));
      setPattern(null);
      setSourcePattern(null);
      setProbe(null);
      setFrontBackDifferenceDb(null);
    } finally {
      setRequestLoading(false);
    }
  };

  const handleJsonReconstruction = async (
    file: File,
    options: JsonReconstructionOptions,
  ) => {
    setRequestLoading(true);
    setRequestError(null);
    try {
      const session = await submitJsonReconstruction(file, options);
      setPattern(session.pattern3d ?? null);
      setSourcePattern(session.views[0]?.pattern ?? null);
      setProbe(null);
      setFrontBackDifferenceDb(session.diagnostics?.frontBackDifferenceDb ?? null);
    } catch (caught) {
      setRequestError(String(caught));
      setPattern(null);
      setSourcePattern(null);
      setProbe(null);
      setFrontBackDifferenceDb(null);
    } finally {
      setRequestLoading(false);
    }
  };

  const handleSnapshot = () => {
    const manager = sceneRef.current;
    if (!manager) return;
    download("radiation-pattern.png", manager.captureSnapshot());
  };

  const handleMeshJson = () => {
    if (!pattern) return;
    const geometry = GeometryBuilder.buildRadiationPattern(pattern, {
      floorDb,
      radiusGamma,
    });
    const payload = buildMeshExport(geometry, pattern.magnitudeDb, floorDb);
    geometry.dispose();
    download(
      "radiation-pattern-mesh.json",
      URL.createObjectURL(
        new Blob([JSON.stringify(payload)], { type: "application/json" }),
      ),
    );
  };

  return (
    <div className="flex h-screen bg-[#0f0f1a] text-[#e0e0ff] font-mono">
      <Viewport canvasRef={canvasRef} error={renderError}>
        <HeatmapLegend />
        {probe && (
          <output
            aria-live="polite"
            aria-label="Selected pattern sample"
            className="absolute bottom-4 left-4 rounded bg-[#171725]/95 px-3 py-2 text-sm shadow"
          >
            θ {probe.thetaDeg}° · φ {probe.phiDeg}° · {probe.magnitudeDb} dB
          </output>
        )}
      </Viewport>
      <ControlPanel
        floorDb={floorDb}
        onFloorChange={setFloorDb}
        radiusGamma={radiusGamma}
        onRadiusGammaChange={setRadiusGamma}
        symmetryAssumption={pattern?.symmetryAssumption ?? null}
        rangeDb={pattern?.rangeDb ?? null}
        frontBackDifferenceDb={frontBackDifferenceDb}
        error={renderError}
      >
        <ReconstructionForm
          onSubmit={handleReconstruction}
          onJsonSubmit={handleJsonReconstruction}
          loading={requestLoading}
          error={requestError}
        />
        <ExportButtons
          onSnapshot={handleSnapshot}
          onMeshJson={handleMeshJson}
          disabled={!pattern}
        />
      </ControlPanel>
    </div>
  );
}
