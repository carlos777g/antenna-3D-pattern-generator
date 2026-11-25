import { describe, expect, it } from "vitest";
import { validateAnalyticalPattern } from "../src/index";

function validResponse() {
  return {
    theta_steps: 8,
    phi_steps: 8,
    radii: new Array((8 - 1) * 8).fill(0.5),
    level_db: new Array((8 - 1) * 8).fill(-6),
    pole_north_radius: 1,
    pole_south_radius: 0,
    invalid_sample_count: 0,
    max_value: 1,
  };
}

describe("validateAnalyticalPattern", () => {
  it("accepts a response with the documented flat shape and bounds", () => {
    expect(() => validateAnalyticalPattern(validResponse())).not.toThrow();
  });

  it("rejects arrays that do not match the interior grid dimensions", () => {
    const response = validResponse();
    response.radii.pop();

    expect(() => validateAnalyticalPattern(response)).toThrow();
  });

  it.each([
    ["radii", Number.NaN],
    ["level_db", Number.POSITIVE_INFINITY],
  ] as const)("rejects non-finite values in %s", (field, invalidValue) => {
    const response = validResponse();
    response[field][3] = invalidValue;

    expect(() => validateAnalyticalPattern(response)).toThrow();
  });

  it("rejects radii outside [0, 1]", () => {
    const response = validResponse();
    response.radii[0] = 1.01;

    expect(() => validateAnalyticalPattern(response)).toThrow();
  });

  it("rejects positive normalized dB values", () => {
    const response = validResponse();
    response.level_db[0] = 0.01;

    expect(() => validateAnalyticalPattern(response)).toThrow();
  });

  it.each(["pole_north_radius", "pole_south_radius"] as const)(
    "rejects %s outside [0, 1]",
    (field) => {
      const response = validResponse();
      response[field] = -0.1;

      expect(() => validateAnalyticalPattern(response)).toThrow();
    },
  );

  it("rejects a negative invalid sample count", () => {
    const response = validResponse();
    response.invalid_sample_count = -1;

    expect(() => validateAnalyticalPattern(response)).toThrow();
  });

  it("rejects a non-positive or non-finite max_value", () => {
    const response = validResponse();

    expect(() => validateAnalyticalPattern({ ...response, max_value: 0 })).toThrow();
    expect(() => validateAnalyticalPattern({ ...response, max_value: Number.NaN })).toThrow();
  });

  it("rejects step counts outside their supported integer ranges", () => {
    const response = validResponse();

    expect(() => validateAnalyticalPattern({ ...response, theta_steps: 7 })).toThrow();
    expect(() => validateAnalyticalPattern({ ...response, phi_steps: 7 })).toThrow();
    expect(() => validateAnalyticalPattern({ ...response, theta_steps: 8.5 })).toThrow();
  });
});
