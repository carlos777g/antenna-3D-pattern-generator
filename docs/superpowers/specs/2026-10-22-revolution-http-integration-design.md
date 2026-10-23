# Revolution Reconstruction and HTTP Integration — Design

Status: approved conversational design, pending implementation.
Scope: first end-to-end reconstruction flow from the React client through the
Node API and the Python reconstruction service.

## 1. Goal

Allow the user to submit a datasheet image and its metadata in the React
frontend, run the existing Python extraction pipeline followed by the
`revolution` reconstruction method, persist the resulting session in Node,
and render the returned `pattern3d` document with Three.js.

The public HTTP server is Node/Express. Python remains a numerical processing
module and is invoked by Node as a child process; FastAPI is not introduced.

## 2. Responsibilities

### Frontend

The React client owns input forms, upload state, error presentation and
Three.js rendering. It sends image data and metadata to Node and consumes the
returned session document. It does not extract images or perform
reconstruction mathematics.

Three.js converts the contract's `pattern3d` grid into a visual
`BufferGeometry`. Python does not emit `x`, `y`, or `z` mesh vertices.

### Node/Express

Node is the only public HTTP boundary. It validates request metadata, stores a
temporary upload, starts Python with `child_process.spawn`, parses its JSON
response, validates the session contract, persists one JSON file per session,
and returns that document to the client.

The server is TypeScript with strict mode, consistent with the repository
contract and `packages/schema`.

### Python

Python owns image extraction, normalization, reconstruction algorithms, and
the JSON protocol used by Node. The existing CLI remains available for manual
and regression testing. A new `--request-stdin` mode is additive rather than
replacing the current CLI.

## 3. Revolution method

The method accepts exactly one vertical view (`XZ` or `YZ`). An `XY` view is
rejected because it contains no elevation profile for a sweep around `Z`.

The 360-degree vertical cut contains two profiles. The method maps both onto
the same elevation domain, converts their dB values to linear power gain,
averages the corresponding samples, and uses that symmetric profile for every
azimuth:

```text
G(theta, phi) = gv_sym(theta)
gv_sym(theta) = (gv_front(theta) + gv_back(theta)) / 2
```

No dB values are averaged. The result is normalized to a 0 dB maximum,
converted back to dB with a finite floor, and emitted as the 181 x 360
row-major `pattern3d` grid defined by `docs/data-schema.md`.

The result carries `symmetryAssumption: "axial"` and a diagnostic containing
the maximum front/back disagreement in dB. A diagnostic does not alter the
contract's geometry or introduce an additional mesh representation.

## 4. Python protocol

The existing commands remain supported:

```bash
python main.py
python main.py --image ... --manufacturer ... --plane XZ
```

The new machine-readable mode is:

```bash
python main.py --request-stdin
```

Node sends one JSON request through stdin. The request references a temporary
image path and contains provider, antenna metadata, plane, and
`reconstructionMethod`. Python writes exactly one JSON response to stdout and
sends logs to stderr. Non-zero exit codes and structured error payloads
distinguish invalid input from processing failure.

The reconstruction implementation lives under:

```text
python/reconstruction-service/reconstruction/
├── common.py
├── result.py
└── revolution.py
```

Image extraction remains under `modules/`. `pipeline.py` and `main.py` remain
orchestration and boundary layers rather than containing numerical formulas.

## 5. HTTP API

The initial endpoint is synchronous:

```http
POST /api/reconstruction
Content-Type: multipart/form-data
```

The multipart request includes one image and metadata fields including
`provider`, `antennaType`, `polarization`, `plane`, and
`reconstructionMethod: "revolution"`.

The endpoint performs the following sequence:

1. Validate metadata and upload limits.
2. Generate a session UUID.
3. Store the upload in a temporary location.
4. Spawn Python in `--request-stdin` mode with a bounded timeout.
5. Parse and validate the returned session document.
6. Persist `data/sessions/{uuid}.json`.
7. Remove temporary files.
8. Return the session document.

The read endpoint is:

```http
GET /api/sessions/:id
```

It reads the requested session JSON directly from the sessions directory.
There is no shared mutable session index.

## 6. Frontend flow

The client adds an input form and submits the multipart request through a
typed API client. On success it stores the returned `SessionDocument`, passes
its `pattern3d` to the existing validation and geometry pipeline, and shows
the axial-symmetry limitation and reconstruction diagnostics.

The existing Three.js responsibilities remain unchanged:

```text
pattern3d → validatePattern3d → GeometryBuilder → SceneManager
```

## 7. Errors and resource limits

- Invalid metadata returns HTTP 400.
- Unsupported reconstruction methods or planes return HTTP 422.
- Python validation failures return a structured client-visible error.
- Python timeout or process failure returns HTTP 502/504 as appropriate.
- Uploaded files and Python output are size-limited.
- Python is started with `spawn`, never through a shell command string.
- Temporary uploads are deleted on both success and failure.
- Python logs remain on stderr and cannot corrupt the JSON stdout protocol.

## 8. Testing

Python tests cover the revolution formula, front/back averaging, rejection of
horizontal views, grid shape, poles, normalization, and finite output.

Node tests cover request validation, Python process success/failure/timeout,
session persistence, and the GET endpoint. Client tests cover multipart
submission state and rendering of the returned `pattern3d`.

The final verification runs Python tests, server tests, client tests, strict
TypeScript checks, and a manual end-to-end request with a calibrated vertical
datasheet.

## 9. Deferred work

The two-view interpolation/patent method is not implemented in this phase.
Its method identifier remains reserved in the shared type contract, but the
HTTP endpoint rejects it until its own implementation is approved and tested.
