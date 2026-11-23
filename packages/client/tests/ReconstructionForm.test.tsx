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

    expect((screen.getByRole("combobox", { name: /reconstruction method/i }) as HTMLSelectElement).value)
      .toBe("revolution");
    fireEvent.change(screen.getByLabelText(/extracted 2d pattern json/i), {
      target: { files: [new File(["{}"], "pattern.json", { type: "application/json" })] },
    });
    fireEvent.change(screen.getByRole("combobox", { name: /reconstruction method/i }), {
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
    fireEvent.change(screen.getByRole("combobox", { name: /reconstruction method/i }), {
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
