// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";

vi.mock("../src/hooks/useThreeScene", () => ({
  useThreeScene: () => ({ error: null, sceneRef: { current: null } }),
}));
vi.mock("../src/components/Viewport", () => ({
  Viewport: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../src/components/ControlPanel", () => ({
  ControlPanel: ({ children }: { children: ReactNode }) => <aside>{children}</aside>,
}));
vi.mock("../src/components/ReconstructionForm", () => ({
  ReconstructionForm: () => <div data-testid="image-form" />,
}));
vi.mock("../src/components/AnalyticalPatternForm", () => ({
  AnalyticalPatternForm: () => <div data-testid="analytical-form" />,
}));

afterEach(() => cleanup());

describe("App input source mode", () => {
  it("analyticalModeShowsOnlyOneInputSource", () => {
    render(<App />);

    const mode = screen.getByLabelText(/input mode/i) as HTMLSelectElement;
    expect(screen.getByTestId("image-form")).toBeTruthy();
    expect(screen.queryByTestId("analytical-form")).toBeNull();

    fireEvent.change(mode, { target: { value: "analytic" } });
    expect(screen.queryByTestId("image-form")).toBeNull();
    expect(screen.getByTestId("analytical-form")).toBeTruthy();

    fireEvent.change(mode, { target: { value: "image" } });
    expect(screen.getByTestId("image-form")).toBeTruthy();
    expect(screen.queryByTestId("analytical-form")).toBeNull();
  });
});
