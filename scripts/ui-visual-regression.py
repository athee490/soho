#!/usr/bin/env python3
"""Render the shared UI gallery in Chromium and compare it with the committed baseline."""

from __future__ import annotations

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
HTML = Path("/tmp/soho-ui-visual-regression.html")
BASELINE = ROOT / "packages/ui/visual/core-primitives.png"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--update", action="store_true", help="replace the committed baseline with the current render")
    args = parser.parse_args()

    if not HTML.exists():
        raise SystemExit("Visual fixture is missing. Run the UI visual-regression Vitest first.")
    chromium = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
    if not chromium:
        raise SystemExit("Chromium is required for pixel visual tests; install a Chromium-compatible browser.")

    with tempfile.NamedTemporaryFile(prefix="soho-ui-candidate-", suffix=".png", delete=False) as temp:
        candidate = Path(temp.name)
    command = [
        chromium,
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--window-size=1200,1400",
        "--virtual-time-budget=800",
        f"--screenshot={candidate}",
        HTML.as_uri(),
    ]
    result = subprocess.run(command, check=False, capture_output=True, text=True)
    if result.returncode != 0 or not candidate.exists():
        raise SystemExit(f"Chromium screenshot failed.\n{result.stderr[-3000:]}")

    if args.update:
        BASELINE.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(candidate, BASELINE)
        print(f"Updated visual baseline: {BASELINE.relative_to(ROOT)}")
        return 0
    if not BASELINE.exists():
        raise SystemExit(f"Visual baseline is missing: {BASELINE.relative_to(ROOT)}")

    current = Image.open(candidate).convert("RGB")
    baseline = Image.open(BASELINE).convert("RGB")
    if current.size != baseline.size:
        raise SystemExit(f"Visual dimensions changed: expected {baseline.size}, received {current.size}")

    difference = ImageChops.difference(current, baseline).convert("L")
    changed = difference.point(lambda value: 255 if value > 18 else 0)
    changed_pixels = changed.histogram()[255]
    ratio = changed_pixels / (current.width * current.height)
    tolerance = 0.005
    print(f"Visual diff: {changed_pixels} changed pixels ({ratio:.3%}); tolerance {tolerance:.1%}.")
    if ratio > tolerance:
        diff_path = ROOT / "packages/ui/visual/core-primitives-diff.png"
        changed.save(diff_path)
        raise SystemExit(f"Visual regression exceeds tolerance. Diff mask: {diff_path}")
    print("Pixel visual regression passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
