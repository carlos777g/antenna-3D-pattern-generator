import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReconstructionForm } from "../src/components/ReconstructionForm";
import type { ReconstructionInput } from "../src/core/reconstructionService";

describe("ReconstructionForm", () => {
  it("requires an image before submitting", () => {
    const onSubmit = vi.fn();
    render(<ReconstructionForm onSubmit={onSubmit} loading={false} error={null} />);

    fireEvent.click(screen.getByRole("button", { name: /reconstruct/i }));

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
    fireEvent.click(screen.getByRole("button", { name: /reconstruct/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      provider: "test",
      plane: "XZ",
      reconstructionMethod: "revolution",
    });
  });

  it("shows an API error", () => {
    render(<ReconstructionForm onSubmit={vi.fn()} loading={false} error="API failed" />);

    expect(screen.getByRole("alert").textContent).toContain("API failed");
  });
});
