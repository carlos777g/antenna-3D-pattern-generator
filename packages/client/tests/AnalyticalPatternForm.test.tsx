// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnalyticalPatternForm } from "../src/components/AnalyticalPatternForm";

const validResponse = {
  theta_steps: 90,
  phi_steps: 180,
  radii: new Array(89 * 180).fill(1),
  level_db: new Array(89 * 180).fill(0),
  pole_north_radius: 1,
  pole_south_radius: 1,
  invalid_sample_count: 0,
  max_value: 1,
};

function mockSuccess(invalidSampleCount = 0) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ ...validResponse, invalid_sample_count: invalidSampleCount }), {
      status: 200,
    }),
  ));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AnalyticalPatternForm", () => {
  it("analyticalFormOffersExactPresets", () => {
    render(<AnalyticalPatternForm onPattern={vi.fn()} />);
    const preset = screen.getByLabelText(/preset/i) as HTMLSelectElement;
    const expression = screen.getByLabelText(/expression/i) as HTMLInputElement;
    const cases = [
      ["isotropic", "1"],
      ["short-dipole", "sin(theta)"],
      ["half-wave-dipole", "cos(pi/2*cos(theta))/sin(theta)"],
      ["cardioid", "0.5*(1+cos(theta))"],
      ["pencil-beam", "exp(-(theta/0.3)^2)"],
    ];

    for (const [value, expectedExpression] of cases) {
      fireEvent.change(preset, { target: { value } });
      expect(expression.value).toBe(expectedExpression);
      expect((screen.getByLabelText(/quantity/i) as HTMLSelectElement).value).toBe("field");
    }
  });

  it("exposes the documented defaults and input ranges", () => {
    render(<AnalyticalPatternForm onPattern={vi.fn()} />);

    expect((screen.getByLabelText(/quantity/i) as HTMLSelectElement).value).toBe("field");
    const thetaSteps = screen.getByLabelText(/theta steps/i) as HTMLInputElement;
    const phiSteps = screen.getByLabelText(/phi steps/i) as HTMLInputElement;
    const dynamicRange = screen.getByLabelText(/dynamic range/i) as HTMLInputElement;
    expect(thetaSteps.value).toBe("90");
    expect(thetaSteps.min).toBe("8");
    expect(thetaSteps.max).toBe("360");
    expect(phiSteps.value).toBe("180");
    expect(phiSteps.min).toBe("8");
    expect(phiSteps.max).toBe("720");
    expect(dynamicRange.value).toBe("40");
    expect(dynamicRange.min).toBe("10");
    expect(dynamicRange.max).toBe("120");
    expect((screen.getByLabelText(/linear scale/i) as HTMLInputElement).checked).toBe(false);
  });

  it("analyticalFormDebouncesRequestsFor300ms", async () => {
    vi.useFakeTimers();
    mockSuccess();
    const onPattern = vi.fn();
    render(<AnalyticalPatternForm onPattern={onPattern} />);
    fireEvent.change(screen.getByLabelText(/expression/i), { target: { value: "cos(phi)" } });

    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });

    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0]?.[1]?.body as string)).toMatchObject({
      expression: "cos(phi)",
      quantity: "field",
      theta_steps: 90,
      phi_steps: 180,
      dynamic_range_db: 40,
      linear_scale: false,
    });
    expect(onPattern).toHaveBeenCalledOnce();
  });

  it("analyticalFormAbortsPreviousRequest", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<AnalyticalPatternForm onPattern={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(fetchMock).toHaveBeenCalledOnce();

    fireEvent.change(screen.getByLabelText(/expression/i), { target: { value: "sin(phi)" } });
    expect(signals[0]?.aborted).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("analyticalFormShowsStructuredErrorsAndInvalidSampleWarning", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        code: "UNKNOWN_FUNCTION",
        message: "unknown function: nope",
        position: 2,
      }), { status: 422 }),
    ));
    const { rerender } = render(<AnalyticalPatternForm onPattern={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByRole("alert").textContent).toContain("UNKNOWN_FUNCTION");
    expect(screen.getByRole("alert").textContent).toContain("character 2");

    mockSuccess(3);
    rerender(<AnalyticalPatternForm onPattern={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByRole("status").textContent).toMatch(/3.*invalid/i);
  });

  it("does not show a warning for a valid response", async () => {
    vi.useFakeTimers();
    mockSuccess();
    render(<AnalyticalPatternForm onPattern={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });

    expect(screen.queryByRole("status")).toBeNull();
  });
});
