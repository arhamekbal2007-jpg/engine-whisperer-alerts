# PredictiveMaint Inference API

FastAPI service exposing the trained NASA C-MAPSS FD001 RUL and anomaly detection models from `api/models/`.

## Setup

From the repository root in PowerShell (Python 3.10+):

```powershell
python -m venv api\.venv
.\api\.venv\Scripts\python.exe -m pip install -r api\requirements.txt
```

## Run Server

From the repository root:

```powershell
api\.venv\Scripts\python -m uvicorn api.main:app --reload --port 8000
```

## Run Tests

From the repository root:

```powershell
api\.venv\Scripts\python -m pytest api\tests\test_api.py -v
```

## Endpoints

- `GET /health` - Liveness and model load check (`{"status": "ok", "model_loaded": true}`).
- `GET /meta` - Training/test metrics from `api/models/metrics.json` plus kept sensors, `rul_clip`, `rolling_window`, and thresholds.
- `GET /replay` - Contents of `public/data/replay_engine.json`.
- `GET /replay/raw` - Raw C-MAPSS FD001 sensor history for the replay engine so the frontend Live API mode can send full 14-sensor histories to `/predict`.
- `POST /predict` - Accepts `{"history": [{"cycle": 1, "sensor_2": ..., ...}, ...]}` (1 to 400 rows in raw C-MAPSS units) and returns the latest cycle's `predicted_rul`, `health_pct`, `status`, `anomaly_score`, `is_anomaly`, and `warming_up`.
