import { useCallback, useRef, useState } from "react";
import type { AnalyticalPatternResponse, Pattern3d, PatternSample, PatternView } from "schema";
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
import { AnalyticalPatternForm } from "./components/AnalyticalPatternForm";
import { HeatmapLegend } from "./components/HeatmapLegend";
import type { PatternProbe } from "./core/patternProbe";
import { ViewProfilesOverlay } from "./components/ViewProfilesOverlay";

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
  const [views, setViews] = useState<PatternView[]>([]);
  const [reconstructionMethod, setReconstructionMethod] = useState<"revolution" | "patent" | null>(null);
  const [probe, setProbe] = useState<PatternProbe | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [floorDb, setFloorDb] = useState(DEFAULT_FLOOR_DB);
  const [radiusGamma, setRadiusGamma] = useState(DEFAULT_RADIUS_GAMMA);
  const [frontBackDifferenceDb, setFrontBackDifferenceDb] = useState<number | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<"image" | "analytic">("image");
  const [analyticalPattern, setAnalyticalPattern] = useState<AnalyticalPatternResponse | null>(null);
  const requestGenerationRef = useRef(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { error: renderError, sceneRef } = useThreeScene(
    canvasRef,
    pattern,
    floorDb,
    radiusGamma,
    setProbe,
    sourcePattern,
    analyticalPattern,
    views,
    reconstructionMethod,
  );

  const handleReconstruction = async (input: ReconstructionInput) => {
    const generation = ++requestGenerationRef.current;
    setRequestLoading(true);
    setRequestError(null);
    try {
      const session = await submitReconstruction(input);
      if (generation !== requestGenerationRef.current) return;
      setPattern(session.pattern3d ?? null);
      setViews(session.views);
      setReconstructionMethod(session.reconstructionMethod);
      setAnalyticalPattern(null);
      setSourcePattern(session.views[0]?.pattern ?? null);
      setProbe(null);
      setFrontBackDifferenceDb(session.diagnostics?.frontBackDifferenceDb ?? null);
    } catch (caught) {
      if (generation !== requestGenerationRef.current) return;
      setRequestError(String(caught));
      setPattern(null);
      setViews([]);
      setReconstructionMethod(null);
      setSourcePattern(null);
      setProbe(null);
      setFrontBackDifferenceDb(null);
    } finally {
      if (generation === requestGenerationRef.current) setRequestLoading(false);
    }
  };

  const handleJsonReconstruction = async (
    file: File,
    options: JsonReconstructionOptions,
  ) => {
    const generation = ++requestGenerationRef.current;
    setRequestLoading(true);
    setRequestError(null);
    try {
      const session = await submitJsonReconstruction(file, options);
      if (generation !== requestGenerationRef.current) return;
      setPattern(session.pattern3d ?? null);
      setViews(session.views);
      setReconstructionMethod(session.reconstructionMethod);
      setAnalyticalPattern(null);
      setSourcePattern(session.views[0]?.pattern ?? null);
      setProbe(null);
      setFrontBackDifferenceDb(session.diagnostics?.frontBackDifferenceDb ?? null);
    } catch (caught) {
      if (generation !== requestGenerationRef.current) return;
      setRequestError(String(caught));
      setPattern(null);
      setViews([]);
      setReconstructionMethod(null);
      setSourcePattern(null);
      setProbe(null);
      setFrontBackDifferenceDb(null);
    } finally {
      if (generation === requestGenerationRef.current) setRequestLoading(false);
    }
  };

  const handleAnalyticalPattern = useCallback((response: AnalyticalPatternResponse) => {
    requestGenerationRef.current += 1;
    setRequestError(null);
    setPattern(null);
    setViews([]);
    setReconstructionMethod(null);
    setAnalyticalPattern(response);
    setSourcePattern(null);
    setProbe(null);
    setFrontBackDifferenceDb(null);
    setRequestLoading(false);
  }, []);

  const handleAnalyticalLoading = useCallback((loading: boolean) => {
    setRequestLoading(loading);
  }, []);

  const handleSourceModeChange = (mode: "image" | "analytic") => {
    requestGenerationRef.current += 1;
    setSourceMode(mode);
    setRequestLoading(false);
    setRequestError(null);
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
    <div className="relative flex h-screen min-h-0 overflow-hidden bg-[#0f0f1a] text-[#e0e0ff] font-mono">
      <button
        type="button"
        aria-label={sidebarOpen ? "Ocultar ajustes" : "Mostrar ajustes"}
        aria-expanded={sidebarOpen}
        aria-controls="settings-sidebar"
        onClick={() => setSidebarOpen((open) => !open)}
        className="absolute right-3 top-3 z-40 flex h-11 w-11 cursor-pointer flex-col items-center justify-center gap-1.5 rounded border border-cyan-300 bg-slate-900/95 text-cyan-100 shadow-lg hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"
      >
        <span className="h-0.5 w-5 bg-current" />
        <span className="h-0.5 w-5 bg-current" />
        <span className="h-0.5 w-5 bg-current" />
      </button>
      <Viewport canvasRef={canvasRef} error={renderError}>
        <HeatmapLegend />
        <ViewProfilesOverlay views={views} floorDb={floorDb} radiusGamma={radiusGamma} reconstructionMethod={reconstructionMethod} />
        {probe && (
          <output
            aria-live="polite"
            aria-label="Selected pattern sample"
            className="pointer-events-none absolute bottom-4 left-4 z-20 rounded border border-[#5eead4]/70 bg-[#090d18]/95 px-3 py-2 text-base font-semibold text-white shadow-lg shadow-black/50"
          >
            θ {probe.thetaDeg}° · φ {probe.phiDeg}° · {probe.magnitudeDb} dB
          </output>
        )}
      </Viewport>
      <div
        id="settings-sidebar"
        className={`absolute inset-y-0 right-0 z-30 w-[min(20rem,calc(100vw-3.5rem))] transform transition-transform duration-200 ease-out md:relative md:inset-auto md:w-80 md:shrink-0 ${sidebarOpen ? "translate-x-0" : "translate-x-full md:hidden"}`}
        aria-hidden={!sidebarOpen}
      >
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
        <label className="text-sm text-[#d1d5db]" htmlFor="input-source-mode">
          Tipo de entrada
        </label>
        <select
          id="input-source-mode"
          value={sourceMode}
          onChange={(event) => handleSourceModeChange(event.target.value as "image" | "analytic")}
          className="cursor-pointer border border-[#64748b] bg-[#1e293b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
        >
          <option value="image">Imagen</option>
          <option value="analytic">Expresión analítica</option>
        </select>
        {sourceMode === "image" ? (
          <ReconstructionForm
            onSubmit={handleReconstruction}
            onJsonSubmit={handleJsonReconstruction}
            loading={requestLoading}
            error={requestError}
          />
        ) : (
          <AnalyticalPatternForm
            onPattern={handleAnalyticalPattern}
            onLoadingChange={handleAnalyticalLoading}
          />
        )}
        <ExportButtons
          onSnapshot={handleSnapshot}
          onMeshJson={handleMeshJson}
          disabled={!pattern}
        />
      </ControlPanel>
      </div>
    </div>
  );
}
