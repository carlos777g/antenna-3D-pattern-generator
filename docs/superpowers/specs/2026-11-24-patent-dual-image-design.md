# Patent reconstruction from two images — design

## Goal

Allow users who have separate datasheet images for the two orthogonal patent
cuts to run the existing US7535425B2 hybrid reconstruction without manually
creating a combined JSON session. One image is explicitly assigned to the XY
horizontal cut and one to the XZ vertical cut. Existing one-image revolution
and prepared-JSON workflows remain available.

## Accepted decisions

- The input consists of two separate images from the same antenna datasheet:
  one XY horizontal cut and one XZ vertical cut. The UI labels the roles; the
  system never guesses them from filenames or pixels.
- Patent remains explicit as a reconstruction method. A method selector is
  added to the image reconstruction form. `revolution` retains its current
  single-image input; choosing `patent` shows required XY and XZ image inputs.
- Both cuts share provider, antenna type, polarization, and angular resolution.
  Their `frontAngleDeg` controls remain independent and default to 0 degrees.
- Use a patent-specific multipart API route rather than changing the existing
  one-image route's multipart contract. The route accepts `xyImage` and
  `xzImage`, plus the shared metadata, angular step, and both front angles.
- Node validates both uploads, writes them into a per-request temporary
  directory, forwards their paths and explicit roles to Python, then removes
  temporary files on success or failure.
- Python runs the existing image extraction pipeline separately for XY and XZ,
  associates the resulting samples with their declared roles, and dispatches
  the combined session to `reconstruct_patent`. It reports extraction errors
  with the failed role; no partial session is persisted.
- A successful response and persisted session have top-level `plane: "XZ"`,
  exactly two views in XY/XZ roles with their selected front angles, and the
  existing patent `pattern3d` and diagnostics contract. No schema change is
  expected.
- The existing prepared-JSON endpoint remains supported. No upload of XY+YZ,
  automatic plane inference, or change to the revolution algorithm is included.

## User flow

1. The user selects `revolution` or `patent` in the existing image
   reconstruction form. Revolution keeps one image and its vertical-plane
   selector. Patent presents two required image controls labelled `XY
   horizontal cut` and `XZ vertical cut`, and independent front-angle inputs.
2. Provider, antenna type, polarization, and angular resolution are supplied
   once and apply to both images.
3. The client sends one multipart request. For patent it includes the two files
   and explicit method/role-specific fields; it does not construct JSON in the
   browser.
4. The API returns one reconstructed session. Existing rendering consumes its
   `pattern3d`; the current session and diagnostics display behavior is retained.

## Components and interfaces

### Client

- Extend the image submission input to distinguish revolution from patent.
- Keep the single-image revolution request unchanged.
- Add a patent submission path that sends `xyImage` and `xzImage` as separate
  multipart fields, plus provider/metadata, angular resolution, and finite
  front angles in `[0, 360)`.
- Validate that both files are selected and that angles are finite and in
  range before submitting. Show API extraction errors through the existing
  request error UI.
- Keep the prepared-JSON workflow separate and backward compatible.

### Node API

- Add a patent-specific route (proposed path: `POST /api/reconstruction/patent`)
  with multipart fields `xyImage` and `xzImage`.
- Apply the configured image size limit per file and the existing allow-list
  of supported image MIME types. Require both files and reject malformed
  metadata, unsupported angular steps, and invalid front angles with controlled
  4xx responses.
- Write uploads under a unique request directory using role-specific names and
  extensions suitable for the current image loader. Forward a typed Python
  request with `plane: "XZ"`, `reconstructionMethod: "patent"`, both image
  paths, shared extraction metadata, both front angles, angular resolution, and
  the request output directory.
- Validate the Python response, persist one session only after successful
  extraction and reconstruction, and clean up temporary files in all paths.

### Python protocol and extraction

- Add an explicit patent image request shape carrying distinct XY/XZ image
  paths; it must not fall through to `process_single_image` for only one image.
- Call `process_single_image` twice with the shared provider and settings, once
  with `plane="XY"` and once with `plane="XZ"`. Use distinct temporary stems so
  extraction artifacts cannot overwrite one another.
- Load the two extracted sessions, preserve the XY and XZ role assignments,
  attach the respective front angles, and create a single patent input session
  with top-level plane XZ.
- Wrap each extraction failure with the corresponding role while retaining a
  controlled protocol error. Do not return or persist a partial session.
- Pass the combined session to the existing `reconstruct_patent` and result
  writer. Reuse the current equation, coordinate, normalization, and diagnostic
  behavior unchanged.

## Validation and failure handling

- Both role-specific image files are required; duplicate or missing role
  assignments are impossible to infer and are rejected.
- The two files must be accepted image formats and stay within configured
  upload limits. Provider selection must name an existing extraction
  configuration; unsupported providers surface as a controlled error.
- Front angles must be finite and in `[0, 360)`. Angular resolution must be one
  of the currently supported values.
- XY extraction and XZ extraction errors identify the failing view. A failure
  in either stage aborts the request, produces no session JSON, and still
  removes request-scoped temporary files.
- A successful result must pass `validatePattern3d`, have the standard patent
  diagnostics, and be stored as one session document.
- The existing JSON endpoint and one-image revolution route remain
  independently usable and retain their current behavior.

## Test strategy

- Client form tests verify method defaults, conditional XY/XZ file controls,
  required file validation, independent angle defaults/values, and continued
  one-image revolution submission.
- Client service tests inspect the multipart request to verify distinct image
  fields, metadata, method, angle values, and angular resolution; invalid
  angles or missing files must not produce a request.
- Server route tests verify both files and role assignments reach the Python
  runner, method and settings are forwarded, successful results are persisted,
  missing/invalid files and angles are rejected, and temporary files are
  removed on both success and failure.
- Python protocol tests verify two explicit extraction calls with XY/XZ plane
  roles, combined session assembly, front-angle propagation, patent dispatch,
  and role-specific extraction errors. Test that patent image requests never
  take the single-image revolution path.
- Run the full Python, schema, server, and client suites and their typechecks;
  run client lint as well.

## Out of scope

- Automatic XY/XZ role inference, XY+YZ reconstruction, and arbitrary plane
  rotation.
- Extracting both cuts from one composite image.
- Per-image provider, polarization, or angular-resolution settings.
- Analytic-expression input or changes to the patent equations and diagnostics.
- Replacing or removing the prepared-JSON API.
