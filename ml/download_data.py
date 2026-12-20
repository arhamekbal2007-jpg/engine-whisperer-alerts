"""Download and verify NASA C-MAPSS FD001 dataset files."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import Iterable

import pandas as pd
import requests

RAW_DIR = Path("ml/data/raw")
REQUIRED_FILES = ("train_FD001.txt", "test_FD001.txt", "RUL_FD001.txt")

COLUMN_NAMES = (
    ["unit", "cycle", "setting_1", "setting_2", "setting_3"]
    + [f"sensor_{i}" for i in range(1, 22)]
)

NASA_ZIP_URLS = [
    "https://data.nasa.gov/docs/legacy/CMAPSSData.zip",
]

GITHUB_MIRROR_BASES = [
    "https://raw.githubusercontent.com/hankroark/Turbofan-Engine-Degradation/master/CMAPSSData",
    "https://raw.githubusercontent.com/LahiruJayasinghe/RUL-Net/master/CMAPSSData",
    "https://raw.githubusercontent.com/jiaxiang-cheng/PyTorch-C-MAPSS/master/data",
    "https://raw.githubusercontent.com/d4rshnn/predictive-maintenance-lstm/master/CMAPSSData",
    "https://raw.githubusercontent.com/abhi68402/NASA-CMAPSS-RUL-Predictions/main/CMAPSSData",
]


def _extract_from_zip(content: bytes, raw_dir: Path) -> bool:
    """Extract FD001 files from a downloaded CMAPSS zip archive."""
    with zipfile.ZipFile(io.BytesIO(content)) as zf:
        members = {Path(name).name: name for name in zf.namelist()}
        if not all(fname in members for fname in REQUIRED_FILES):
            return False
        for fname in REQUIRED_FILES:
            target = raw_dir / fname
            with zf.open(members[fname]) as src, target.open("wb") as dst:
                dst.write(src.read())
    return True


def _download_zip(url: str, raw_dir: Path, timeout: int = 60) -> bool:
    """Attempt to download and extract CMAPSSData.zip from a URL."""
    print(f"Trying zip source: {url}")
    resp = requests.get(url, timeout=timeout)
    resp.raise_for_status()
    return _extract_from_zip(resp.content, raw_dir)


def _download_from_base(base_url: str, raw_dir: Path, timeout: int = 30) -> bool:
    """Attempt to download individual FD001 files from a raw GitHub base URL."""
    print(f"Trying mirror base: {base_url}")
    downloaded: dict[str, bytes] = {}
    for fname in REQUIRED_FILES:
        url = f"{base_url.rstrip('/')}/{fname}"
        resp = requests.get(url, timeout=timeout)
        resp.raise_for_status()
        if not resp.content.strip():
            return False
        downloaded[fname] = resp.content
    for fname, data in downloaded.items():
        (raw_dir / fname).write_bytes(data)
    return True


def _all_files_present(raw_dir: Path) -> bool:
    """Return True if all required FD001 files exist and are non-empty."""
    return all((raw_dir / f).is_file() and (raw_dir / f).stat().st_size > 0 for f in REQUIRED_FILES)


def load_fd001_frames(raw_dir: Path = RAW_DIR) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series]:
    """Load train_FD001, test_FD001, and RUL_FD001 from raw_dir."""
    train_df = pd.read_csv(
        raw_dir / "train_FD001.txt",
        sep=r"\s+",
        header=None,
        names=COLUMN_NAMES,
    )
    test_df = pd.read_csv(
        raw_dir / "test_FD001.txt",
        sep=r"\s+",
        header=None,
        names=COLUMN_NAMES,
    )
    rul_series = pd.read_csv(
        raw_dir / "RUL_FD001.txt",
        sep=r"\s+",
        header=None,
    ).iloc[:, 0]
    return train_df, test_df, rul_series


def verify_fd001(raw_dir: Path = RAW_DIR) -> dict[str, int]:
    """Verify FD001 file shapes, engine counts, and line counts."""
    train_df, test_df, rul_series = load_fd001_frames(raw_dir)
    rul_lines = [
        line for line in (raw_dir / "RUL_FD001.txt").read_text(encoding="utf-8").splitlines() if line.strip()
    ]

    stats = {
        "train_rows": int(len(train_df)),
        "train_cols": int(train_df.shape[1]),
        "train_engines": int(train_df["unit"].nunique()),
        "test_rows": int(len(test_df)),
        "test_cols": int(test_df.shape[1]),
        "test_engines": int(test_df["unit"].nunique()),
        "rul_lines": int(len(rul_lines)),
    }

    checks = [
        (stats["train_engines"] == 100, f"Expected 100 train engines, got {stats['train_engines']}"),
        (stats["train_rows"] == 20631, f"Expected 20631 train rows, got {stats['train_rows']}"),
        (stats["train_cols"] == 26, f"Expected 26 train cols, got {stats['train_cols']}"),
        (stats["test_engines"] == 100, f"Expected 100 test engines, got {stats['test_engines']}"),
        (stats["test_rows"] == 13096, f"Expected 13096 test rows, got {stats['test_rows']}"),
        (stats["test_cols"] == 26, f"Expected 26 test cols, got {stats['test_cols']}"),
        (stats["rul_lines"] == 100, f"Expected 100 RUL lines, got {stats['rul_lines']}"),
        (len(rul_series) == 100, f"Expected 100 RUL values, got {len(rul_series)}"),
    ]
    for ok, msg in checks:
        if not ok:
            raise ValueError(f"FD001 verification failed: {msg}")

    if train_df.isna().any().any() or test_df.isna().any().any() or rul_series.isna().any():
        raise ValueError("FD001 verification failed: NaN values detected in raw files")

    print(
        "[DATA VERIFIED] "
        f"train_FD001: {stats['train_engines']} engines, {stats['train_rows']} rows, {stats['train_cols']} cols | "
        f"test_FD001: {stats['test_engines']} engines, {stats['test_rows']} rows, {stats['test_cols']} cols | "
        f"RUL_FD001: {stats['rul_lines']} lines"
    )
    return stats


def ensure_fd001(raw_dir: Path = RAW_DIR, force_download: bool = False) -> dict[str, int]:
    """Ensure FD001 files exist in raw_dir, downloading if missing, and verify them."""
    raw_dir.mkdir(parents=True, exist_ok=True)

    if not force_download and _all_files_present(raw_dir):
        print(f"Found existing FD001 files in {raw_dir.as_posix()}")
        return verify_fd001(raw_dir)

    errors: list[str] = []
    downloaded = False

    for url in NASA_ZIP_URLS:
        try:
            if _download_zip(url, raw_dir):
                downloaded = True
                break
            errors.append(f"{url}: zip missing expected FD001 files")
        except Exception as exc:
            errors.append(f"{url}: {exc}")

    if not downloaded:
        for base_url in GITHUB_MIRROR_BASES:
            try:
                if _download_from_base(base_url, raw_dir):
                    downloaded = True
                    break
                errors.append(f"{base_url}: mirror returned incomplete files")
            except Exception as exc:
                errors.append(f"{base_url}: {exc}")

    if not downloaded:
        joined = "\n  - ".join(errors)
        raise RuntimeError(
            "Failed to download NASA C-MAPSS FD001 from all configured sources.\n"
            f"Errors:\n  - {joined}\n"
            f"Please place {', '.join(REQUIRED_FILES)} manually into {raw_dir.as_posix()}/"
        )

    return verify_fd001(raw_dir)


if __name__ == "__main__":
    ensure_fd001()
