// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HeatmapLegend } from "../src/components/HeatmapLegend";

describe("HeatmapLegend", () => {
  it("shows the fixed dB endpoints and intermediate labels", () => {
    render(<HeatmapLegend />);

    expect(screen.getByText("+10 dB")).toBeTruthy();
    expect(screen.getByText("0 dB")).toBeTruthy();
    expect(screen.getByText("-20 dB")).toBeTruthy();
    expect(screen.getByText("-40 dB")).toBeTruthy();
  });
});
