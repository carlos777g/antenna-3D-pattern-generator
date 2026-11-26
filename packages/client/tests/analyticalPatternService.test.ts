import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnalyticalPatternRequest } from "schema";
import { AnalyticalPatternApiError, submitAnalyticalPattern } from "../src/core/analyticalPatternService";

const validResponse = {
  theta_steps: 8,
  phi_steps: 8,
  radii: new Array(7 * 8).fill(1),
  level_db: new Array(7 * 8).fill(0),
  pole_north_radius: 1,
  pole_south_radius: 1,
  invalid_sample_count: 0,
  max_value: 1,
};

const validRequest: AnalyticalPatternRequest = {
  expression: "sin(theta)",
  quantity: "field",
  dynamic_range_db: 40,
  theta_steps: 8,
  phi_steps: 8,
  linear_scale: true,
};

afterEach(() => vi.unstubAllGlobals());

describe("submitAnalyticalPattern", () => {
  it("posts the request and returns a validated analytical response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(validResponse), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await submitAnalyticalPattern(validRequest, new AbortController().signal);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/pattern/analytical");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validRequest),
    });
    expect(result).toEqual(validResponse);
  });

  it("passes the signal through to fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(validResponse), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await submitAnalyticalPattern(validRequest, controller.signal);

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ signal: controller.signal });
  });

  it("rejects a malformed successful response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...validResponse, radii: [] }), { status: 200 }),
    ));

    await expect(
      submitAnalyticalPattern(validRequest, new AbortController().signal),
    ).rejects.toThrow(/radii/);
  });

  it("throws a typed error with the structured 422 payload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        code: "UNKNOWN_FUNCTION",
        message: "unknown function: unsafe",
        position: 4,
      }), { status: 422 }),
    ));

    const pending = submitAnalyticalPattern(validRequest, new AbortController().signal);
    await expect(pending).rejects.toBeInstanceOf(AnalyticalPatternApiError);
    await expect(pending).rejects.toMatchObject({
      code: "UNKNOWN_FUNCTION",
      message: "unknown function: unsafe",
      position: 4,
    });
  });

  it("falls back to an HTTP error for malformed failure payloads", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response("not json", { status: 502 }),
    ));

    await expect(
      submitAnalyticalPattern(validRequest, new AbortController().signal),
    ).rejects.toThrow(/502/);
  });
});
