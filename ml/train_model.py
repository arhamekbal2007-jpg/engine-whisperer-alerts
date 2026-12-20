"""Train RUL and anomaly detection models on NASA C-MAPSS FD001 and export replay data."""

from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBRegressor

try:
    import download_data
except ImportError:
    from ml import download_data

SEED = 42
RUL_CLIP = 125
ROLLING_WINDOW = 10
EMA_ALPHA = 0.3
STD_THRESHOLD = 0.01
N_VAL_ENGINES = 15
HEALTHY_PHASE_FRACTION = 0.30
ANOMALY_QUANTILE = 0.05

RAW_DIR = Path("ml/data/raw")
MODELS_DIR = Path("api/models")
REPLAY_PATH = Path("public/data/replay_engine.json")


def set_global_seeds(seed: int = SEED) -> None:
    """Seed Python and NumPy RNGs for reproducibility."""
    random.seed(seed)
    np.random.seed(seed)


def add_piecewise_rul(df: pd.DataFrame, rul_clip: int = RUL_CLIP) -> pd.DataFrame:
    """Compute piecewise-linear RUL per row clipped at rul_clip."""
    out = df.copy()
    max_cycle = out.groupby("unit")["cycle"].transform("max")
    out["max_cycle"] = max_cycle
    out["rul"] = (max_cycle - out["cycle"]).clip(upper=rul_clip).astype(float)
    return out


def split_train_val_engines(
    df: pd.DataFrame,
    n_val: int = N_VAL_ENGINES,
    seed: int = SEED,
) -> tuple[list[int], list[int]]:
    """Split engine unit IDs into training and validation sets without row leakage."""
    all_units = sorted(int(u) for u in df["unit"].unique())
    rng = np.random.default_rng(seed)
    val_units = sorted(int(u) for u in rng.choice(all_units, size=n_val, replace=False))
    val_set = set(val_units)
    train_units = [u for u in all_units if u not in val_set]
    return train_units, val_units


def select_informative_sensors(
    train_df: pd.DataFrame,
    std_threshold: float = STD_THRESHOLD,
) -> tuple[list[str], list[str]]:
    """Detect and drop zero or near-zero variance columns using training engines only."""
    candidate_cols = [
        col for col in train_df.columns
        if col not in {"unit", "cycle", "max_cycle", "rul"}
    ]
    stds = train_df[candidate_cols].std(ddof=0)
    dropped_cols = [col for col in candidate_cols if float(stds[col]) < std_threshold]
    kept_sensors = [col for col in candidate_cols if float(stds[col]) >= std_threshold]

    print(f"Dropped {len(dropped_cols)} low-variance columns (std < {std_threshold}): {dropped_cols}")
    print(f"Kept {len(kept_sensors)} informative sensors: {kept_sensors}")
    return kept_sensors, dropped_cols


def engineer_causal_features(
    df: pd.DataFrame,
    kept_sensors: list[str],
    window: int = ROLLING_WINDOW,
) -> tuple[pd.DataFrame, list[str]]:
    """Build causal per-engine features using only current and past cycles."""
    ordered = df.sort_values(["unit", "cycle"]).reset_index(drop=True)
    grouped = ordered.groupby("unit", sort=False)

    feature_cols: dict[str, pd.Series] = {}
    feature_names: list[str] = []

    for sensor in kept_sensors:
        raw_name = f"{sensor}_raw"
        mean_name = f"{sensor}_roll_mean_{window}"
        std_name = f"{sensor}_roll_std_{window}"

        feature_cols[raw_name] = ordered[sensor].astype(float)
        feature_cols[mean_name] = grouped[sensor].transform(
            lambda s: s.rolling(window=window, min_periods=1).mean()
        ).astype(float)
        feature_cols[std_name] = grouped[sensor].transform(
            lambda s: s.rolling(window=window, min_periods=1).std().fillna(0.0)
        ).astype(float)

        feature_names.extend([raw_name, mean_name, std_name])

    feat_df = pd.DataFrame(feature_cols, index=ordered.index)
    return feat_df, feature_names


def nasa_asymmetric_score(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Compute official NASA PHM08 asymmetric scoring function (lower is better)."""
    diff = np.asarray(y_pred, dtype=float) - np.asarray(y_true, dtype=float)
    scores = np.where(diff < 0.0, np.exp(-diff / 13.0) - 1.0, np.exp(diff / 10.0) - 1.0)
    return float(np.sum(scores))


def compute_regression_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    include_nasa: bool = False,
) -> dict[str, float]:
    """Compute RMSE, MAE, R2, and optionally NASA asymmetric score."""
    metrics = {
        "rmse": round(float(root_mean_squared_error(y_true, y_pred)), 4),
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "r2": round(float(r2_score(y_true, y_pred)), 4),
    }
    if include_nasa:
        metrics["nasa_score"] = round(nasa_asymmetric_score(y_true, y_pred), 2)
    return metrics


def _tune_ridge_cv(
    X_train: np.ndarray,
    y_train: np.ndarray,
    groups_train: np.ndarray,
) -> tuple[Pipeline, float]:
    """Tune Ridge alpha with GroupKFold cross-validation."""
    gkf = GroupKFold(n_splits=5)
    best_alpha = 1.0
    best_cv_rmse = float("inf")

    for alpha in (0.1, 1.0, 10.0, 50.0, 100.0):
        oof_preds = np.zeros(len(y_train), dtype=float)
        for tr_idx, va_idx in gkf.split(X_train, y_train, groups_train):
            pipe = Pipeline([
                ("scaler", StandardScaler()),
                ("ridge", Ridge(alpha=alpha, random_state=SEED)),
            ])
            pipe.fit(X_train[tr_idx], y_train[tr_idx])
            oof_preds[va_idx] = np.clip(pipe.predict(X_train[va_idx]), 0.0, RUL_CLIP)
        cv_rmse = float(root_mean_squared_error(y_train, oof_preds))
        if cv_rmse < best_cv_rmse:
            best_cv_rmse = cv_rmse
            best_alpha = alpha

    final_model = Pipeline([
        ("scaler", StandardScaler()),
        ("ridge", Ridge(alpha=best_alpha, random_state=SEED)),
    ])
    final_model.fit(X_train, y_train)
    print(f"Ridge best GroupKFold CV RMSE: {best_cv_rmse:.4f} (alpha={best_alpha})")
    return final_model, best_cv_rmse


def _tune_random_forest_cv(
    X_train: np.ndarray,
    y_train: np.ndarray,
    groups_train: np.ndarray,
) -> tuple[RandomForestRegressor, float]:
    """Evaluate RandomForestRegressor with GroupKFold cross-validation."""
    gkf = GroupKFold(n_splits=5)
    best_depth = 10
    best_cv_rmse = float("inf")

    for max_depth in (8, 12):
        oof_preds = np.zeros(len(y_train), dtype=float)
        for tr_idx, va_idx in gkf.split(X_train, y_train, groups_train):
            rf = RandomForestRegressor(
                n_estimators=200,
                max_depth=max_depth,
                min_samples_leaf=5,
                random_state=SEED,
                n_jobs=-1,
            )
            rf.fit(X_train[tr_idx], y_train[tr_idx])
            oof_preds[va_idx] = np.clip(rf.predict(X_train[va_idx]), 0.0, RUL_CLIP)
        cv_rmse = float(root_mean_squared_error(y_train, oof_preds))
        if cv_rmse < best_cv_rmse:
            best_cv_rmse = cv_rmse
            best_depth = max_depth

    final_model = RandomForestRegressor(
        n_estimators=200,
        max_depth=best_depth,
        min_samples_leaf=5,
        random_state=SEED,
        n_jobs=-1,
    )
    final_model.fit(X_train, y_train)
    print(f"RandomForest best GroupKFold CV RMSE: {best_cv_rmse:.4f} (max_depth={best_depth})")
    return final_model, best_cv_rmse


def _tune_xgboost_cv(
    X_train: np.ndarray,
    y_train: np.ndarray,
    groups_train: np.ndarray,
) -> tuple[XGBRegressor, float]:
    """Lightly tune XGBRegressor using GroupKFold cross-validation."""
    gkf = GroupKFold(n_splits=5)
    best_params: dict[str, Any] = {}
    best_cv_rmse = float("inf")

    param_grid = [
        {"max_depth": 3, "learning_rate": 0.03, "n_estimators": 200},
        {"max_depth": 3, "learning_rate": 0.05, "n_estimators": 200},
        {"max_depth": 4, "learning_rate": 0.03, "n_estimators": 250},
        {"max_depth": 4, "learning_rate": 0.05, "n_estimators": 200},
        {"max_depth": 5, "learning_rate": 0.03, "n_estimators": 200},
    ]

    for params in param_grid:
        oof_preds = np.zeros(len(y_train), dtype=float)
        for tr_idx, va_idx in gkf.split(X_train, y_train, groups_train):
            xgb = XGBRegressor(
                **params,
                subsample=0.8,
                colsample_bytree=0.8,
                reg_alpha=1.0,
                reg_lambda=5.0,
                min_child_weight=5,
                objective="reg:squarederror",
                random_state=SEED,
                n_jobs=4,
            )
            xgb.fit(X_train[tr_idx], y_train[tr_idx])
            oof_preds[va_idx] = np.clip(xgb.predict(X_train[va_idx]), 0.0, RUL_CLIP)
        cv_rmse = float(root_mean_squared_error(y_train, oof_preds))
        if cv_rmse < best_cv_rmse:
            best_cv_rmse = cv_rmse
            best_params = params

    final_model = XGBRegressor(
        **best_params,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_alpha=1.0,
        reg_lambda=5.0,
        min_child_weight=5,
        objective="reg:squarederror",
        random_state=SEED,
        n_jobs=4,
    )
    final_model.fit(X_train, y_train)
    print(f"XGBoost best GroupKFold CV RMSE: {best_cv_rmse:.4f} (params={best_params})")
    return final_model, best_cv_rmse


def train_and_evaluate_rul_models(
    X_train: np.ndarray,
    y_train: np.ndarray,
    groups_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
    X_test_last: np.ndarray,
    y_test_clipped: np.ndarray,
    y_test_raw: np.ndarray,
) -> tuple[str, Any, dict[str, Any]]:
    """Train Ridge, RandomForest, and XGBoost models and pick the best by val RMSE."""
    ridge_model, ridge_cv = _tune_ridge_cv(X_train, y_train, groups_train)
    rf_model, rf_cv = _tune_random_forest_cv(X_train, y_train, groups_train)
    xgb_model, xgb_cv = _tune_xgboost_cv(X_train, y_train, groups_train)

    candidates = {
        "ridge": (ridge_model, ridge_cv),
        "random_forest": (rf_model, rf_cv),
        "xgboost": (xgb_model, xgb_cv),
    }

    model_metrics: dict[str, Any] = {}
    best_name = ""
    best_model = None
    best_val_rmse = float("inf")

    for name, (model, cv_rmse) in candidates.items():
        val_pred = np.clip(model.predict(X_val), 0.0, RUL_CLIP)
        test_pred = np.clip(model.predict(X_test_last), 0.0, RUL_CLIP)

        val_m = compute_regression_metrics(y_val, val_pred, include_nasa=False)
        test_m = compute_regression_metrics(y_test_clipped, test_pred, include_nasa=True)
        test_unclipped_m = compute_regression_metrics(y_test_raw, test_pred, include_nasa=True)

        model_metrics[name] = {
            "group_kfold_cv_rmse": round(cv_rmse, 4),
            "validation": val_m,
            "test_clipped_125": test_m,
            "test_unclipped_reference": test_unclipped_m,
        }

        print(
            f"[RUL MODEL: {name}] "
            f"Val RMSE={val_m['rmse']:.4f}, MAE={val_m['mae']:.4f}, R2={val_m['r2']:.4f} | "
            f"Test(clip=125) RMSE={test_m['rmse']:.4f}, MAE={test_m['mae']:.4f}, "
            f"R2={test_m['r2']:.4f}, NASA={test_m['nasa_score']:.2f}"
        )

        if val_m["rmse"] < best_val_rmse:
            best_val_rmse = val_m["rmse"]
            best_name = name
            best_model = model

    print(f"Selected best RUL model by validation RMSE: {best_name} (RMSE={best_val_rmse:.4f})")
    return best_name, best_model, model_metrics


def train_and_evaluate_anomaly_detector(
    train_meta: pd.DataFrame,
    X_train: np.ndarray,
    val_meta: pd.DataFrame,
    X_val: np.ndarray,
) -> tuple[Pipeline, float, dict[str, Any]]:
    """Fit IsolationForest on healthy training rows and evaluate on held-out engines."""
    train_healthy_mask = (
        train_meta["cycle"].to_numpy() <= HEALTHY_PHASE_FRACTION * train_meta["max_cycle"].to_numpy()
    )
    X_train_healthy = X_train[train_healthy_mask]

    anomaly_model = Pipeline([
        ("scaler", StandardScaler()),
        (
            "isoforest",
            IsolationForest(
                n_estimators=200,
                contamination=ANOMALY_QUANTILE,
                random_state=SEED,
                n_jobs=-1,
            ),
        ),
    ])
    anomaly_model.fit(X_train_healthy)

    train_healthy_scores = anomaly_model.decision_function(X_train_healthy)
    threshold = float(np.quantile(train_healthy_scores, ANOMALY_QUANTILE))
    # Nudge down slightly if ties push flagged fraction above 5%
    while float(np.mean(train_healthy_scores < threshold)) > ANOMALY_QUANTILE:
        threshold -= 1e-6

    train_healthy_flag_rate = float(np.mean(train_healthy_scores < threshold))

    val_scores = anomaly_model.decision_function(X_val)
    val_flagged = val_scores < threshold

    val_healthy_mask = (
        val_meta["cycle"].to_numpy() <= HEALTHY_PHASE_FRACTION * val_meta["max_cycle"].to_numpy()
    )
    val_last30_mask = (
        val_meta["cycle"].to_numpy() > (val_meta["max_cycle"].to_numpy() - 30)
    )

    val_false_alarm_rate = float(np.mean(val_flagged[val_healthy_mask]))
    val_last30_detection_rate = float(np.mean(val_flagged[val_last30_mask]))

    anomaly_metrics = {
        "train_healthy_rows": int(np.sum(train_healthy_mask)),
        "train_healthy_flag_rate_pct": round(train_healthy_flag_rate * 100.0, 2),
        "threshold": round(threshold, 6),
        "score_direction": "lower_is_more_anomalous",
        "val_healthy_rows": int(np.sum(val_healthy_mask)),
        "val_false_alarm_rate_pct": round(val_false_alarm_rate * 100.0, 2),
        "val_last30_rows": int(np.sum(val_last30_mask)),
        "val_last30_detection_rate_pct": round(val_last30_detection_rate * 100.0, 2),
    }

    print(
        "[ANOMALY DETECTOR] "
        f"threshold={threshold:.6f} | "
        f"Train healthy flag rate={anomaly_metrics['train_healthy_flag_rate_pct']:.2f}% | "
        f"Val false-alarm rate (first 30% life)={anomaly_metrics['val_false_alarm_rate_pct']:.2f}% | "
        f"Val detection rate (last 30 cycles)={anomaly_metrics['val_last30_detection_rate_pct']:.2f}%"
    )
    return anomaly_model, threshold, anomaly_metrics


def health_status_from_pct(health_pct: float) -> str:
    """Map health percentage to dashboard status label."""
    if health_pct >= 60.0:
        return "Healthy"
    if health_pct >= 30.0:
        return "Warning"
    return "Critical"


def select_replay_engine(val_df: pd.DataFrame) -> int:
    """Choose a held-out validation engine with 190..230 cycles closest to 200."""
    engine_lengths = val_df.groupby("unit")["cycle"].max()
    eligible = [
        (int(unit), int(length))
        for unit, length in engine_lengths.items()
        if 190 <= int(length) <= 230
    ]
    if not eligible:
        raise ValueError("No validation engine found with total life between 190 and 230 cycles.")
    eligible.sort(key=lambda item: (abs(item[1] - 200), item[0]))
    chosen_unit, chosen_len = eligible[0]
    print(f"Selected replay engine: unit={chosen_unit} (total_cycles={chosen_len})")
    return chosen_unit


def save_artifacts(
    models_dir: Path,
    rul_model: Any,
    anomaly_model: Pipeline,
    feature_config: dict[str, Any],
    metrics: dict[str, Any],
) -> None:
    """Save trained models, feature config, and evaluation metrics to api/models/."""
    models_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(rul_model, models_dir / "rul_model.joblib")
    joblib.dump(anomaly_model, models_dir / "anomaly_model.joblib")
    (models_dir / "feature_config.json").write_text(
        json.dumps(feature_config, indent=2),
        encoding="utf-8",
    )
    (models_dir / "metrics.json").write_text(
        json.dumps(metrics, indent=2),
        encoding="utf-8",
    )
    print(f"Saved model artifacts to {models_dir.as_posix()}/")


def generate_causal_replay_json(
    val_df: pd.DataFrame,
    engine_id: int,
    models_dir: Path,
    replay_path: Path,
) -> dict[str, Any]:
    """Load saved models and run causal cycle-by-cycle inference for replay export."""
    rul_model = joblib.load(models_dir / "rul_model.joblib")
    anomaly_model = joblib.load(models_dir / "anomaly_model.joblib")
    config = json.loads((models_dir / "feature_config.json").read_text(encoding="utf-8"))

    kept_sensors: list[str] = config["kept_sensors"]
    window: int = int(config["rolling_window"])
    rul_clip: int = int(config["rul_clip"])
    ema_alpha: float = float(config["ema_alpha"])
    anomaly_threshold: float = float(config["anomaly_threshold"])
    feature_order: list[str] = config["feature_order"]

    engine_rows = (
        val_df[val_df["unit"] == engine_id]
        .sort_values("cycle")
        .reset_index(drop=True)
    )
    total_cycles = int(len(engine_rows))

    history: dict[str, list[float]] = {s: [] for s in kept_sensors}
    smoothed_rul: float | None = None
    cycles_payload: list[dict[str, Any]] = []

    for _, row in engine_rows.iterrows():
        cycle_num = int(row["cycle"])
        feature_map: dict[str, float] = {}

        for sensor in kept_sensors:
            val = float(row[sensor])
            buf = history[sensor]
            buf.append(val)
            if len(buf) > window:
                buf.pop(0)
            arr = np.asarray(buf, dtype=float)
            mean_val = float(np.mean(arr))
            std_val = float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0

            feature_map[f"{sensor}_raw"] = val
            feature_map[f"{sensor}_roll_mean_{window}"] = mean_val
            feature_map[f"{sensor}_roll_std_{window}"] = std_val

        x_row = np.array([[feature_map[name] for name in feature_order]], dtype=float)
        raw_pred_rul = float(np.clip(rul_model.predict(x_row)[0], 0.0, rul_clip))

        if smoothed_rul is None:
            smoothed_rul = raw_pred_rul
        else:
            smoothed_rul = ema_alpha * raw_pred_rul + (1.0 - ema_alpha) * smoothed_rul

        health_pct = round(float(np.clip(smoothed_rul / rul_clip * 100.0, 0.0, 100.0)), 2)
        status = health_status_from_pct(health_pct)

        anomaly_score = float(anomaly_model.decision_function(x_row)[0])
        is_anomaly = bool(anomaly_score < anomaly_threshold)

        core_temp_c = round((float(row["sensor_3"]) - 491.67) * 5.0 / 9.0, 2)
        fan_speed_rpm = round(float(row["sensor_8"]), 2)
        pressure_psi = round(float(row["sensor_7"]), 2)

        cycles_payload.append({
            "cycle": cycle_num,
            "core_temp_c": core_temp_c,
            "fan_speed_rpm": fan_speed_rpm,
            "pressure_psi": pressure_psi,
            "true_rul": round(float(row["rul"]), 2),
            "predicted_rul": round(smoothed_rul, 2),
            "health_pct": health_pct,
            "status": status,
            "anomaly_score": round(anomaly_score, 4),
            "is_anomaly": is_anomaly,
        })

    payload = {
        "meta": {
            "source": "NASA C-MAPSS FD001",
            "engine_id": engine_id,
            "total_cycles": total_cycles,
            "rul_clip": rul_clip,
            "sensor_mapping": {
                "core_temp_c": "sensor_3 (T30 Rankine -> Celsius)",
                "fan_speed_rpm": "sensor_8 (Nf rpm)",
                "pressure_psi": "sensor_7 (P30 psia)",
            },
            "status_thresholds": {
                "healthy_min": 60,
                "warning_min": 30,
            },
        },
        "cycles": cycles_payload,
    }

    replay_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, separators=(",", ":"))
    if len(text.encode("utf-8")) < 140 * 1024:
        pretty = json.dumps(payload, indent=2)
        if len(pretty.encode("utf-8")) <= 150 * 1024:
            text = pretty
    replay_path.write_text(text, encoding="utf-8")

    size_kb = replay_path.stat().st_size / 1024.0
    temps = [c["core_temp_c"] for c in cycles_payload]
    fans = [c["fan_speed_rpm"] for c in cycles_payload]
    pressures = [c["pressure_psi"] for c in cycles_payload]

    print(f"Exported replay JSON to {replay_path.as_posix()} ({size_kb:.2f} KB)")
    print(
        f"Replay sensor ranges -> "
        f"core_temp_c: [{min(temps):.2f}, {max(temps):.2f}] | "
        f"fan_speed_rpm: [{min(fans):.2f}, {max(fans):.2f}] | "
        f"pressure_psi: [{min(pressures):.2f}, {max(pressures):.2f}]"
    )
    return payload


def verify_outputs(
    models_dir: Path,
    replay_path: Path,
    expected_total_cycles: int,
) -> None:
    """Verify saved artifacts and replay JSON integrity."""
    required_files = [
        models_dir / "rul_model.joblib",
        models_dir / "anomaly_model.joblib",
        models_dir / "feature_config.json",
        models_dir / "metrics.json",
        Path("api/requirements.txt"),
        replay_path,
    ]
    for path in required_files:
        if not path.is_file() or path.stat().st_size == 0:
            raise FileNotFoundError(f"Missing or empty output file: {path.as_posix()}")

    size_bytes = replay_path.stat().st_size
    if size_bytes >= 150 * 1024:
        raise ValueError(f"Replay file too large: {size_bytes} bytes (limit < 153600)")

    raw_text = replay_path.read_text(encoding="utf-8")
    if "NaN" in raw_text or "Infinity" in raw_text:
        raise ValueError("Replay JSON contains NaN or Infinity literals")

    data = json.loads(raw_text)
    cycles = data["cycles"]
    if len(cycles) != expected_total_cycles:
        raise ValueError(f"Expected {expected_total_cycles} cycles, got {len(cycles)}")

    for idx, row in enumerate(cycles, start=1):
        if row["cycle"] != idx:
            raise ValueError(f"Non-contiguous cycle at index {idx}: got {row['cycle']}")
        for key, val in row.items():
            if isinstance(val, float) and (np.isnan(val) or np.isinf(val)):
                raise ValueError(f"NaN/Inf in cycle {idx} field {key}")
        expected_status = health_status_from_pct(float(row["health_pct"]))
        if row["status"] != expected_status:
            raise ValueError(
                f"Status mismatch at cycle {idx}: health_pct={row['health_pct']}, "
                f"status={row['status']}, expected={expected_status}"
            )

    print(
        f"[VERIFICATION PASSED] All output files present, replay JSON valid "
        f"({len(cycles)} contiguous cycles, {size_bytes / 1024.0:.2f} KB, 0 NaNs, status consistent)."
    )


def main() -> None:
    """End-to-end training, evaluation, model export, replay export, and verification."""
    set_global_seeds(SEED)
    download_data.ensure_fd001(RAW_DIR)

    raw_train_df, raw_test_df, raw_test_rul = download_data.load_fd001_frames(RAW_DIR)
    labeled_train_df = add_piecewise_rul(raw_train_df, rul_clip=RUL_CLIP)

    train_units, val_units = split_train_val_engines(
        labeled_train_df,
        n_val=N_VAL_ENGINES,
        seed=SEED,
    )
    print(f"Split engines: {len(train_units)} train, {len(val_units)} validation (seed={SEED})")
    print(f"Validation units: {val_units}")

    train_df = (
        labeled_train_df[labeled_train_df["unit"].isin(train_units)]
        .sort_values(["unit", "cycle"])
        .reset_index(drop=True)
    )
    val_df = (
        labeled_train_df[labeled_train_df["unit"].isin(val_units)]
        .sort_values(["unit", "cycle"])
        .reset_index(drop=True)
    )

    kept_sensors, dropped_cols = select_informative_sensors(train_df, std_threshold=STD_THRESHOLD)

    train_feat_df, feature_names = engineer_causal_features(train_df, kept_sensors, window=ROLLING_WINDOW)
    val_feat_df, _ = engineer_causal_features(val_df, kept_sensors, window=ROLLING_WINDOW)

    test_ordered = raw_test_df.sort_values(["unit", "cycle"]).reset_index(drop=True)
    test_feat_df, _ = engineer_causal_features(test_ordered, kept_sensors, window=ROLLING_WINDOW)
    test_last_idx = test_ordered.groupby("unit")["cycle"].idxmax().to_numpy()
    X_test_last = test_feat_df.iloc[test_last_idx][feature_names].to_numpy()

    y_test_raw = raw_test_rul.to_numpy(dtype=float)
    y_test_clipped = np.clip(y_test_raw, 0.0, RUL_CLIP)

    X_train = train_feat_df[feature_names].to_numpy()
    y_train = train_df["rul"].to_numpy(dtype=float)
    groups_train = train_df["unit"].to_numpy()

    X_val = val_feat_df[feature_names].to_numpy()
    y_val = val_df["rul"].to_numpy(dtype=float)

    best_name, best_rul_model, rul_metrics = train_and_evaluate_rul_models(
        X_train=X_train,
        y_train=y_train,
        groups_train=groups_train,
        X_val=X_val,
        y_val=y_val,
        X_test_last=X_test_last,
        y_test_clipped=y_test_clipped,
        y_test_raw=y_test_raw,
    )

    anomaly_model, anomaly_threshold, anomaly_metrics = train_and_evaluate_anomaly_detector(
        train_meta=train_df,
        X_train=X_train,
        val_meta=val_df,
        X_val=X_val,
    )

    replay_engine_id = select_replay_engine(val_df)
    replay_total_cycles = int(val_df[val_df["unit"] == replay_engine_id]["cycle"].max())

    feature_config = {
        "dataset": "NASA C-MAPSS FD001",
        "seed": SEED,
        "train_units": train_units,
        "val_units": val_units,
        "dropped_columns": dropped_cols,
        "kept_sensors": kept_sensors,
        "rolling_window": ROLLING_WINDOW,
        "rul_clip": RUL_CLIP,
        "ema_alpha": EMA_ALPHA,
        "anomaly_threshold": anomaly_threshold,
        "anomaly_score_direction": "lower_is_more_anomalous",
        "status_thresholds": {"healthy_min": 60, "warning_min": 30},
        "feature_order": feature_names,
    }

    metrics_payload = {
        "seed": SEED,
        "selected_rul_model": best_name,
        "rul_models": rul_metrics,
        "anomaly_detection": anomaly_metrics,
        "replay_engine": {
            "engine_id": replay_engine_id,
            "total_cycles": replay_total_cycles,
        },
    }

    save_artifacts(
        models_dir=MODELS_DIR,
        rul_model=best_rul_model,
        anomaly_model=anomaly_model,
        feature_config=feature_config,
        metrics=metrics_payload,
    )

    generate_causal_replay_json(
        val_df=val_df,
        engine_id=replay_engine_id,
        models_dir=MODELS_DIR,
        replay_path=REPLAY_PATH,
    )

    verify_outputs(
        models_dir=MODELS_DIR,
        replay_path=REPLAY_PATH,
        expected_total_cycles=replay_total_cycles,
    )


if __name__ == "__main__":
    main()
