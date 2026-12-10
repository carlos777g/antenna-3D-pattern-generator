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
  const [provider, setProvider] = useState("taoglas");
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
        setValidationError("Selecciona una imagen antes de reconstruir.");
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
      setValidationError("Selecciona ambas imágenes de corte, XY y XZ, antes de reconstruir.");
      return;
    }
    const horizontalAngle = Number(imageHorizontalFrontAngle);
    const verticalAngle = Number(imageVerticalFrontAngle);
    if (
      imageHorizontalFrontAngle.trim() === "" || imageVerticalFrontAngle.trim() === "" ||
      !Number.isFinite(horizontalAngle) || horizontalAngle < 0 || horizontalAngle >= 360 ||
      !Number.isFinite(verticalAngle) || verticalAngle < 0 || verticalAngle >= 360
    ) {
      setValidationError("Los ángulos frontales deben ser valores finitos entre 0° y menos de 360°.");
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
      <h2 className="text-[#67e8f9] text-lg font-bold border-b border-[#475569] pb-2">
        Reconstrucción
      </h2>
      <label className="text-sm text-[#d1d5db]" htmlFor="image-reconstruction-method">
        Método de reconstrucción de imagen
      </label>
      <select
        id="image-reconstruction-method"
        value={imageReconstructionMethod}
        onChange={(event) => {
          setImageReconstructionMethod(event.target.value as "revolution" | "patent");
          setValidationError(null);
        }}
        className="cursor-pointer bg-[#1e293b] border border-[#64748b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="revolution">Revolución</option>
        <option value="patent">Híbrido de dos cortes</option>
      </select>
      {imageReconstructionMethod === "revolution" ? (
        <>
          <label className="text-sm text-[#d1d5db]" htmlFor="datasheet-image">
            Imagen de ficha técnica
          </label>
          <input
            id="datasheet-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setImage(event.target.files?.[0] ?? null)}
            className="cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-cyan-700 file:px-3 file:py-2 file:text-white hover:file:bg-cyan-600"
          />
        </>
      ) : (
        <>
          <label className="text-sm text-[#d1d5db]" htmlFor="xy-cut-image">
            Imagen del corte horizontal XY
          </label>
          <input
            id="xy-cut-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setXyImage(event.target.files?.[0] ?? null)}
            className="cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-cyan-700 file:px-3 file:py-2 file:text-white hover:file:bg-cyan-600"
          />
          <label className="text-sm text-[#d1d5db]" htmlFor="xz-cut-image">
            Imagen del corte vertical XZ
          </label>
          <input
            id="xz-cut-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            required
            onChange={(event) => setXzImage(event.target.files?.[0] ?? null)}
            className="cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-cyan-700 file:px-3 file:py-2 file:text-white hover:file:bg-cyan-600"
          />
          <label className="text-sm text-[#d1d5db]" htmlFor="image-xy-front-angle">
        Ángulo frontal XY (grados)
          </label>
          <input
            id="image-xy-front-angle"
            type="number"
            min="0"
            max="359.999999"
            step="any"
            value={imageHorizontalFrontAngle}
            onChange={(event) => setImageHorizontalFrontAngle(event.target.value)}
            className="bg-[#101020] border border-[#333] p-2 text-sm"
          />
          <label className="text-sm text-[#d1d5db]" htmlFor="image-xz-front-angle">
        Ángulo frontal XZ (grados)
          </label>
          <input
            id="image-xz-front-angle"
            type="number"
            min="0"
            max="359.999999"
            step="any"
            value={imageVerticalFrontAngle}
            onChange={(event) => setImageVerticalFrontAngle(event.target.value)}
            className="bg-[#101020] border border-[#333] p-2 text-sm"
          />
        </>
      )}
      <label className="text-sm text-[#d1d5db]" htmlFor="provider">
        Proveedor
      </label>
      <select
        id="provider"
        value={provider}
        onChange={(event) => setProvider(event.target.value)}
        className="cursor-pointer bg-[#1e293b] border border-[#64748b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="taoglas">Taoglas</option>
        <option value="rfelements">RF Elements</option>
        <option value="sample">Sample</option>
      </select>
      <label className="text-sm text-[#d1d5db]" htmlFor="antenna-type">
        Tipo de antena
      </label>
      <select
        id="antenna-type"
        value={antennaType}
        onChange={(event) => setAntennaType(event.target.value)}
        className="cursor-pointer bg-[#1e293b] border border-[#64748b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="">Sin especificar</option>
        <option value="patch">Patch</option>
        <option value="dipole">Dipolo</option>
        <option value="monopole">Monopolo</option>
        <option value="yagi">Yagi</option>
      </select>
      <label className="text-sm text-[#d1d5db]" htmlFor="polarization">
        Polarización
      </label>
      <select
        id="polarization"
        value={polarization}
        onChange={(event) => setPolarization(event.target.value)}
        className="cursor-pointer bg-[#1e293b] border border-[#64748b] p-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <option value="">Sin especificar</option>
        <option value="horizontal">Horizontal</option>
        <option value="vertical">Vertical</option>
        <option value="linear">Lineal</option>
        <option value="circular">Circular</option>
      </select>
      {imageReconstructionMethod === "revolution" && (
        <>
          <label className="text-sm text-[#d1d5db]" htmlFor="plane">
        Plano del corte vertical
          </label>
          <select
            id="plane"
            value={plane}
            onChange={(event) => setPlane(event.target.value as "XZ" | "YZ")}
            className="bg-[#101020] border border-[#333] p-2 text-sm"
          >
            <option value="XZ">XZ</option>
            <option value="YZ">YZ</option>
          </select>
        </>
      )}
      <label className="text-sm text-[#d1d5db]" htmlFor="angular-resolution">
        Resolución angular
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
        className="bg-[#101020] border border-[#333] p-2 text-sm"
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
        className="cursor-pointer rounded bg-cyan-700 hover:bg-cyan-600 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 p-2 text-sm font-semibold"
      >
        {loading ? "Reconstruyendo…" : "Reconstruir"}
      </button>
      </form>
      <section className="flex flex-col gap-3 border-t border-[#333] pt-4">
        <h3 className="text-[#7b7bff] text-xs font-bold">Reconstrucción desde JSON</h3>
      <label className="text-sm text-[#d1d5db]" htmlFor="json-reconstruction-method">
          Método de reconstrucción
        </label>
        <select
          id="json-reconstruction-method"
          value={jsonReconstructionMethod}
          onChange={(event) => setJsonReconstructionMethod(event.target.value as "revolution" | "patent")}
          className="bg-[#101020] border border-[#333] p-2 text-sm"
        >
          <option value="revolution">Revolución</option>
          <option value="patent">Híbrido de dos cortes</option>
        </select>
        {jsonReconstructionMethod === "patent" && (
          <>
            <label className="text-sm text-[#d1d5db]" htmlFor="xy-front-angle">
              Ángulo frontal XY (grados)
            </label>
            <input
              id="xy-front-angle"
              type="number"
              min="0"
              max="359.999999"
              step="any"
              value={horizontalFrontAngle}
              onChange={(event) => setHorizontalFrontAngle(event.target.value)}
              className="bg-[#101020] border border-[#333] p-2 text-sm"
            />
            <label className="text-sm text-[#d1d5db]" htmlFor="xz-front-angle">
              Ángulo frontal XZ (grados)
            </label>
            <input
              id="xz-front-angle"
              type="number"
              min="0"
              max="359.999999"
              step="any"
              value={verticalFrontAngle}
              onChange={(event) => setVerticalFrontAngle(event.target.value)}
              className="bg-[#101020] border border-[#333] p-2 text-sm"
            />
          </>
        )}
        <label className="text-sm text-[#d1d5db]" htmlFor="pattern-json">
          Archivo JSON del patrón 2D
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
              setJsonValidationError("Selecciona primero el archivo JSON del patrón extraído.");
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
              setJsonValidationError("Los ángulos frontales deben ser valores finitos entre 0° y menos de 360°.");
              return;
            }
            setJsonValidationError(null);
            await onJsonSubmit(jsonFile, {
              reconstructionMethod: jsonReconstructionMethod,
              horizontalFrontAngleDeg: horizontalAngle,
              verticalFrontAngleDeg: verticalAngle,
            });
          }}
          className="cursor-pointer rounded bg-indigo-700 hover:bg-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 p-2 text-sm font-semibold"
        >
          {loading ? "Cargando JSON…" : "Cargar patrón JSON"}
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
