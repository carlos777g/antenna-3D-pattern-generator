import * as THREE from "three";
import { validateAnalyticalPattern, type AnalyticalPatternResponse } from "schema";
import { ColorMapper } from "./ColorMapper";

/** Pure conversion from a validated analytic API response to render geometry. */
export class AnalyticalGeometryBuilder {
  static build(response: AnalyticalPatternResponse): THREE.BufferGeometry {
    validateAnalyticalPattern(response);

    const { theta_steps: thetaSteps, phi_steps: phiSteps } = response;
    const ringCount = thetaSteps - 1;
    const vertexCount = 2 + ringCount * phiSteps;
    const northPoleIndex = 0;
    const southPoleIndex = vertexCount - 1;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);

    function setVertex(index: number, theta: number, phi: number, radius: number): void {
      const sinTheta = Math.sin(theta);
      positions[index * 3] = radius * sinTheta * Math.cos(phi);
      positions[index * 3 + 1] = radius * sinTheta * Math.sin(phi);
      positions[index * 3 + 2] = radius * Math.cos(theta);

      const color = ColorMapper.jet(radius);
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }

    setVertex(northPoleIndex, 0, 0, response.pole_north_radius);
    for (let thetaIndex = 1; thetaIndex < thetaSteps; thetaIndex += 1) {
      const theta = thetaIndex * Math.PI / thetaSteps;
      const rowStart = 1 + (thetaIndex - 1) * phiSteps;
      for (let phiIndex = 0; phiIndex < phiSteps; phiIndex += 1) {
        const phi = phiIndex * 2 * Math.PI / phiSteps;
        const sampleIndex = (thetaIndex - 1) * phiSteps + phiIndex;
        setVertex(rowStart + phiIndex, theta, phi, response.radii[sampleIndex] ?? 0);
      }
    }
    setVertex(southPoleIndex, Math.PI, 0, response.pole_south_radius);

    const indices = new Uint32Array(6 * ringCount * phiSteps);
    let cursor = 0;
    const pushTriangle = (a: number, b: number, c: number): void => {
      indices[cursor] = a;
      indices[cursor + 1] = b;
      indices[cursor + 2] = c;
      cursor += 3;
    };

    // North fan, wound outward in the +Z direction.
    for (let phiIndex = 0; phiIndex < phiSteps; phiIndex += 1) {
      const nextPhi = (phiIndex + 1) % phiSteps;
      pushTriangle(northPoleIndex, 1 + phiIndex, 1 + nextPhi);
    }

    // Join each pair of adjacent interior rings; modulo closes the seam.
    for (let ringIndex = 0; ringIndex < ringCount - 1; ringIndex += 1) {
      const currentStart = 1 + ringIndex * phiSteps;
      const nextStart = currentStart + phiSteps;
      for (let phiIndex = 0; phiIndex < phiSteps; phiIndex += 1) {
        const nextPhi = (phiIndex + 1) % phiSteps;
        const a = currentStart + phiIndex;
        const b = currentStart + nextPhi;
        const c = nextStart + phiIndex;
        const d = nextStart + nextPhi;
        pushTriangle(a, c, b);
        pushTriangle(b, c, d);
      }
    }

    // South fan, wound outward in the -Z direction.
    const lastRingStart = 1 + (ringCount - 1) * phiSteps;
    for (let phiIndex = 0; phiIndex < phiSteps; phiIndex += 1) {
      const nextPhi = (phiIndex + 1) % phiSteps;
      pushTriangle(lastRingStart + phiIndex, southPoleIndex, lastRingStart + nextPhi);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    return geometry;
  }
}
