import { useState, type FormEvent } from "react";
import {
  ANGULAR_STEP_OPTIONS,
  type AngularStepDeg,
  type JsonReconstructionOptions,
  type ReconstructionInput,
} from "../core/reconstructionService";

export function ReconstructionForm({
  onSubmit,
  onJsonSubmit = () => {},
  loading,
  error,
}: {
  onSubmit: (input: ReconstructionInput) => Promise<void> | void;
  onJsonSubmit?: (file: File, options: JsonReconstructionOptions) => Promise<void> | void;
  loading: boolean;
  error: string | null;
}) {
  const [image, setImage] = useState<File | null>(null);
  const [xyImage, setXyImage] = useState<File | null>(null);
  const [xzImage, setXzImage] = useState<File | null>(null);
  const [imageReconstructionMethod, setImageReconstructionMethod] = useState<"revolution" | "patent">("revolution");
  const [provider, setProvider] = useState("");
  const [antennaType, setAntennaType] = useState("");
  const [polarization, setPolarization] = useState("");
  const [plane, setPlane] = useState<"XZ" | "YZ">("XZ");
  const [angularStepDeg, setAngularStepDeg] = useState<AngularStepDeg>(1);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [jsonFile, setJsonFile] = useState<File | null>(null);
  const [jsonValidationError, setJsonValidationError] = useState<string | null>(null);
  const [jsonReconstructionMethod, setJsonReconstructionMethod] = useState<"revolution" | "patent">("revolution");
  const [horizontalFrontAngle, setHorizontalFrontAngle] = useState("0");
  const [verticalFrontAngle, setVerticalFrontAngle] = useState("0");
  const [imageHorizontalFrontAngle, setImageHorizontalFrontAngle] = useState("0");
  const [imageVerticalFrontAngle, setImageVerticalFrontAngle] = useState("0");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (imageReconstructionMethod === "revolution") {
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
      return;
    }

    if (!xyImage || !xzImage) {
      setValidationError("Select both XY and XZ cut images before reconstructing.");
      return;
    }
    const horizontalAngle = Number(imageHorizontalFrontAngle);
    const verticalAngle = Number(imageVerticalFrontAngle);
    if (
      imageHorizontalFrontAngle.trim() === "" || imageVerticalFrontAngle.trim() === "" ||
      !Number.isFinite(horizontalAngle) || horizontalAngle < 0 || horizontalAngle >= 360 ||
      !Number.isFinite(verticalAngle) || verticalAngle < 0 || verticalAngle >= 360
    ) {
      setValidationError("Front angles must be finite values in [0, 360).");
      return;
    }
    setValidationError(null);
    await onSubmit({
      xyImage,
      xzImage,
      provider,
      antennaType,
      polarization,
      reconstructionMethod: "patent",
      angularStepDeg,
      horizontalFrontAngleDeg: horizontalAngle,
      verticalFrontAngleDeg: verticalAngle,
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
      <h2 className="text-[#7b7bff] text-sm font-bold border-b border-[#333] pb-2">
        Reconstruction
      </h2>
      <label className="text-[11px] text-[#aaa]" htmlFor="image-reconstruction-method">
        Image reconstruction method
      </label>
      <select
        id="image-reconstruction-method"
        value={imageReconstructionMethod}
        onChange={(event) => {
          setImageReconstructionMethod(event.target.value as "revolution" | "patent");
          setValidationError(null);
        }}
        className="bg-[#101020] border border-[#333] p-2 text-xs"
      >
        <option value="revolution">Revolution</option>
        <option value="patent">Patent hybrid</option>
      </select>
      {imageReconstructionMethod === "revolution" ? (
        <>
          <label className="text-[11px] text-[#aaa]" htmlFor="datasheet-image">
            Datasheet image
          </label>
          <input
            id="datasheet-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setImage(event.target.files?.[0] ?? null)}
            className="text-[11px]"
          />
        </>
      ) : (
        <>
          <label className="text-[11px] text-[#aaa]" htmlFor="xy-cut-image">
            XY horizontal cut image
          </label>
          <input
            id="xy-cut-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setXyImage(event.target.files?.[0] ?? null)}
            className="text-[11px]"
          />
          <label className="text-[11px] text-[#aaa]" htmlFor="xz-cut-image">
            XZ vertical cut image
          </label>
          <input
            id="xz-cut-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setXzImage(event.target.files?.[0] ?? null)}
            className="text-[11px]"
          />
          <label className="text-[11px] text-[#aaa]" htmlFor="image-xy-front-angle">
            XY front angle (degrees)
          </label>
          <input
            id="image-xy-front-angle"
            type="number"
            min="0"
            max="359.999999"
            step="any"
            value={imageHorizontalFrontAngle}
            onChange={(event) => setImageHorizontalFrontAngle(event.target.value)}
            className="bg-[#101020] border border-[#333] p-2 text-xs"
          />
          <label className="text-[11px] text-[#aaa]" htmlFor="image-xz-front-angle">
            XZ front angle (degrees)
          </label>
          <input
            id="image-xz-front-angle"
            type="number"
            min="0"
            max="359.999999"
            step="any"
            value={imageVerticalFrontAngle}
            onChange={(event) => setImageVerticalFrontAngle(event.target.value)}
            className="bg-[#101020] border border-[#333] p-2 text-xs"
          />
        </>
      )}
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
      {imageReconstructionMethod === "revolution" && (
        <>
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
        </>
      )}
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
      </form>
      <section className="flex flex-col gap-3 border-t border-[#333] pt-4">
        <h3 className="text-[#7b7bff] text-xs font-bold">Reconstruct from JSON</h3>
        <label className="text-[11px] text-[#aaa]" htmlFor="json-reconstruction-method">
          Reconstruction method
        </label>
        <select
          id="json-reconstruction-method"
          value={jsonReconstructionMethod}
          onChange={(event) => setJsonReconstructionMethod(event.target.value as "revolution" | "patent")}
          className="bg-[#101020] border border-[#333] p-2 text-xs"
        >
          <option value="revolution">Revolution</option>
          <option value="patent">Patent hybrid</option>
        </select>
        {jsonReconstructionMethod === "patent" && (
          <>
            <label className="text-[11px] text-[#aaa]" htmlFor="xy-front-angle">
              XY front angle (degrees)
            </label>
            <input
              id="xy-front-angle"
              type="number"
              min="0"
              max="359.999999"
              step="any"
              value={horizontalFrontAngle}
              onChange={(event) => setHorizontalFrontAngle(event.target.value)}
              className="bg-[#101020] border border-[#333] p-2 text-xs"
            />
            <label className="text-[11px] text-[#aaa]" htmlFor="xz-front-angle">
              XZ front angle (degrees)
            </label>
            <input
              id="xz-front-angle"
              type="number"
              min="0"
              max="359.999999"
              step="any"
              value={verticalFrontAngle}
              onChange={(event) => setVerticalFrontAngle(event.target.value)}
              className="bg-[#101020] border border-[#333] p-2 text-xs"
            />
          </>
        )}
        <label className="text-[11px] text-[#aaa]" htmlFor="pattern-json">
          Extracted 2D pattern JSON
        </label>
        <input
          id="pattern-json"
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            setJsonFile(event.target.files?.[0] ?? null);
            setJsonValidationError(null);
          }}
          className="text-[11px]"
        />
        <button
          type="button"
          disabled={loading || !jsonFile}
          onClick={async () => {
            if (!jsonFile) {
              setJsonValidationError("Select an extracted pattern JSON file first.");
              return;
            }
            const horizontalAngle = Number(horizontalFrontAngle);
            const verticalAngle = Number(verticalFrontAngle);
            if (
              jsonReconstructionMethod === "patent" &&
              (horizontalFrontAngle.trim() === "" || verticalFrontAngle.trim() === "" ||
                !Number.isFinite(horizontalAngle) || horizontalAngle < 0 || horizontalAngle >= 360 ||
                !Number.isFinite(verticalAngle) || verticalAngle < 0 || verticalAngle >= 360)
            ) {
              setJsonValidationError("Front angles must be finite values in [0, 360).");
              return;
            }
            setJsonValidationError(null);
            await onJsonSubmit(jsonFile, {
              reconstructionMethod: jsonReconstructionMethod,
              horizontalFrontAngleDeg: horizontalAngle,
              verticalFrontAngleDeg: verticalAngle,
            });
          }}
          className="bg-[#343477] hover:bg-[#484891] disabled:opacity-50 p-2 text-xs"
        >
          {loading ? "Loading JSON…" : "Load JSON pattern"}
        </button>
        {(jsonValidationError ?? validationError ?? error) && (
          <p role="alert" className="text-[11px] text-[#ff8080]">
            {jsonValidationError ?? validationError ?? error}
          </p>
        )}
      </section>
    </div>
  );
}
