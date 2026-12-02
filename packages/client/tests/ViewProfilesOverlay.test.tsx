// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PatternView } from "schema";
import { ViewProfilesOverlay } from "../src/components/ViewProfilesOverlay";

afterEach(() => cleanup());

describe("ViewProfilesOverlay", () => {
  it("shows the source profiles with plane labels", () => {
    const views: PatternView[] = ["XY", "XZ"].map((plane) => ({
      plane: plane as "XY" | "XZ",
      pattern: [
        { angleDeg: 0, magnitudeDb: 0 },
        { angleDeg: 90, magnitudeDb: -20 },
      ],
    }));

    render(<ViewProfilesOverlay views={views} />);

    expect(screen.getByRole("complementary", { name: "Original 2D input views" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "XY 2D profile" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "XZ 2D profile" })).toBeTruthy();
  });

  it("does not render when there are no source views", () => {
    const { container } = render(<ViewProfilesOverlay views={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
