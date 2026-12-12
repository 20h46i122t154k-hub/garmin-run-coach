"""Garmin Connect API (garminconnect), Official Health API, and CSV/JSON importers."""

from __future__ import annotations

import csv
import io
import json
import threading
import uuid
from typing import Any

import requests

from . import storage
from .models import (
    Activity,
    Split,
    normalize_cadence,
    normalize_gct,
    normalize_gct_balance,
    normalize_iso_datetime,
    normalize_stride_length,
    normalize_vertical_oscillation,
    normalize_vertical_ratio,
    parse_duration_to_sec,
    parse_pace_to_sec,
    speed_mps_to_pace_sec,
    to_float,
    to_int,
)

try:
    import garminconnect
    from garminconnect import (
        Garmin,
        GarminConnectAuthenticationError,
        GarminConnectConnectionError,
        GarminConnectTooManyRequestsError,
    )

    GARMINCONNECT_AVAILABLE = True
except ImportError:
    garminconnect = None  # type: ignore[assignment]
    Garmin = None  # type: ignore[assignment,misc]
    GarminConnectAuthenticationError = Exception  # type: ignore[assignment,misc]
    GarminConnectConnectionError = Exception  # type: ignore[assignment,misc]
    GarminConnectTooManyRequestsError = Exception  # type: ignore[assignment,misc]
    GARMINCONNECT_AVAILABLE = False


RUNNING_TYPES = {
    "running",
    "trail_running",
    "treadmill_running",
    "track_running",
    "street_running",
    "ultra_run",
    "virtual_run",
}

_CLIENT_LOCK = threading.RLock()
_ACTIVE_CLIENT: Any = None
_DISPLAY_NAME: str | None = None
_PENDING_MFA: dict[str, tuple[Any, dict[str, Any], bool]] = {}


def _tokenstore_path() -> str:
    storage.ensure_data_dir()
    return str(storage.GARMIN_TOKENS_DIR)


def _save_tokens(client: Any) -> None:
    storage.GARMIN_TOKENS_DIR.mkdir(parents=True, exist_ok=True)
    inner = getattr(client, "client", None)
    if inner is not None and hasattr(inner, "dump"):
        inner.dump(_tokenstore_path())


def _try_resume_saved_tokens() -> Any | None:
    global _ACTIVE_CLIENT, _DISPLAY_NAME
    if not GARMINCONNECT_AVAILABLE:
        return None
    if _ACTIVE_CLIENT is not None:
        return _ACTIVE_CLIENT
    if not storage.has_garmin_tokens():
        return None
    try:
        client = Garmin()
        client.login(tokenstore=_tokenstore_path())
        _ACTIVE_CLIENT = client
        _DISPLAY_NAME = getattr(client, "display_name", None) or getattr(client, "full_name", None)
        return client
    except Exception:
        return None


def get_status() -> dict[str, Any]:
    with _CLIENT_LOCK:
        if _ACTIVE_CLIENT is None and storage.has_garmin_tokens():
            _try_resume_saved_tokens()
        return {
            "library_installed": GARMINCONNECT_AVAILABLE,
            "library_version": getattr(garminconnect, "__version__", None) if GARMINCONNECT_AVAILABLE else None,
            "authenticated": _ACTIVE_CLIENT is not None,
            "display_name": _DISPLAY_NAME,
            "has_saved_tokens": storage.has_garmin_tokens(),
            "install_hint": "pip install garminconnect" if not GARMINCONNECT_AVAILABLE else "",
        }


def login(email: str, password: str, remember: bool = True, is_cn: bool = False) -> dict[str, Any]:
    global _ACTIVE_CLIENT, _DISPLAY_NAME
    if not GARMINCONNECT_AVAILABLE:
        return {
            "status": "error",
            "message": "garminconnect ライブラリが未インストールです。`pip install garminconnect` を実行してください。",
        }
    email = (email or "").strip()
    password = password or ""
    if not email or not password:
        return {"status": "error", "message": "メールアドレスとパスワードを入力してください。"}

    with _CLIENT_LOCK:
        try:
            client = Garmin(email=email, password=password, is_cn=is_cn, return_on_mfa=True)
            mfa_status, client_state = client.login(tokenstore=_tokenstore_path() if remember and storage.has_garmin_tokens() else None)
            if mfa_status == "needs_mfa":
                session_id = uuid.uuid4().hex[:16]
                _PENDING_MFA[session_id] = (client, client_state, remember)
                return {
                    "status": "mfa_required",
                    "mfa_session_id": session_id,
                    "message": "2段階認証（MFA）コードが必要です。メールまたは認証アプリのコードを入力してください。",
                }

            if remember:
                _save_tokens(client)
            _ACTIVE_CLIENT = client
            _DISPLAY_NAME = getattr(client, "display_name", None) or getattr(client, "full_name", None) or email
            return {
                "status": "authenticated",
                "display_name": _DISPLAY_NAME,
                "message": "Garmin Connect にログインしました。",
            }
        except GarminConnectTooManyRequestsError as exc:
            return {"status": "error", "message": f"ログイン試行回数が多すぎます。しばらく待ってから再試行してください: {exc}"}
        except GarminConnectAuthenticationError as exc:
            return {"status": "error", "message": f"Garmin認証に失敗しました（メールアドレス・パスワードを確認してください）: {exc}"}
        except GarminConnectConnectionError as exc:
            return {"status": "error", "message": f"Garminサーバーへの接続に失敗しました: {exc}"}
        except Exception as exc:
            return {"status": "error", "message": f"ログイン中にエラーが発生しました: {exc}"}


def submit_mfa(mfa_session_id: str, code: str) -> dict[str, Any]:
    global _ACTIVE_CLIENT, _DISPLAY_NAME
    if not GARMINCONNECT_AVAILABLE:
        return {"status": "error", "message": "garminconnect ライブラリが未インストールです。"}
    code = (code or "").strip()
    if not mfa_session_id or not code:
        return {"status": "error", "message": "MFAコードを入力してください。"}

    with _CLIENT_LOCK:
        pending = _PENDING_MFA.pop(mfa_session_id, None)
        if pending is None:
            return {"status": "error", "message": "MFAセッションが見つからないか期限切れです。もう一度ログインしてください。"}
        client, client_state, remember = pending
        try:
            client.resume_login(client_state, code)
            if remember:
                _save_tokens(client)
            _ACTIVE_CLIENT = client
            _DISPLAY_NAME = getattr(client, "display_name", None) or getattr(client, "full_name", None) or "Garmin User"
            return {
                "status": "authenticated",
                "display_name": _DISPLAY_NAME,
                "message": "MFA認証が完了し、Garmin Connect にログインしました。",
            }
        except Exception as exc:
            return {"status": "error", "message": f"MFA認証に失敗しました: {exc}"}


def logout() -> dict[str, Any]:
    global _ACTIVE_CLIENT, _DISPLAY_NAME
    with _CLIENT_LOCK:
        _ACTIVE_CLIENT = None
        _DISPLAY_NAME = None
        _PENDING_MFA.clear()
        storage.clear_garmin_tokens()
    return {"status": "logged_out", "message": "Garminセッションと保存トークンを削除しました。"}


def _extract_garmin_splits(raw_splits: Any) -> list[Split]:
    if not raw_splits:
        return []
    lap_dtos: list[dict[str, Any]] = []
    if isinstance(raw_splits, dict):
        lap_dtos = raw_splits.get("lapDTOs") or raw_splits.get("splits") or []
    elif isinstance(raw_splits, list):
        lap_dtos = raw_splits

    splits: list[Split] = []
    for i, lap in enumerate(lap_dtos, start=1):
        if not isinstance(lap, dict):
            continue
        dist_m = to_float(lap.get("distance"))
        dist_km = round(dist_m / 1000.0, 3) if dist_m and dist_m > 20 else (to_float(lap.get("distance_km"), 1.0) or 1.0)
        dur = to_float(lap.get("duration") or lap.get("movingDuration") or lap.get("elapsedDuration"), 0.0) or 0.0
        avg_speed = to_float(lap.get("averageSpeed"))
        pace = speed_mps_to_pace_sec(avg_speed)
        if pace is None and dist_km > 0.05 and dur > 0:
            pace = round(dur / dist_km, 1)

        splits.append(
            Split(
                lap_index=to_int(lap.get("lapIndex"), i) or i,
                distance_km=dist_km,
                duration_sec=round(dur, 1),
                pace_sec_per_km=pace,
                avg_hr=to_int(lap.get("averageHR")),
                max_hr=to_int(lap.get("maxHR")),
                cadence_spm=normalize_cadence(lap.get("averageRunCadence")),
                stride_length_m=normalize_stride_length(lap.get("strideLength")),
                vertical_oscillation_cm=normalize_vertical_oscillation(lap.get("verticalOscillation")),
                vertical_ratio_pct=normalize_vertical_ratio(lap.get("verticalRatio")),
                gct_ms=normalize_gct(lap.get("groundContactTime")),
                gct_balance_left_pct=normalize_gct_balance(lap.get("groundContactBalanceLeft")),
                elevation_gain_m=to_float(lap.get("elevationGain")),
            )
        )
    return splits


def _extract_hr_zones(raw_zones: Any) -> list[float]:
    zones = [0.0, 0.0, 0.0, 0.0, 0.0]
    if not isinstance(raw_zones, list):
        return zones
    for item in raw_zones:
        if not isinstance(item, dict):
            continue
        znum = to_int(item.get("zoneNumber"))
        secs = to_float(item.get("secsInZone"), 0.0) or 0.0
        if znum and 1 <= znum <= 5:
            zones[znum - 1] = round(secs, 1)
    return zones


def _map_garmin_summary(summary: dict[str, Any], splits: list[Split], hr_zones: list[float], source: str = "garmin_api") -> Activity:
    act_id = str(summary.get("activityId") or summary.get("summaryId") or uuid.uuid4().hex[:12])
    type_obj = summary.get("activityType")
    if isinstance(type_obj, dict):
        act_type = str(type_obj.get("typeKey") or "running")
    else:
        act_type = str(summary.get("activityType") or "running")

    dist_m = to_float(summary.get("distance") or summary.get("distanceInMeters"))
    dist_km = round(dist_m / 1000.0, 3) if dist_m and dist_m > 30 else (to_float(summary.get("distance_km"), 0.0) or 0.0)
    dur = to_float(summary.get("duration") or summary.get("durationInSeconds") or summary.get("movingDuration"), 0.0) or 0.0
    avg_speed = to_float(summary.get("averageSpeed") or summary.get("averageSpeedInMetersPerSecond"))
    max_speed = to_float(summary.get("maxSpeed") or summary.get("maxSpeedInMetersPerSecond"))
    pace = speed_mps_to_pace_sec(avg_speed)
    if pace is None and dist_km > 0.05 and dur > 0:
        pace = round(dur / dist_km, 1)

    start_raw = (
        summary.get("startTimeLocal")
        or summary.get("startTimeGMT")
        or summary.get("startTimeInSeconds")
        or summary.get("start_time")
    )

    return Activity.from_dict(
        {
            "id": f"garmin-{act_id}",
            "source": source,
            "name": summary.get("activityName") or summary.get("name") or "Garmin ランニング",
            "start_time": normalize_iso_datetime(start_raw),
            "activity_type": act_type,
            "distance_km": dist_km,
            "duration_sec": dur,
            "avg_pace_sec_per_km": pace,
            "best_pace_sec_per_km": speed_mps_to_pace_sec(max_speed),
            "avg_hr": summary.get("averageHR") or summary.get("averageHeartRateInBeatsPerMinute"),
            "max_hr": summary.get("maxHR") or summary.get("maxHeartRateInBeatsPerMinute"),
            "cadence_spm": summary.get("averageRunningCadenceInStepsPerMinute")
            or summary.get("averageRunCadence")
            or summary.get("averageRunCadenceInStepsPerMinute"),
            "max_cadence_spm": summary.get("maxRunningCadenceInStepsPerMinute") or summary.get("maxRunCadence"),
            "stride_length_m": summary.get("avgStrideLength") or summary.get("strideLength"),
            "vertical_oscillation_cm": summary.get("avgVerticalOscillation") or summary.get("verticalOscillation"),
            "vertical_ratio_pct": summary.get("avgVerticalRatio") or summary.get("verticalRatio"),
            "gct_ms": summary.get("avgGroundContactTime") or summary.get("groundContactTime"),
            "gct_balance_left_pct": summary.get("avgGroundContactBalanceLeft") or summary.get("groundContactBalanceLeft"),
            "aerobic_te": summary.get("aerobicTrainingEffect"),
            "anaerobic_te": summary.get("anaerobicTrainingEffect"),
            "training_load": summary.get("activityTrainingLoad"),
            "vo2max": summary.get("vO2MaxValue"),
            "avg_power_w": summary.get("avgPower"),
            "elevation_gain_m": summary.get("elevationGain") or summary.get("totalElevationGainInMeters"),
            "calories": summary.get("calories") or summary.get("activeKilocalories"),
            "hr_zones_sec": hr_zones,
            "splits": [s.to_dict() for s in splits],
            "notes": summary.get("description") or "",
        }
    )


def sync_activities(limit: int = 20, running_only: bool = True) -> dict[str, Any]:
    with _CLIENT_LOCK:
        client = _ACTIVE_CLIENT or _try_resume_saved_tokens()
        if client is None:
            return {"status": "error", "message": "Garmin Connect に未ログインです。先にログインしてください。"}

        try:
            raw_list = client.get_activities(0, max(1, min(100, int(limit))))
        except Exception as exc:
            return {"status": "error", "message": f"Garminアクティビティ一覧の取得に失敗しました: {exc}"}

        if not isinstance(raw_list, list):
            return {"status": "error", "message": "Garmin APIから予期しない形式が返されました。"}

        parsed: list[Activity] = []
        skipped = 0
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            type_key = ""
            if isinstance(item.get("activityType"), dict):
                type_key = str(item["activityType"].get("typeKey") or "").lower()
            else:
                type_key = str(item.get("activityType") or "").lower()

            if running_only and type_key and type_key not in RUNNING_TYPES and "run" not in type_key:
                skipped += 1
                continue

            act_id = item.get("activityId")
            splits: list[Split] = []
            hr_zones = [0.0, 0.0, 0.0, 0.0, 0.0]
            if act_id:
                try:
                    raw_splits = client.get_activity_splits(act_id)
                    splits = _extract_garmin_splits(raw_splits)
                except Exception:
                    pass
                try:
                    raw_zones = client.get_activity_hr_in_timezones(act_id)
                    hr_zones = _extract_hr_zones(raw_zones)
                except Exception:
                    pass

            parsed.append(_map_garmin_summary(item, splits, hr_zones, source="garmin_api"))

        added, updated = storage.upsert_user_activities(parsed, switch_to_user_mode=True)
        return {
            "status": "ok",
            "fetched": len(parsed),
            "skipped_non_running": skipped,
            "added": added,
            "updated": updated,
            "message": f"{len(parsed)}件のランニングデータを同期しました（新規 {added}件 / 更新 {updated}件）。",
        }


def parse_garmin_json(payload: Any, source: str = "garmin_health_api") -> list[Activity]:
    """Parse Garmin Health API Activity Summary/Details JSON or Garmin Connect JSON exports."""
    if isinstance(payload, str):
        payload = json.loads(payload)

    records: list[dict[str, Any]] = []
    if isinstance(payload, list):
        records = [r for r in payload if isinstance(r, dict)]
    elif isinstance(payload, dict):
        for key in ("activities", "activityDetails", "activitySummary", "items"):
            if isinstance(payload.get(key), list):
                records = [r for r in payload[key] if isinstance(r, dict)]
                break
        if not records:
            if "summary" in payload and isinstance(payload["summary"], dict):
                merged = dict(payload["summary"])
                if "samples" in payload:
                    merged["samples"] = payload["samples"]
                records = [merged]
            else:
                records = [payload]

    activities: list[Activity] = []
    for rec in records:
        if "summary" in rec and isinstance(rec["summary"], dict):
            base = dict(rec["summary"])
            samples = rec.get("samples") or []
        else:
            base = rec
            samples = rec.get("samples") or []

        # Official Garmin Health API / Internal normalized format check
        if "distance_km" in base and "duration_sec" in base:
            activities.append(Activity.from_dict({**base, "source": source}))
            continue

        splits = _extract_garmin_splits(rec.get("splits") or rec.get("laps"))
        if not splits and isinstance(samples, list) and len(samples) >= 4:
            splits = _aggregate_samples_to_km_splits(samples)
        hr_zones = _extract_hr_zones(rec.get("hr_zones") or rec.get("timeInHeartRateZones"))
        activities.append(_map_garmin_summary(base, splits, hr_zones, source=source))

    return activities


def _aggregate_samples_to_km_splits(samples: list[dict[str, Any]]) -> list[Split]:
    """Convert Official Health API detail samples into ~1km splits."""
    buckets: dict[int, list[dict[str, Any]]] = {}
    for s in samples:
        if not isinstance(s, dict):
            continue
        dist_m = to_float(s.get("totalDistanceInMeters"), 0.0) or 0.0
        km_idx = int(dist_m // 1000.0) + 1
        buckets.setdefault(km_idx, []).append(s)

    splits: list[Split] = []
    for km_idx in sorted(buckets.keys()):
        pts = buckets[km_idx]
        if len(pts) < 2:
            continue
        speeds = [to_float(p.get("speedMetersPerSecond")) for p in pts]
        speeds = [v for v in speeds if v and v > 0.2]
        avg_speed = sum(speeds) / len(speeds) if speeds else None
        hrs = [to_float(p.get("heartRate")) for p in pts]
        hrs = [h for h in hrs if h]
        cads = [normalize_cadence(p.get("stepsPerMinute")) for p in pts]
        cads = [c for c in cads if c]
        pace = speed_mps_to_pace_sec(avg_speed)
        splits.append(
            Split(
                lap_index=km_idx,
                distance_km=1.0,
                duration_sec=round(pace, 1) if pace else 300.0,
                pace_sec_per_km=pace,
                avg_hr=int(round(sum(hrs) / len(hrs))) if hrs else None,
                cadence_spm=round(sum(cads) / len(cads), 1) if cads else None,
            )
        )
    return splits


def fetch_health_api(endpoint_url: str, bearer_token: str) -> dict[str, Any]:
    """Pull running activities from an Official Garmin Health API / Wellness proxy endpoint."""
    url = (endpoint_url or "").strip()
    token = (bearer_token or "").strip()
    if not url:
        return {"status": "error", "message": "エンドポイントURLを入力してください。"}
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}" if not token.lower().startswith("bearer ") else token
    try:
        resp = requests.get(url, headers=headers, timeout=20)
        resp.raise_for_status()
        data = resp.json()
    except Exception as exc:
        return {"status": "error", "message": f"Garmin Health APIからの取得に失敗しました: {exc}"}

    parsed = parse_garmin_json(data, source="garmin_health_api")
    if not parsed:
        return {"status": "error", "message": "取得したJSONからランニングデータが見つかりませんでした。"}
    added, updated = storage.upsert_user_activities(parsed, switch_to_user_mode=True)
    return {
        "status": "ok",
        "fetched": len(parsed),
        "added": added,
        "updated": updated,
        "message": f"Health APIから {len(parsed)}件を取得しました（新規 {added}件 / 更新 {updated}件）。",
    }


def parse_garmin_csv(csv_text: str) -> list[Activity]:
    """Parse Japanese or English Garmin Connect exported CSV into Activity objects."""
    cleaned = csv_text.lstrip("\ufeff").strip()
    if not cleaned:
        return []

    reader = csv.DictReader(io.StringIO(cleaned))
    if not reader.fieldnames:
        return []

    def pick(row: dict[str, str], keys: tuple[str, ...]) -> str | None:
        lower_map = {k.strip().lower(): v for k, v in row.items() if k is not None}
        for key in keys:
            if key in row and row[key] not in (None, "", "--"):
                return row[key]
            lk = key.lower()
            if lk in lower_map and lower_map[lk] not in (None, "", "--"):
                return lower_map[lk]
        return None

    activities: list[Activity] = []
    for idx, row in enumerate(reader, start=1):
        act_type = (pick(row, ("アクティビティタイプ", "Activity Type", "Type")) or "running").strip()
        if any(bad in act_type.lower() for bad in ("cycling", "swim", "walk", "バイク", "スイム", "ウォーキング")):
            continue

        title = pick(row, ("タイトル", "Title", "アクティビティ名", "Activity Name")) or f"{act_type} #{idx}"
        date_str = pick(row, ("日付", "Date", "Start Time", "開始時間"))
        dist_raw = to_float(pick(row, ("距離", "Distance")))
        dur_raw = parse_duration_to_sec(pick(row, ("タイム", "Time", "経過時間", "Elapsed Time", "移動時間", "Moving Time")))
        pace_raw = parse_pace_to_sec(pick(row, ("平均ペース", "Avg Pace", "ペース")))
        best_pace_raw = parse_pace_to_sec(pick(row, ("最高ペース", "Best Pace")))

        if dist_raw is None and (dur_raw is None or dur_raw <= 0):
            continue

        dist_km = dist_raw if dist_raw is not None else 0.0
        # If distance looks like meters (> 200), convert to km
        if dist_km > 200.0:
            dist_km = round(dist_km / 1000.0, 3)

        act_id = f"csv-{abs(hash((title, date_str, dist_km, dur_raw))) % 10**10}"
        activities.append(
            Activity.from_dict(
                {
                    "id": act_id,
                    "source": "csv",
                    "name": title,
                    "start_time": normalize_iso_datetime(date_str),
                    "activity_type": "running",
                    "distance_km": dist_km,
                    "duration_sec": dur_raw or 0.0,
                    "avg_pace_sec_per_km": pace_raw,
                    "best_pace_sec_per_km": best_pace_raw,
                    "avg_hr": pick(row, ("平均心拍数", "Avg HR")),
                    "max_hr": pick(row, ("最大心拍数", "Max HR")),
                    "cadence_spm": pick(row, ("平均ピッチ", "平均ランニングピッチ", "Avg Run Cadence", "Avg Cadence")),
                    "max_cadence_spm": pick(row, ("最高ピッチ", "最高ランニングピッチ", "Max Run Cadence")),
                    "stride_length_m": pick(row, ("平均歩幅", "Avg Stride Length")),
                    "vertical_ratio_pct": pick(row, ("平均上下動比", "Avg Vertical Ratio")),
                    "vertical_oscillation_cm": pick(row, ("平均上下動", "Avg Vertical Oscillation")),
                    "gct_ms": pick(row, ("平均接地時間", "Avg Ground Contact Time", "GCT")),
                    "gct_balance_left_pct": pick(row, ("平均GCTバランス", "Avg GCT Balance")),
                    "aerobic_te": pick(row, ("有酸素TE", "Aerobic TE")),
                    "elevation_gain_m": pick(row, ("総上昇量", "Total Ascent", "Elev Gain")),
                    "calories": pick(row, ("カロリー", "Calories")),
                    "avg_power_w": pick(row, ("平均パワー", "Avg Power")),
                }
            )
        )
    return activities
