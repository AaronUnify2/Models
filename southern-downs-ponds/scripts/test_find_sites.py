"""Unit tests for the site-finder's core steps, on a synthetic valley.

  python -m unittest discover -s scripts -p "test_*.py"

The valley runs north to south (V-shaped across, sloping south), with a 1 m
road embankment across it and a mapped drainage line down the middle.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np
from affine import Affine

sys.path.insert(0, str(Path(__file__).parent))
import find_sites as fs  # noqa: E402

NY, NX, CX, RES = 80, 41, 20, 2.0
ROAD_ROWS = slice(40, 43)
T = Affine(RES, 0, 0, 0, -RES, NY * RES)


def valley(embankment=1.0):
    y, x = np.mgrid[0:NY, 0:NX]
    dem = np.abs(x - CX) * 0.1 + (NY - y) * 0.05 + 400.0
    dem[ROAD_ROWS, :] += embankment
    return dem


def road_mask():
    m = np.zeros((NY, NX), bool)
    m[ROAD_ROWS, :] = True
    return m


def centre_line():
    m = np.zeros((NY, NX), bool)
    m[:, CX] = True
    return m


class FlowTests(unittest.TestCase):
    def test_flow_gathers_at_valley_outlet(self):
        fdir, acc, _ = fs.flow(valley(0), T)
        r, c = np.unravel_index(np.argmax(acc), acc.shape)
        self.assertEqual(c, CX, "largest catchment should be on the valley line")
        self.assertEqual(r, NY - 1, "and at the downstream (south) edge")
        self.assertGreater(acc.max(), 0.5 * NY * NX)

    def test_weighted_accumulation_counts_road_cells_upstream(self):
        road = road_mask()
        fdir, acc, w = fs.flow(valley(0), T, {"road": road})
        # below the road, the valley-line cell has some road surface upstream
        self.assertGreater(w["road"][NY - 1, CX], 0)
        # above the road, nothing upstream is road
        self.assertEqual(w["road"][10, CX], 0)
        # weighted accumulation never exceeds plain accumulation
        self.assertTrue(np.all(w["road"] <= acc + 1e-9))

    def test_burning_lets_flow_pass_the_embankment_on_the_drainage_line(self):
        burn = centre_line() & road_mask()
        dem = fs.condition_dem(valley(1.0), burn, depth=3.0)
        fdir, acc, _ = fs.flow(dem, T)
        # the cell just below the road on the centre line carries the whole upper valley
        upper_cells = ROAD_ROWS.start * NX
        self.assertGreater(acc[ROAD_ROWS.stop, CX], 0.5 * upper_cells)

    def test_condition_dem_only_changes_burn_cells(self):
        dem = valley()
        burn = centre_line()
        out = fs.condition_dem(dem, burn, depth=2.0)
        np.testing.assert_allclose(out[~burn], dem[~burn])
        np.testing.assert_allclose(out[burn], dem[burn] - 2.0)


class DrainPointTests(unittest.TestCase):
    def setUp(self):
        burn = centre_line() & road_mask()
        self.fdir, self.acc, _ = fs.flow(fs.condition_dem(valley(1.0), burn), T)
        self.stream = self.acc * RES * RES >= 200  # 200 m²

    def test_one_drain_point_where_the_valley_line_crosses_the_road(self):
        pts = fs.merge_points(fs.drain_points(self.stream, road_mask(), self.acc), self.acc, 20)
        self.assertEqual(len(pts), 1)
        r, c = pts[0]
        self.assertTrue(ROAD_ROWS.start <= r < ROAD_ROWS.stop)
        self.assertLessEqual(abs(c - CX), 1)

    def test_no_drain_points_without_a_road(self):
        self.assertEqual(fs.drain_points(self.stream, np.zeros_like(self.stream), self.acc), [])

    def test_trace_runs_downslope_for_the_requested_distance(self):
        r0, c0 = ROAD_ROWS.stop - 1, CX
        path = fs.trace(self.fdir, r0, c0, RES, max_m=40)
        self.assertGreaterEqual(path[-1][2], 40 - RES * 1.5)
        rows = [p[0] for p in path]
        self.assertEqual(rows, sorted(rows), "trace should only move south (downslope) here")
        dists = [p[2] for p in path]
        self.assertEqual(dists, sorted(dists))


class HelperTests(unittest.TestCase):
    def test_merge_points_keeps_the_biggest_within_radius(self):
        acc = np.zeros((10, 10)); acc[2, 2] = 5; acc[2, 4] = 9; acc[8, 8] = 1
        kept = fs.merge_points([(2, 2), (2, 4), (8, 8)], acc, radius_cells=3)
        self.assertEqual(sorted(kept), [(2, 4), (8, 8)])

    def test_thin_by_block_keeps_largest_catchment_per_block(self):
        elig = np.zeros((8, 8), bool); elig[1, 1] = elig[2, 2] = elig[6, 6] = True
        acc = np.zeros((8, 8)); acc[1, 1] = 3; acc[2, 2] = 7; acc[6, 6] = 1
        kept = {tuple(x) for x in fs.thin_by_block(elig, acc, block=4)}
        self.assertEqual(kept, {(2, 2), (6, 6)})

    def test_distance_to_is_in_metres(self):
        m = np.zeros((5, 5), bool); m[0, 0] = True
        d = fs.distance_to(m, 2.0)
        self.assertAlmostEqual(float(d[0, 3]), 6.0)
        self.assertTrue(np.isinf(fs.distance_to(np.zeros((3, 3), bool), 2.0)).all())


if __name__ == "__main__":
    unittest.main()
