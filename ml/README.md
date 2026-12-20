# PredictiveMaint ML Pipeline (NASA C-MAPSS FD001)

Offline training, evaluation, and causal replay-export pipeline for turbofan engine Remaining Useful Life (RUL) prediction and anomaly detection.

## Setup

From the repository root in PowerShell (Python 3.10+ required):

```powershell
python -m venv ml\.venv
.\ml\.venv\Scripts\Activate.ps1
pip install -r ml\requirements.txt
```

## Run End-to-End

With `ml/.venv` active and your working directory set to the repository root:

```powershell
python ml/train_model.py
```

This single entry point downloads (if missing) and verifies the NASA C-MAPSS FD001 files, trains and evaluates the RUL and anomaly models (all seeded with `42`), saves the trained artifacts to `api/models/`, exports `public/data/replay_engine.json`, and runs automatic integrity checks on all outputs.

You can also run data download and verification on its own:

```powershell
python ml/download_data.py
```

## Files

- `ml/download_data.py` - Downloads `CMAPSSData.zip` into `ml/data/raw/` (NASA primary source with public GitHub mirror fallbacks) and verifies row, column, engine, and line counts for `train_FD001.txt`, `test_FD001.txt`, and `RUL_FD001.txt`.
- `ml/train_model.py` - Modular training, cross-validation (`GroupKFold` by engine unit), evaluation, causal replay generation, and output verification script.
- `ml/requirements.txt` - Pinned Python dependencies for training and evaluation.
- `ml/data/raw/` - Ignored directory holding raw FD001 dataset files.
- `api/models/rul_model.joblib` - Selected best RUL regression model (`XGBRegressor` on causal raw + 10-cycle rolling mean/std features).
- `api/models/anomaly_model.joblib` - `IsolationForest` pipeline trained on healthy-phase rows (first 30% of training engine life).
- `api/models/feature_config.json` - Dropped/kept sensors, rolling window, RUL clip (`125`), EMA alpha (`0.3`), anomaly threshold, status thresholds, and exact feature order.
- `api/models/metrics.json` - Cross-validation, held-out validation, official FD001 test, and anomaly detection metrics.
- `api/requirements.txt` - Minimal runtime dependencies for serving saved models.
- `public/data/replay_engine.json` - Cycle-by-cycle causal replay predictions and mapped sensor values for held-out validation engine 9 (201 cycles).
