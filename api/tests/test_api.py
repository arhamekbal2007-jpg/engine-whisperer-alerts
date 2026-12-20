"""API endpoint and replay parity tests."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
from fastapi.testclient import TestClient

from api.main import RAW_COLUMN_NAMES, app

REPLAY_PATH = Path("public/data/replay_engine.json")
RAW_TRAIN_PATH = Path("ml/data/raw/train_FD001.txt")
FEATURE_CONFIG_PATH = Path("api/models/feature_config.json")

client = TestClient(app)


def test_health_endpoint() -> None:
    """GET /health returns status ok and model_loaded true."""
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_loaded": True}


def test_predict_missing_sensors_returns_422() -> None:
    """POST /predict returns HTTP 422 with clear error message when sensors are missing."""
    response = client.post("/predict", json={"history": [{"cycle": 1, "sensor_2": 642.0}]})
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "missing required sensors" in detail.lower()
    assert "sensor_3" in detail


def test_predict_parity_with_replay_json() -> None:
    """POST /predict matches replay_engine.json within 0.5 on key cycles."""
    replay_data = json.loads(REPLAY_PATH.read_text(encoding="utf-8"))
    feature_config = json.loads(FEATURE_CONFIG_PATH.read_text(encoding="utf-8"))
    kept_sensors = feature_config["kept_sensors"]

    engine_id = int(replay_data["meta"]["engine_id"])
    total_cycles = int(replay_data["meta"]["total_cycles"])
    replay_by_cycle = {int(row["cycle"]): row for row in replay_data["cycles"]}

    raw_df = pd.read_csv(RAW_TRAIN_PATH, sep=r"\s+", header=None, names=RAW_COLUMN_NAMES)
    engine_df = raw_df[raw_df["unit"] == engine_id].sort_values("cycle").reset_index(drop=True)

    full_history = []
    for _, row in engine_df.iterrows():
        entry = {"cycle": int(row["cycle"])}
        for sensor in kept_sensors:
            entry[sensor] = float(row[sensor])
        full_history.append(entry)

    for target_cycle in (1, 50, 100, 150, total_cycles):
        response = client.post("/predict", json={"history": full_history[:target_cycle]})
        assert response.status_code == 200
        pred = response.json()
        expected = replay_by_cycle[target_cycle]

        assert pred["cycle"] == target_cycle
        assert abs(pred["predicted_rul"] - expected["predicted_rul"]) <= 0.5
        assert abs(pred["health_pct"] - expected["health_pct"]) <= 0.5

        if target_cycle < 10:
            assert pred["warming_up"] is True
            assert pred["is_anomaly"] is False
        else:
            assert pred["warming_up"] is False
            assert pred["is_anomaly"] == expected["is_anomaly"]
