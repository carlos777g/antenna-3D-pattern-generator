import { useState, type FormEvent } from "react";
import {
  ANGULAR_STEP_OPTIONS,
  type AngularStepDeg,
  type ReconstructionInput,
} from "../core/reconstructionService";

export function ReconstructionForm({
  onSubmit,
  loading,
  error,
}: {
  onSubmit: (input: ReconstructionInput) => Promise<void> | void;
  loading: boolean;
  error: string | null;
}) {
  const [image, setImage] = useState<File | null>(null);
  const [provider, setProvider] = useState("");
  const [antennaType, setAntennaType] = useState("");
  const [polarization, setPolarization] = useState("");
  const [plane, setPlane] = useState<"XZ" | "YZ">("XZ");
  const [angularStepDeg, setAngularStepDeg] = useState<AngularStepDeg>(1);
  const [validationError, setValidationError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!image) {
      setValidationError("Select a datasheet image before reconstructing.");
      return;
    }
    setValidationError(null);
    await onSubmit({
      image,
      provider,
      antennaType,
      polarization,
      plane,
      reconstructionMethod: "revolution",
      angularStepDeg,
    });
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
      <h2 className="text-[#7b7bff] text-sm font-bold border-b border-[#333] pb-2">
        Reconstruction
      </h2>
      <label className="text-[11px] text-[#aaa]" htmlFor="datasheet-image">
        Datasheet image
      </label>
      <input
        id="datasheet-image"
        type="file"
        accept="image/png,image/jpeg"
        required
        onChange={(event) => setImage(event.target.files?.[0] ?? null)}
        className="text-[11px]"
      />
      <label className="text-[11px] text-[#aaa]" htmlFor="provider">
        Provider
      </label>
      <input
        id="provider"
        value={provider}
        required
        onChange={(event) => setProvider(event.target.value)}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      />
      <label className="text-[11px] text-[#aaa]" htmlFor="antenna-type">
        Antenna type
      </label>
      <input
        id="antenna-type"
        value={antennaType}
        onChange={(event) => setAntennaType(event.target.value)}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      />
      <label className="text-[11px] text-[#aaa]" htmlFor="polarization">
        Polarization
      </label>
      <input
        id="polarization"
        value={polarization}
        onChange={(event) => setPolarization(event.target.value)}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      />
      <label className="text-[11px] text-[#aaa]" htmlFor="plane">
        Vertical cut plane
      </label>
      <select
        id="plane"
        value={plane}
        onChange={(event) => setPlane(event.target.value as "XZ" | "YZ")}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      >
        <option value="XZ">XZ</option>
        <option value="YZ">YZ</option>
      </select>
      <label className="text-[11px] text-[#aaa]" htmlFor="angular-resolution">
        Angular resolution
      </label>
      <select
        id="angular-resolution"
        value={String(angularStepDeg)}
        onChange={(event) => {
          const selected = Number(event.target.value);
          if (ANGULAR_STEP_OPTIONS.some((step) => step === selected)) {
            setAngularStepDeg(selected as AngularStepDeg);
          }
        }}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      >
        {ANGULAR_STEP_OPTIONS.map((step) => (
          <option key={step} value={step}>
            {step.toFixed(1)}°
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={loading}
        className="bg-[#4b4bbf] hover:bg-[#6060d8] disabled:opacity-50 p-2 text-xs"
      >
        {loading ? "Reconstructing…" : "Reconstruct"}
      </button>
      {(validationError ?? error) && (
        <p role="alert" className="text-[11px] text-[#ff8080]">
          {validationError ?? error}
        </p>
      )}
    </form>
  );
}
