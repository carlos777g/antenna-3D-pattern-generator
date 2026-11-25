// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReconstructionForm } from "../src/components/ReconstructionForm";
import type { ReconstructionInput } from "../src/core/reconstructionService";

describe("ReconstructionForm", () => {
  afterEach(() => cleanup());

  it("offers supported angular resolutions and defaults to 1 degree", () => {
    render(<ReconstructionForm onSubmit={vi.fn()} loading={false} error={null} />);

    const resolution = screen.getByRole("combobox", { name: /angular resolution/i });
    expect((resolution as HTMLSelectElement).value).toBe("1");
    expect(Array.from((resolution as HTMLSelectElement).options).map((option) => option.value))
      .toEqual(["1", "0.5", "0.2"]);
  });

  it("requires an image before submitting", () => {
    const onSubmit = vi.fn();
    render(<ReconstructionForm onSubmit={onSubmit} loading={false} error={null} />);

    fireEvent.submit(screen.getByRole("button", { name: /reconstruct/i }).closest("form")!);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/select a datasheet image/i)).toBeTruthy();
  });

  it("submits image and metadata", async () => {
    const onSubmit = vi.fn<(input: ReconstructionInput) => Promise<void>>();
    onSubmit.mockResolvedValue(undefined);
    render(<ReconstructionForm onSubmit={onSubmit} loading={false} error={null} />);

    fireEvent.change(screen.getByLabelText(/datasheet image/i), {
      target: { files: [new File(["png"], "antenna.png", { type: "image/png" })] },
    });
    fireEvent.change(screen.getByLabelText(/provider/i), { target: { value: "test" } });
    fireEvent.change(screen.getByLabelText(/angular resolution/i), {
      target: { value: "0.5" },
    });
    fireEvent.submit(screen.getByRole("button", { name: /reconstruct/i }).closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      provider: "test",
      plane: "XZ",
      reconstructionMethod: "revolution",
      angularStepDeg: 0.5,
    });
  });

  it("offers revolution by default and reveals two patent cut inputs and zero-degree angles", () => {
    render(<ReconstructionForm onSubmit={vi.fn()} loading={false} error={null} />);

    const method = screen.getByRole("combobox", { name: /image reconstruction method/i });
    expect((method as HTMLSelectElement).value).toBe("revolution");
    expect(screen.getByLabelText(/datasheet image/i)).toBeTruthy();
    expect(screen.queryByLabelText(/xy horizontal cut image/i)).toBeNull();

    fireEvent.change(method, { target: { value: "patent" } });
    expect(screen.getByLabelText(/xy horizontal cut image/i)).toBeTruthy();
    expect(screen.getByLabelText(/xz vertical cut image/i)).toBeTruthy();
    expect((screen.getByRole("spinbutton", { name: /xy front angle/i }) as HTMLInputElement).value).toBe("0");
    expect((screen.getByRole("spinbutton", { name: /xz front angle/i }) as HTMLInputElement).value).toBe("0");
  });

  it("submits two patent images with shared metadata and independent front angles", async () => {
    const onSubmit = vi.fn<(input: ReconstructionInput) => Promise<void>>();
    onSubmit.mockResolvedValue(undefined);
    render(<ReconstructionForm onSubmit={onSubmit} loading={false} error={null} />);
    fireEvent.change(screen.getByRole("combobox", { name: /image reconstruction method/i }), {
      target: { value: "patent" },
    });
    const xy = new File(["xy"], "same.png", { type: "image/png" });
    const xz = new File(["xz"], "same.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText(/xy horizontal cut image/i), { target: { files: [xy] } });
    fireEvent.change(screen.getByLabelText(/xz vertical cut image/i), { target: { files: [xz] } });
    fireEvent.change(screen.getByLabelText(/provider/i), { target: { value: "vendor" } });
    fireEvent.change(screen.getByLabelText(/antenna type/i), { target: { value: "patch" } });
    fireEvent.change(screen.getByLabelText(/polarization/i), { target: { value: "vertical" } });
    fireEvent.change(screen.getByLabelText(/xy front angle/i), { target: { value: "12.5" } });
    fireEvent.change(screen.getByLabelText(/xz front angle/i), { target: { value: "270" } });
    fireEvent.submit(screen.getByRole("button", { name: /reconstruct/i }).closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      xyImage: xy,
      xzImage: xz,
      provider: "vendor",
      antennaType: "patch",
      polarization: "vertical",
      reconstructionMethod: "patent",
      horizontalFrontAngleDeg: 12.5,
      verticalFrontAngleDeg: 270,
    });
  });

  it("rejects patent image submission when either cut is missing or an angle is invalid", () => {
    const onSubmit = vi.fn();
    render(<ReconstructionForm onSubmit={onSubmit} loading={false} error={null} />);
    fireEvent.change(screen.getByRole("combobox", { name: /image reconstruction method/i }), {
      target: { value: "patent" },
    });
    fireEvent.submit(screen.getByRole("button", { name: /reconstruct/i }).closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/both.*images/i);

    fireEvent.change(screen.getByLabelText(/xy horizontal cut image/i), {
      target: { files: [new File(["xy"], "xy.png", { type: "image/png" })] },
    });
    fireEvent.change(screen.getByLabelText(/xz vertical cut image/i), {
      target: { files: [new File(["xz"], "xz.png", { type: "image/png" })] },
    });
    fireEvent.change(screen.getByLabelText(/xy front angle/i), { target: { value: "360" } });
    fireEvent.submit(screen.getByRole("button", { name: /reconstruct/i }).closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/front angles/i);
  });

  it("shows an API error", () => {
    render(<ReconstructionForm onSubmit={vi.fn()} loading={false} error="API failed" />);

    expect(screen.getByRole("alert").textContent).toContain("API failed");
  });

  it("defaults JSON reconstruction to revolution and exposes patent angles at zero", async () => {
    const onJsonSubmit = vi.fn<(file: File, options: {
      reconstructionMethod: "revolution" | "patent";
      horizontalFrontAngleDeg: number;
      verticalFrontAngleDeg: number;
    }) => Promise<void>>();
    onJsonSubmit.mockResolvedValue(undefined);
    render(
      <ReconstructionForm
        onSubmit={vi.fn()}
        onJsonSubmit={onJsonSubmit}
        loading={false}
        error={null}
      />,
    );

    expect((screen.getByLabelText("Reconstruction method") as HTMLSelectElement).value)
      .toBe("revolution");
    fireEvent.change(screen.getByLabelText(/extracted 2d pattern json/i), {
      target: { files: [new File(["{}"], "pattern.json", { type: "application/json" })] },
    });
    fireEvent.change(screen.getByLabelText("Reconstruction method"), {
      target: { value: "patent" },
    });

    const horizontal = screen.getByRole("spinbutton", { name: /xy front angle/i }) as HTMLInputElement;
    const vertical = screen.getByRole("spinbutton", { name: /xz front angle/i }) as HTMLInputElement;
    expect(horizontal.value).toBe("0");
    expect(vertical.value).toBe("0");

    fireEvent.change(horizontal, { target: { value: "17.5" } });
    fireEvent.change(vertical, { target: { value: "270" } });
    fireEvent.click(screen.getByRole("button", { name: /load json pattern/i }));

    await waitFor(() => expect(onJsonSubmit).toHaveBeenCalledOnce());
    expect(onJsonSubmit.mock.calls[0]?.[1]).toEqual({
      reconstructionMethod: "patent",
      horizontalFrontAngleDeg: 17.5,
      verticalFrontAngleDeg: 270,
    });
  });

  it("does not submit patent JSON when a front angle is empty", async () => {
    const onJsonSubmit = vi.fn();
    render(
      <ReconstructionForm
        onSubmit={vi.fn()}
        onJsonSubmit={onJsonSubmit}
        loading={false}
        error={null}
      />,
    );
    fireEvent.change(screen.getByLabelText(/extracted 2d pattern json/i), {
      target: { files: [new File(["{}"], "pattern.json", { type: "application/json" })] },
    });
    fireEvent.change(screen.getByLabelText("Reconstruction method"), {
      target: { value: "patent" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /xy front angle/i }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /load json pattern/i }));

    expect(onJsonSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/front angles/i);
  });
});
