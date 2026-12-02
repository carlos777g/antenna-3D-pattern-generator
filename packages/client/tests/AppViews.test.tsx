// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionDocument } from "schema";
import type { ReconstructionInput } from "../src/core/reconstructionService";
import App from "../src/App";

const { submitReconstruction } = vi.hoisted(() => ({ submitReconstruction: vi.fn() }));

vi.mock("../src/core/reconstructionService", () => ({
  submitReconstruction,
  submitJsonReconstruction: vi.fn(),
}));
vi.mock("../src/hooks/useThreeScene", () => ({
  useThreeScene: () => ({ error: null, sceneRef: { current: null } }),
}));
vi.mock("../src/components/Viewport", () => ({
  Viewport: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("../src/components/ControlPanel", () => ({
  ControlPanel: ({ children }: { children: ReactNode }) => <aside>{children}</aside>,
}));
vi.mock("../src/components/ReconstructionForm", () => ({
  ReconstructionForm: ({ onSubmit }: { onSubmit: (input: ReconstructionInput) => void }) => (
    <button onClick={() => onSubmit({} as ReconstructionInput)}>Load sample</button>
  ),
}));
vi.mock("../src/components/AnalyticalPatternForm", () => ({
  AnalyticalPatternForm: () => <div />,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("App source view retention", () => {
  it("shows both returned profiles in the inset", async () => {
    const views: SessionDocument["views"] = ["XY", "XZ"].map((plane) => ({
      plane: plane as "XY" | "XZ",
      pattern: [
        { angleDeg: 0, magnitudeDb: 0 },
        { angleDeg: 90, magnitudeDb: -20 },
      ],
    }));
    submitReconstruction.mockResolvedValue({ views } as SessionDocument);
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Load sample" }));

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "XY 2D profile" })).toBeTruthy();
      expect(screen.getByRole("img", { name: "XZ 2D profile" })).toBeTruthy();
    });
  });
});
