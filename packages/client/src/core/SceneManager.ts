import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { AnalyticalPatternResponse, Pattern3d, PatternSample, PatternView, ReconstructionMethod } from "schema";
import {
  probeAnalyticalPatternAtPoint,
  probePatternAtPoint,
  type PatternProbe,
} from "./patternProbe";
import { buildViewProfilePoints } from "./viewProfile";

/**
 * SceneManager
 * Single responsibility: set up and maintain the four Three.js pillars
 *   - Scene
 *   - Camera
 *   - Renderer
 *   - Animation loop
 *
 * It knows nothing about React. It takes a native <canvas> and flat
 * parameters.
 */
export class SceneManager {
  private canvas: HTMLCanvasElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  private frame: THREE.Group;
  private axisLabels: THREE.Sprite[];
  private patternMesh: THREE.Mesh | null;
  private viewContours: THREE.Line[];
  private controls: OrbitControls;
  private animId: number | null;
  private raycaster: THREE.Raycaster;
  private pointer: THREE.Vector2;
  private probePattern: Pattern3d | null;
  private sourcePattern: PatternSample[] | null;
  private analyticalProbePattern: AnalyticalPatternResponse | null;
  private onProbe: ((probe: PatternProbe | null) => void) | null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // 1. SCENE
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f0f1a);

    // 2. CAMERA
    this.camera = new THREE.PerspectiveCamera(
      60,
      canvas.clientWidth / canvas.clientHeight,
      0.1,
      100,
    );
    this.camera.position.set(0, 0, 3);

    // 3. RENDERER
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      // Required so the PNG export can read the canvas outside the frame in
      // which it was drawn.
      preserveDrawingBuffer: true,
    });
    this.renderer.setSize(canvas.clientWidth, canvas.clientHeight);
    this.renderer.setPixelRatio(window.devicePixelRatio);

    // Lights
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1);
    dirLight.position.set(5, 5, 5);
    this.scene.add(dirLight);

    // The renderer is Y-up; the contract is the physical antenna frame, which
    // is Z-up. Rotating -90 degrees about X maps (x, y, z) to (x, z, -y), so
    // antenna +Z appears as renderer +Y. Applying it here, on a container,
    // keeps the vertex data in antenna coordinates for export and comparison.
    this.frame = new THREE.Group();
    this.frame.rotation.x = -Math.PI / 2;
    this.scene.add(this.frame);

    // Axes and labels share the physical antenna frame (X = red, Y = green,
    // Z = blue), so their directions remain meaningful while the camera orbits.
    this.frame.add(new THREE.AxesHelper(2));
    this.axisLabels = [
      this.addAxisLabel("X", 0xff3333, new THREE.Vector3(2.15, 0, 0)),
      this.addAxisLabel("Y", 0x33ff66, new THREE.Vector3(0, 2.15, 0)),
      this.addAxisLabel("Z", 0x6699ff, new THREE.Vector3(0, 0, 2.15)),
    ];

    this.patternMesh = null;
    this.viewContours = [];
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.probePattern = null;
    this.sourcePattern = null;
    this.analyticalProbePattern = null;
    this.onProbe = null;
    this.canvas.addEventListener("pointermove", this.handlePointerMove);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    // Keyboard support is required by RNF-05 (multiple input devices).
    this.controls.listenToKeyEvents(window);

    // 4. ANIMATION LOOP
    this.animId = null;
  }

  /**
   * Installs a pattern geometry, replacing and disposing any previous one.
   * The geometry is expected in the Z-up antenna frame; the container
   * handles the renderer's Y-up convention.
   */
  setPatternGeometry(geometry: THREE.BufferGeometry): void {
    if (this.patternMesh) {
      this.frame.remove(this.patternMesh);
      this.patternMesh.geometry.dispose();
      (this.patternMesh.material as THREE.Material).dispose();
    }

    const material = new THREE.MeshPhongMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      shininess: 40,
    });

    this.patternMesh = new THREE.Mesh(geometry, material);
    this.frame.add(this.patternMesh);
  }

  setViewProfiles(views: PatternView[], floorDb: number, radiusGamma: number, method: ReconstructionMethod | null): void {
    for (const contour of this.viewContours) {
      this.frame.remove(contour);
      contour.geometry.dispose();
      (contour.material as THREE.Material).dispose();
    }
    this.viewContours = views.map((view) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(
          buildViewProfilePoints(view, floorDb, radiusGamma, method).map(
          ({ x, y, z }) => new THREE.Vector3(x, y, z),
        ),
      );
      const contour = new THREE.LineLoop(
        geometry,
        new THREE.LineBasicMaterial({
          color: view.plane === "XY" ? 0x5eead4 : view.plane === "XZ" ? 0xfbbf24 : 0xc084fc,
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        }),
      );
      contour.renderOrder = 2;
      this.frame.add(contour);
      return contour;
    });
  }

  setProbeTarget(
    pattern: Pattern3d | null,
    sourcePattern: PatternSample[] | null,
    onProbe: ((probe: PatternProbe | null) => void) | null,
  ): void {
    this.probePattern = pattern;
    this.sourcePattern = sourcePattern;
    this.analyticalProbePattern = null;
    this.onProbe = onProbe;
  }

  setAnalyticalProbeTarget(
    pattern: AnalyticalPatternResponse,
    onProbe: ((probe: PatternProbe | null) => void) | null,
  ): void {
    this.probePattern = null;
    this.sourcePattern = null;
    this.analyticalProbePattern = pattern;
    this.onProbe = onProbe;
  }

  dispose(): void {
    this.stopLoop();
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.controls.dispose();
    if (this.patternMesh) {
      this.patternMesh.geometry.dispose();
      (this.patternMesh.material as THREE.Material).dispose();
    }
    for (const contour of this.viewContours) {
      contour.geometry.dispose();
      (contour.material as THREE.Material).dispose();
    }
    for (const label of this.axisLabels) {
      const material = label.material as THREE.SpriteMaterial;
      material.map?.dispose();
      material.dispose();
    }
    this.renderer.dispose();
  }

  private handlePointerMove = (event: PointerEvent): void => {
    if (!this.patternMesh || !this.onProbe) return;

    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) {
      this.onProbe(null);
      return;
    }

    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const intersection = this.raycaster.intersectObject(this.patternMesh, false)[0];
    if (!intersection) {
      this.onProbe(null);
      return;
    }

    const antennaPoint = this.patternMesh.worldToLocal(intersection.point.clone());
    const point = { x: antennaPoint.x, y: antennaPoint.y, z: antennaPoint.z };
    if (this.analyticalProbePattern) {
      this.onProbe(probeAnalyticalPatternAtPoint(point, this.analyticalProbePattern));
    } else if (this.probePattern && this.sourcePattern) {
      this.onProbe(probePatternAtPoint(point, this.probePattern, this.sourcePattern));
    }
  };

  private addAxisLabel(
    text: string,
    color: number,
    position: THREE.Vector3,
  ): THREE.Sprite {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("could not create a canvas context for axis labels");
    }
    context.font = "bold 72px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
    context.fillText(text, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(position);
    sprite.scale.set(0.28, 0.28, 0.28);
    this.frame.add(sprite);
    return sprite;
  }

  startLoop(): void {
    const animate = () => {
      this.animId = requestAnimationFrame(animate);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  stopLoop(): void {
    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  /**
   * Captures the current view as a PNG data URL.
   *
   * The renderer is created with preserveDrawingBuffer so the buffer is
   * still readable outside the frame that drew it; without it this returns
   * a blank image.
   */
  captureSnapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  /** Resizes when the container changes. */
  resize(w: number, h: number): void {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
