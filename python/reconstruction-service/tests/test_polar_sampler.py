# test_polar_sampler.py
"""
Regression tests for the polar sampler.

The polarity test below exists because commit 978d3af changed the mask
convention to 255 = pattern without updating this module, which silently
inverted every extraction. Keep it.
"""
import numpy as np
import pytest

from modules.polar_sampler import (
    PATTERN_PIXEL,
    coverage_ratio,
    fill_angular_gaps,
    sample_polar,
)

from conftest import SYNTHETIC_CENTER, SYNTHETIC_OUTER_RADIUS

DB_SCALE = {"center_db": -40.0, "outer_db": 10.0}


def test_pattern_pixel_constant_is_255():
    """Guards the module-wide mask convention against another silent flip."""
    assert PATTERN_PIXEL == 255


def test_full_disc_yields_720_samples_at_half_degree_resolution(synthetic_pattern_mask):
    samples = sample_polar(
        synthetic_pattern_mask, SYNTHETIC_CENTER, SYNTHETIC_OUTER_RADIUS, DB_SCALE
    )
    assert len(samples) == 720
    assert [s["angle_deg"] for s in samples] == [a * 0.5 for a in range(720)]
    assert all(s["magnitude_db"] is not None for s in samples)


def test_disc_edge_maps_to_outer_db(synthetic_pattern_mask):
    """
    The disc radius equals outer_radius_px, so every ray's outermost pattern
    pixel sits on the calibration ring and must read as outer_db.
    """
    samples = sample_polar(
        synthetic_pattern_mask, SYNTHETIC_CENTER, SYNTHETIC_OUTER_RADIUS, DB_SCALE
    )
    magnitudes = [s["magnitude_db"] for s in samples]
    assert all(abs(m - DB_SCALE["outer_db"]) <= 0.6 for m in magnitudes)


def test_half_radius_disc_maps_to_midpoint_db():
    """Linear radial calibration: half the radius is half the dB span."""
    size = 301
    cx, cy = 150, 150
    half_radius = SYNTHETIC_OUTER_RADIUS // 2
    ys, xs = np.mgrid[0:size, 0:size]
    mask = np.zeros((size, size), dtype=np.uint8)
    mask[(xs - cx) ** 2 + (ys - cy) ** 2 <= half_radius ** 2] = 255

    samples = sample_polar(mask, (cx, cy), SYNTHETIC_OUTER_RADIUS, DB_SCALE)
    midpoint = (DB_SCALE["center_db"] + DB_SCALE["outer_db"]) / 2
    magnitudes = [s["magnitude_db"] for s in samples]
    assert all(abs(m - midpoint) <= 0.8 for m in magnitudes)


def test_inverted_polarity_mask_finds_nothing(synthetic_pattern_mask):
    """
    A mask using the OLD convention (0 = pattern) must yield no samples, not
    silently inverted ones. This is the shape the bug took.
    """
    inverted = np.where(synthetic_pattern_mask == 255, 0, 255).astype(np.uint8)
    samples = sample_polar(inverted, SYNTHETIC_CENTER, SYNTHETIC_OUTER_RADIUS, DB_SCALE)
    # Only the background-turned-pattern outside the disc is matched, so the
    # readings saturate at outer_db rather than tracing the disc.
    assert all(
        s["magnitude_db"] is None or s["magnitude_db"] == DB_SCALE["outer_db"]
        for s in samples
    )


def test_blank_mask_yields_720_nulls(blank_mask):
    samples = sample_polar(blank_mask, SYNTHETIC_CENTER, SYNTHETIC_OUTER_RADIUS, DB_SCALE)
    assert len(samples) == 720
    assert all(s["magnitude_db"] is None for s in samples)
    assert coverage_ratio(samples) == 0.0


def test_angles_use_north_as_zero_and_offset_rotates_clockwise():
    """
    A single-lobe mask pointing East is at 90 degrees from North.
    """
    size = 301
    cx, cy = 150, 150
    mask = np.zeros((size, size), dtype=np.uint8)
    # A thin wedge pointing right (+x, image row cy), away from the center so
    # the neighbourhood tolerance cannot make perpendicular rays hit it.
    mask[cy - 1:cy + 2, cx + 30:cx + 60] = 255

    without = sample_polar(mask, (cx, cy), 100, DB_SCALE, angle_offset_deg=0)
    with_offset = sample_polar(mask, (cx, cy), 100, DB_SCALE, angle_offset_deg=90)

    # At half-degree resolution, index 180 is 90 deg clockwise from North.
    assert without[180]["magnitude_db"] is not None
    assert without[0]["magnitude_db"] != without[180]["magnitude_db"]
    # A +90 deg image offset makes angle 0 read the East wedge.
    assert with_offset[0]["magnitude_db"] is not None


def test_magnitude_saturates_instead_of_extrapolating():
    """A trace overshooting the outer ring must clamp at outer_db."""
    size = 301
    cx, cy = 150, 150
    mask = np.zeros((size, size), dtype=np.uint8)
    ys, xs = np.mgrid[0:size, 0:size]
    mask[(xs - cx) ** 2 + (ys - cy) ** 2 <= 120 ** 2] = 255

    samples = sample_polar(mask, (cx, cy), 100, DB_SCALE)
    magnitudes = [s["magnitude_db"] for s in samples if s["magnitude_db"] is not None]
    assert magnitudes
    assert max(magnitudes) <= DB_SCALE["outer_db"]


def test_missing_center_raises():
    with pytest.raises(ValueError, match="center is required"):
        sample_polar(np.zeros((10, 10), dtype=np.uint8), None, 5, DB_SCALE)


@pytest.mark.parametrize("bad_radius", [0, -3, None])
def test_invalid_outer_radius_raises(bad_radius):
    with pytest.raises(ValueError, match="outer_radius_px"):
        sample_polar(np.zeros((10, 10), dtype=np.uint8), (5, 5), bad_radius, DB_SCALE)


def make_samples(magnitudes):
    return [
        {"angle_deg": float(i), "magnitude_db": m}
        for i, m in enumerate(magnitudes)
    ]


def test_fill_angular_gaps_fills_a_short_gap():
    magnitudes = [0.0] * 360
    for angle in (10, 11, 12):
        magnitudes[angle] = None
    magnitudes[9] = -10.0
    magnitudes[13] = -2.0

    filled = fill_angular_gaps(make_samples(magnitudes), max_gap_deg=5)
    interpolated = [filled[a]["magnitude_db"] for a in (10, 11, 12)]
    assert all(m is not None for m in interpolated)
    # Monotonic between the two neighbours -10 -> -2
    assert interpolated == sorted(interpolated)
    assert -10.0 < interpolated[0] < interpolated[-1] < -2.0


def test_fill_angular_gaps_leaves_a_long_gap():
    magnitudes = [0.0] * 360
    for angle in range(30, 60):  # a 30-degree run
        magnitudes[angle] = None

    filled = fill_angular_gaps(make_samples(magnitudes), max_gap_deg=5)
    assert all(filled[a]["magnitude_db"] is None for a in range(30, 60))


def test_fill_angular_gaps_wraps_around_zero():
    magnitudes = [0.0] * 360
    magnitudes[359] = None
    magnitudes[0] = None
    magnitudes[358] = -4.0
    magnitudes[1] = -6.0

    filled = fill_angular_gaps(make_samples(magnitudes), max_gap_deg=5)
    assert filled[359]["magnitude_db"] is not None
    assert filled[0]["magnitude_db"] is not None


def test_fill_angular_gaps_does_not_mutate_input():
    samples = make_samples([None if i == 5 else 0.0 for i in range(360)])
    fill_angular_gaps(samples)
    assert samples[5]["magnitude_db"] is None


def test_fill_angular_gaps_on_all_null_input_is_a_no_op(blank_mask):
    samples = make_samples([None] * 360)
    filled = fill_angular_gaps(samples)
    assert all(s["magnitude_db"] is None for s in filled)


def test_coverage_ratio():
    assert coverage_ratio([]) == 0.0
    assert coverage_ratio(make_samples([0.0] * 360)) == 1.0
    half = make_samples([0.0 if i % 2 else None for i in range(360)])
    assert coverage_ratio(half) == 0.5


# Taoglas piecewise db_scale (config/manufacturer_config.py): the printed dB
# labels are not evenly spaced per ring - 7.5 dB/ring for the outer two rings,
# 5 dB/ring for the rest - while the 7 graticule rings themselves are evenly
# spaced in pixels from the outer ring (ring 0) to the plot center.
TAOGLAS_DB_SCALE = {
    "anchors": [(0, 5), (2, -10), (5, -25)],
    "ring_divisions": 7,
}
TAOGLAS_OUTER_RADIUS = 105.0  # divisible by 7 for exact anchor radii in the test


def _filled_disc(radius, center=SYNTHETIC_CENTER, size=301):
    cx, cy = center
    ys, xs = np.mgrid[0:size, 0:size]
    mask = np.zeros((size, size), dtype=np.uint8)
    mask[(xs - cx) ** 2 + (ys - cy) ** 2 <= radius ** 2] = 255
    return mask


@pytest.mark.parametrize(
    "ring, expected_db",
    [(0, 5.0), (2, -10.0), (5, -25.0)],
)
def test_taoglas_piecewise_anchors_match_ground_truth(ring, expected_db):
    """
    A disc whose edge sits exactly on a labeled ring must read that ring's
    printed dB value, regardless of the non-uniform dB/ring spacing.
    """
    radius = TAOGLAS_OUTER_RADIUS * (7 - ring) / 7
    mask = _filled_disc(radius)

    samples = sample_polar(mask, SYNTHETIC_CENTER, TAOGLAS_OUTER_RADIUS, TAOGLAS_DB_SCALE)
    magnitudes = [s["magnitude_db"] for s in samples]
    assert all(abs(m - expected_db) <= 1.0 for m in magnitudes)


def test_taoglas_piecewise_anchors_interpolate_between_labeled_rings():
    """
    Halfway (by ring index) between ring 0 (5 dB) and ring 2 (-10 dB) is
    ring 1, which must read the midpoint, -2.5 dB - not the midpoint of the
    old linear center/outer scale.
    """
    radius = TAOGLAS_OUTER_RADIUS * (7 - 1) / 7
    mask = _filled_disc(radius)

    samples = sample_polar(mask, SYNTHETIC_CENTER, TAOGLAS_OUTER_RADIUS, TAOGLAS_DB_SCALE)
    magnitudes = [s["magnitude_db"] for s in samples]
    assert all(abs(m - (-2.5)) <= 1.0 for m in magnitudes)


def test_taoglas_piecewise_anchors_clamp_past_innermost_anchor():
    """
    A trace inside ring 5 (the innermost labeled anchor, -25 dB) must clamp
    at -25 dB rather than extrapolating toward the unlabeled center.
    """
    radius = TAOGLAS_OUTER_RADIUS * (7 - 6) / 7  # ring 6, past the last anchor
    mask = _filled_disc(radius)

    samples = sample_polar(mask, SYNTHETIC_CENTER, TAOGLAS_OUTER_RADIUS, TAOGLAS_DB_SCALE)
    magnitudes = [s["magnitude_db"] for s in samples]
    assert all(abs(m - (-25.0)) <= 0.6 for m in magnitudes)
