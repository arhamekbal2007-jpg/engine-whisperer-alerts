"""Causal feature builder matching ml/train_model.py exactly."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np
import pandas as pd

API_DIR = Path(__file__).parent
DEFAULT_CONFIG_PATH = API_DIR / "models" / "feature_config.json"


def load_feature_config(config_path: Path = DEFAULT_CONFIG_PATH) -> dict[str, Any]:
    """Load saved feature configuration from api/models/feature_config.json."""
    return json.loads(config_path.read_text(encoding="utf-8"))


def build_features(
    history: Sequence[Mapping[str, Any]],
    config: Mapping[str, Any],
) -> tuple[np.ndarray, list[int]]:
    """Build causal raw + rolling mean/std features matching training order."""
    if not history:
        raise ValueError("history must contain at least 1 row.")
    if len(history) > 400:
        raise ValueError("history must contain at most 400 rows.")

    kept_sensors: list[str] = list(config["kept_sensors"])
    window: int = int(config["rolling_window"])
    feature_order: list[str] = list(config["feature_order"])

    validated_rows: list[dict[str, float | int]] = []
    for idx, row in enumerate(history):
        if "cycle" not in row:
            raise ValueError(f"Row {idx} is missing required field 'cycle'.")
        cycle_raw = row["cycle"]
        try:
            cycle_num = int(cycle_raw)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Row {idx} has invalid cycle value: {cycle_raw!r}.") from exc
        if cycle_num < 1:
            raise ValueError(f"Row {idx} must have cycle >= 1, got {cycle_num}.")

        missing = [s for s in kept_sensors if s not in row or row[s] is None]
        if missing:
            raise ValueError(
                f"Row at cycle {cycle_num} is missing required sensors: {', '.join(missing)}."
            )

        clean_row: dict[str, float | int] = {"cycle": cycle_num}
        for sensor in kept_sensors:
            try:
                val = float(row[sensor])
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"Row at cycle {cycle_num} has non-numeric value for {sensor}: {row[sensor]!r}."
                ) from exc
            if not math.isfinite(val):
                raise ValueError(f"Row at cycle {cycle_num} has non-finite value for {sensor}.")
            clean_row[sensor] = val
        validated_rows.append(clean_row)

    df = pd.DataFrame(validated_rows).sort_values("cycle").reset_index(drop=True)
    cycles = [int(c) for c in df["cycle"].tolist()]

    feature_cols: dict[str, pd.Series] = {}
    for sensor in kept_sensors:
        series = df[sensor].astype(float)
        feature_cols[f"{sensor}_raw"] = series
        feature_cols[f"{sensor}_roll_mean_{window}"] = (
            series.rolling(window=window, min_periods=1).mean().astype(float)
        )
        feature_cols[f"{sensor}_roll_std_{window}"] = (
            series.rolling(window=window, min_periods=1).std().fillna(0.0).astype(float)
        )

    feat_df = pd.DataFrame(feature_cols)
    return feat_df[feature_order].to_numpy(dtype=float), cycles
