import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { AnalyticalPatternRequest, AnalyticalPatternResponse, AnalyticalQuantity } from "schema";
import {
  AnalyticalPatternApiError,
  submitAnalyticalPattern,
} from "../core/analyticalPatternService";

const DEBOUNCE_MS = 300;

const PRESETS = [
  { value: "isotropic", label: "Isotrópica", expression: "1" },
  { value: "short-dipole", label: "Dipolo corto", expression: "sin(theta)" },
  {
    value: "half-wave-dipole",
    label: "Dipolo de media onda",
    expression: "cos(pi/2*cos(theta))/sin(theta)",
  },
  { value: "cardioid", label: "Cardioide", expression: "0.5*(1+cos(theta))" },
  { value: "pencil-beam", label: "Haz estrecho", expression: "exp(-(theta/0.3)^2)" },
] as const;

interface DisplayError {
  code: string;
  message: string;
  position: number | null;
}

function displayError(error: unknown): DisplayError {
  if (error instanceof AnalyticalPatternApiError) {
    return { code: error.code, message: error.message, position: error.position };
  }
  return {
    code: "REQUEST_ERROR",
    message: error instanceof Error ? error.message : String(error),
    position: null,
  };
}

export function AnalyticalPatternForm({
  onPattern,
  onLoadingChange = () => {},
}: {
  onPattern: (response: AnalyticalPatternResponse) => void;
  onLoadingChange?: (loading: boolean) => void;
}) {
  const [expression, setExpression] = useState("1");
  const [preset, setPreset] = useState<string>(PRESETS[0].value);
  const [quantity, setQuantity] = useState<AnalyticalQuantity>("field");
  const [thetaSteps, setThetaSteps] = useState("90");
  const [phiSteps, setPhiSteps] = useState("180");
  const [dynamicRangeDb, setDynamicRangeDb] = useState("40");
  const [linearScale, setLinearScale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<DisplayError | null>(null);
  const [invalidSampleCount, setInvalidSampleCount] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  function cancelCurrentRequest(): void {
    requestIdRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setLoading(false);
    onLoadingChange(false);
  }

  function updateExpression(event: ChangeEvent<HTMLInputElement>): void {
    cancelCurrentRequest();
    setExpression(event.target.value);
    setPreset("custom");
    setError(null);
    setInvalidSampleCount(0);
  }

  function updatePreset(event: ChangeEvent<HTMLSelectElement>): void {
    cancelCurrentRequest();
    const selected = PRESETS.find((entry) => entry.value === event.target.value);
    setPreset(selected?.value ?? "custom");
    if (selected) {
      setExpression(selected.expression);
      setQuantity("field");
    }
    setError(null);
    setInvalidSampleCount(0);
  }

  function updateRequestField(update: () => void): void {
    cancelCurrentRequest();
    update();
    setError(null);
    setInvalidSampleCount(0);
  }

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;
    const body: AnalyticalPatternRequest = {
      expression,
      quantity,
      dynamic_range_db: Number(dynamicRangeDb),
      theta_steps: Number(thetaSteps),
      phi_steps: Number(phiSteps),
      linear_scale: linearScale,
    };

    const timeout = window.setTimeout(() => {
      setLoading(true);
      onLoadingChange(true);
      setError(null);
      void submitAnalyticalPattern(body, controller.signal)
        .then((response) => {
          if (requestId !== requestIdRef.current) return;
          setInvalidSampleCount(response.invalid_sample_count);
          onPattern(response);
        })
        .catch((caught: unknown) => {
          if (requestId !== requestIdRef.current || controller.signal.aborted) return;
          setError(displayError(caught));
        })
        .finally(() => {
          if (requestId !== requestIdRef.current) return;
          controllerRef.current = null;
          setLoading(false);
          onLoadingChange(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (requestIdRef.current === requestId) requestIdRef.current += 1;
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [
    expression,
    quantity,
    thetaSteps,
    phiSteps,
    dynamicRangeDb,
    linearScale,
    onPattern,
    onLoadingChange,
  ]);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
      <h2 className="border-b border-[#333] pb-2 text-sm font-bold text-[#7b7bff]">
        Patrón analítico
      </h2>
      <label className="text-sm text-[#d1d5db]" htmlFor="analytical-preset">Plantilla</label>
      <select
        id="analytical-preset"
        value={preset}
        onChange={updatePreset}
        className="cursor-pointer border border-[#64748b] bg-[#1e293b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="custom">Expresión personalizada</option>
        {PRESETS.map((entry) => (
          <option key={entry.value} value={entry.value}>{entry.label}</option>
        ))}
      </select>

      <label className="text-sm text-[#d1d5db]" htmlFor="analytical-expression">
        Expresión f(theta, phi)
      </label>
      <input
        id="analytical-expression"
        type="text"
        maxLength={500}
        value={expression}
        onChange={updateExpression}
        className="border border-[#64748b] bg-[#1e293b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      />

      <label className="text-sm text-[#d1d5db]" htmlFor="analytical-quantity">Magnitud</label>
      <select
        id="analytical-quantity"
        value={quantity}
        onChange={(event) => updateRequestField(() => setQuantity(event.target.value as AnalyticalQuantity))}
        className="cursor-pointer border border-[#64748b] bg-[#1e293b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="field">Campo</option>
        <option value="power">Potencia</option>
        <option value="dB">dB</option>
      </select>

      <label className="text-[11px] text-[#aaa]" htmlFor="analytical-theta-steps">Theta steps</label>
      <input
        id="analytical-theta-steps"
        type="number"
        min={8}
        max={360}
        step={1}
        value={thetaSteps}
        onChange={(event) => updateRequestField(() => setThetaSteps(event.target.value))}
        className="border border-[#333] bg-[#101020] p-2 text-xs"
      />

      <label className="text-[11px] text-[#aaa]" htmlFor="analytical-phi-steps">Phi steps</label>
      <input
        id="analytical-phi-steps"
        type="number"
        min={8}
        max={720}
        step={1}
        value={phiSteps}
        onChange={(event) => updateRequestField(() => setPhiSteps(event.target.value))}
        className="border border-[#333] bg-[#101020] p-2 text-xs"
      />

      <label className="text-[11px] text-[#aaa]" htmlFor="analytical-dynamic-range">
        Dynamic range (dB)
      </label>
      <input
        id="analytical-dynamic-range"
        type="number"
        min={10}
        max={120}
        step={1}
        value={dynamicRangeDb}
        onChange={(event) => updateRequestField(() => setDynamicRangeDb(event.target.value))}
        className="border border-[#333] bg-[#101020] p-2 text-xs"
      />

      <label className="flex items-center gap-2 text-[11px] text-[#aaa]" htmlFor="analytical-linear-scale">
        <input
          id="analytical-linear-scale"
          type="checkbox"
          checked={linearScale}
          onChange={(event) => updateRequestField(() => setLinearScale(event.target.checked))}
        />
        Linear scale
      </label>
      {loading && <p aria-live="polite" className="text-[11px] text-[#aaa]">Sampling pattern…</p>}
      {error && (
        <p role="alert" className="text-[11px] text-[#ff8080]">
          <strong>{error.code}</strong>: {error.message}
          {error.position !== null && ` (character ${error.position})`}
        </p>
      )}
      {invalidSampleCount > 0 && (
        <p role="status" className="text-[11px] text-[#ffcc66]">
          {invalidSampleCount} invalid sample{invalidSampleCount === 1 ? "" : "s"} were set to zero.
        </p>
      )}
      <p className="text-[10px] text-[#777]">Updates automatically after 300 ms.</p>
    </form>
  );
}
