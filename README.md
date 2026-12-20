# PredictiveMaint

**Real-time predictive maintenance dashboard for jet engines, powered by an XGBoost model trained on NASA's C-MAPSS turbofan data.**

It watches engine sensors cycle by cycle, estimates the **Remaining Useful Life (RUL)**, detects abnormal behavior, and raises a **Maintenance Alert** before the engine fails.

**Live demo:** `https://engine-whisperer-alerts-six.vercel.app`

<!-- Add screenshots after you take them, then remove this comment:
![Overview](docs/screenshots/01-overview-critical.png)
![Model quality](docs/screenshots/02-model-quality.png)
-->

## Features

- Live dashboard (dark mode) with Engine Health %, RUL in cycles, and a Healthy / Warning / Critical status badge
- Three auto-scaled sensor charts: core temperature, fan speed, pressure
- Predicted vs true RUL chart, so you can see how good the model really is
- Anomaly detection with an on-screen indicator
- Red Maintenance Alert banner when health drops below 30%
- Play, Pause, Reset and speed controls, plus an event log
- Three data sources: **NASA Replay** (default, works with no backend), **Live API** (FastAPI), and **Simulated**

## How it works

1. **Data:** NASA C-MAPSS FD001, 100 engines run until failure, 21 sensors per cycle (simulated by NASA).
2. **Preprocessing:** constant sensors are dropped; RUL is capped at 125 cycles (standard practice for this dataset); each sensor gets a 10-cycle rolling mean and standard deviation, using only past data.
3. **RUL model:** XGBoost regressor, validated on engines it never saw during training (split by engine, not by row, to avoid data leakage).
4. **Anomaly detection:** Isolation Forest trained on the healthy first 30% of each engine's life.
5. **Health score:** `health % = smoothed predicted RUL / 125 × 100`, smoothed with an exponential moving average. Healthy ≥ 60, Warning 30-59, Critical < 30.
6. **Replay:** the dashboard replays held-out Engine 9 (201 cycles), which the model never saw in training.

## Results

Evaluated on the official FD001 test set (last cycle of 100 engines):

| Model | MAE (cycles) | RMSE (cycles) | R² | NASA score (lower is better) |
|---|---|---|---|---|
| **XGBoost** | **13.02** | **18.34** | **0.790** | **1114.6** |
| Random Forest | 13.03 | 19.11 | 0.773 | 1708.3 |
| Ridge (baseline) | 16.53 | 20.95 | 0.727 | 1825.2 |

On average the model's RUL estimate is off by about 13 cycles. Anomaly detector: flags 100% of the last 30 cycles before failure on held-out engines, with an 8.6% false-alarm rate in early life (the dashboard hides flags during the first 10 warm-up cycles).

## Architecture

```
NASA C-MAPSS data -> ml/train_model.py -> api/models/*.joblib
                                              |
public/data/replay_engine.json  <-------------+  (held-out engine, real predictions)
        |                                     |
        v                                     v
   React dashboard  <---- optional ---->  FastAPI (/predict)
```

The dashboard works fully on its own with the bundled replay file. The FastAPI service is optional and adds live predictions.

## Run locally

**Dashboard**

```bash
npm install
npm run dev
```

**API (optional, Windows PowerShell)**

```powershell
python -m venv api\.venv
api\.venv\Scripts\python -m pip install -r api/requirements.txt
api\.venv\Scripts\python -m uvicorn api.main:app --reload --port 8000
api\.venv\Scripts\python -m pytest api/tests
```

Copy `.env.example` to `.env` and set `VITE_API_URL` if your API is not on `http://localhost:8000`.

**Retrain the model**

```powershell
python -m venv ml\.venv
ml\.venv\Scripts\python -m pip install -r ml/requirements.txt
ml\.venv\Scripts\python ml/download_data.py
ml\.venv\Scripts\python ml/train_model.py
```

## API endpoints

| Endpoint | Description |
|---|---|
| `GET /health` | Service status |
| `GET /meta` | Model metrics and configuration |
| `GET /replay` | Replay data for the demo engine |
| `POST /predict` | Send sensor history (raw C-MAPSS units), get RUL, health %, status and anomaly flag |

## Project structure

```
src/          React + TanStack Start dashboard
public/data/  replay_engine.json (real NASA engine with model predictions)
api/          FastAPI service, feature code, tests, saved models
ml/           data download and training pipeline
```

## Limitations

- FD001 has one operating condition and one fault type (high-pressure compressor wear), so the model will not generalize directly to other fleets or faults.
- The data is simulated by NASA, not real airline telemetry, so real-world noise, sensor drift and missing data are not represented.
- Sensor charts show three of the model's inputs; the model itself uses many more sensors.

## Tech stack

React, TypeScript, TanStack Start, Tailwind, Recharts, Python, FastAPI, XGBoost, scikit-learn, pandas

## Credits

Dataset: A. Saxena and K. Goebel (2008), *Turbofan Engine Degradation Simulation Data Set*, NASA Ames Prognostics Data Repository.
