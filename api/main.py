"""FastAPI inference and replay service for PredictiveMaint."""

from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from api.features import build_features, load_feature_config

API_DIR = Path(__file__).parent
MODELS_DIR = API_DIR / "models"
REPO_ROOT = API_DIR.parent
REPLAY_PATH = REPO_ROOT / "public" / "data" / "replay_engine.json"
RAW_TRAIN_PATH = REPO_ROOT / "ml" / "data" / "raw" / "train_FD001.txt"

RAW_COLUMN_NAMES = (
    ["unit", "cycle", "setting_1", "setting_2", "setting_3"]
    + [f"sensor_{i}" for i in range(1, 22)]
)


class ModelBundle(BaseModel):
    """Container reference type placeholder for typing clarity."""


class PredictRequest(BaseModel):
    """Request payload containing causal cycle history in raw C-MAPSS units."""

    history: list[dict[str, float | int]] = Field(..., min_length=1, max_length=400)


class PredictResponse(BaseModel):
    """Prediction response for the latest cycle in the submitted history."""

    cycle: int
    predicted_rul: float
    health_pct: float
    status: str
    anomaly_score: float
    is_anomaly: bool
    warming_up: bool


_artifacts: dict[str, Any] = {}


def load_artifacts() -> dict[str, Any]:
    """Load saved models, metadata, and replay JSON once relative to this file."""
    if _artifacts.get("loaded"):
        return _artifacts

    feature_config = load_feature_config(MODELS_DIR / "feature_config.json")
    metrics = json.loads((MODELS_DIR / "metrics.json").read_text(encoding="utf-8"))
    replay_data = json.loads(REPLAY_PATH.read_text(encoding="utf-8"))
    rul_model = joblib.load(MODELS_DIR / "rul_model.joblib")
    anomaly_model = joblib.load(MODELS_DIR / "anomaly_model.joblib")

    _artifacts.clear()
    _artifacts.update({
        "loaded": True,
        "feature_config": feature_config,
        "metrics": metrics,
        "replay_data": replay_data,
        "rul_model": rul_model,
        "anomaly_model": anomaly_model,
    })
    return _artifacts


def health_status_from_pct(health_pct: float, thresholds: dict[str, Any]) -> str:
    """Map health percentage to dashboard status label."""
    healthy_min = float(thresholds.get("healthy_min", 60))
    warning_min = float(thresholds.get("warning_min", 30))
    if health_pct >= healthy_min:
        return "Healthy"
    if health_pct >= warning_min:
        return "Warning"
    return "Critical"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Ensure model artifacts are loaded on server startup."""
    load_artifacts()
    yield


def _allowed_origins() -> list[str]:
    """Build CORS origin allowlist from defaults plus ALLOWED_ORIGINS env var."""
    defaults = ["http://localhost:5173", "http://localhost:8080"]
    raw_env = os.getenv("ALLOWED_ORIGINS", "")
    extra = [origin.strip() for origin in raw_env.split(",") if origin.strip()]
    return list(dict.fromkeys(defaults + extra))


app = FastAPI(
    title="PredictiveMaint Inference API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def get_health() -> dict[str, Any]:
    """Return service health and model load state."""
    bundle = load_artifacts()
    return {"status": "ok", "model_loaded": bool(bundle.get("loaded"))}


@app.get("/meta")
def get_meta() -> dict[str, Any]:
    """Return training metrics and model configuration metadata."""
    bundle = load_artifacts()
    cfg = bundle["feature_config"]
    metrics = bundle["metrics"]
    return {
        **metrics,
        "kept_sensors": cfg["kept_sensors"],
        "rul_clip": cfg["rul_clip"],
        "rolling_window": cfg["rolling_window"],
        "ema_alpha": cfg["ema_alpha"],
        "anomaly_threshold": cfg["anomaly_threshold"],
        "status_thresholds": cfg["status_thresholds"],
    }


@app.get("/replay")
def get_replay() -> dict[str, Any]:
    """Return the precomputed replay JSON payload."""
    bundle = load_artifacts()
    return bundle["replay_data"]


@app.get("/replay/raw")
def get_replay_raw() -> dict[str, Any]:
    """Return raw C-MAPSS sensor history for the replay engine."""
    bundle = load_artifacts()
    cfg = bundle["feature_config"]
    replay_meta = bundle["replay_data"]["meta"]
    engine_id = int(replay_meta["engine_id"])

    if not RAW_TRAIN_PATH.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Raw FD001 dataset not found at {RAW_TRAIN_PATH.as_posix()}",
        )

    df = pd.read_csv(RAW_TRAIN_PATH, sep=r"\s+", header=None, names=RAW_COLUMN_NAMES)
    engine_df = df[df["unit"] == engine_id].sort_values("cycle").reset_index(drop=True)
    kept_sensors = list(cfg["kept_sensors"])
    rows = []
    for _, row in engine_df.iterrows():
        item: dict[str, Any] = {"cycle": int(row["cycle"])}
        for sensor in kept_sensors:
            item[sensor] = float(row[sensor])
        rows.append(item)
    return {"engine_id": engine_id, "history": rows}


@app.post("/predict", response_model=PredictResponse)
def post_predict(payload: PredictRequest) -> PredictResponse:
    """Predict RUL, health percentage, status, and anomaly flag for the latest cycle."""
    bundle = load_artifacts()
    cfg = bundle["feature_config"]
    rul_model = bundle["rul_model"]
    anomaly_model = bundle["anomaly_model"]

    try:
        features_matrix, cycles = build_features(payload.history, cfg)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    rul_clip = float(cfg["rul_clip"])
    ema_alpha = float(cfg["ema_alpha"])
    anomaly_threshold = float(cfg["anomaly_threshold"])
    thresholds = cfg["status_thresholds"]

    raw_preds = np.clip(rul_model.predict(features_matrix), 0.0, rul_clip)
    smoothed = float(raw_preds[0])
    for pred in raw_preds[1:]:
        smoothed = ema_alpha * float(pred) + (1.0 - ema_alpha) * smoothed

    last_cycle = int(cycles[-1])
    health_pct = round(float(np.clip(smoothed / rul_clip * 100.0, 0.0, 100.0)), 2)
    status = health_status_from_pct(health_pct, thresholds)

    raw_anomaly_score = float(anomaly_model.decision_function(features_matrix[-1:])[0])
    raw_is_anomaly = bool(raw_anomaly_score < anomaly_threshold)
    warming_up = bool(last_cycle < 10)
    is_anomaly = False if warming_up else raw_is_anomaly

    return PredictResponse(
        cycle=last_cycle,
        predicted_rul=round(smoothed, 2),
        health_pct=health_pct,
        status=status,
        anomaly_score=round(raw_anomaly_score, 4),
        is_anomaly=is_anomaly,
        warming_up=warming_up,
    )
