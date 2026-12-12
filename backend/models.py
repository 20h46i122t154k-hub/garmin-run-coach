"""Data models, defaults, and Garmin unit normalization helpers."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any


def to_float(value: Any, default: float | None = None) -> float | None:
    """Safely convert a value to float, handling Garmin '--' or empty strings."""
    if value is None:
        return default
    if isinstance(value, (int, float)):
        if value != value:  # NaN check
            return default
        return float(value)
    text = str(value).strip()
    if not text or text in {"--", "-", "N/A", "null", "None"}:
        return default
    text = text.replace(",", "").replace("%", "")
    try:
        num = float(text)
        return default if num != num else num
    except ValueError:
        return default


def to_int(value: Any, default: int | None = None) -> int | None:
    """Safely convert a value to int."""
    num = to_float(value, None)
    return int(round(num)) if num is not None else default


def normalize_cadence(val: Any) -> float | None:
    """Normalize running cadence to full steps per minute (spm).

    Garmin APIs sometimes report single-foot cadence (e.g. 85-95 rpm) instead
    of total steps per minute (170-190 spm).
    """
    num = to_float(val)
    if num is None or num <= 0:
        return None
    if num < 120.0:
        num *= 2.0
    return round(num, 1)


def normalize_stride_length(val: Any) -> float | None:
    """Normalize stride length to meters (m).

    Garmin APIs often store stride length in centimeters (e.g. 112 cm -> 1.12 m).
    """
    num = to_float(val)
    if num is None or num <= 0:
        return None
    if num > 3.5:
        num /= 100.0
    return round(num, 3)


def normalize_vertical_oscillation(val: Any) -> float | None:
    """Normalize vertical oscillation to centimeters (cm).

    Garmin FIT/Connect APIs often return millimeters or tenths of mm
    (e.g. 85 mm -> 8.5 cm).
    """
    num = to_float(val)
    if num is None or num <= 0:
        return None
    if num > 250.0:
        num /= 100.0
    elif num > 25.0:
        num /= 10.0
    return round(num, 2)


def normalize_vertical_ratio(val: Any) -> float | None:
    """Normalize vertical ratio to percentage (%)."""
    num = to_float(val)
    if num is None or num <= 0:
        return None
    if num > 30.0:
        # Rarely stored as permille or scaled x10
        num /= 10.0
    return round(num, 2)


def normalize_gct(val: Any) -> float | None:
    """Normalize ground contact time to milliseconds (ms)."""
    num = to_float(val)
    if num is None or num <= 0:
        return None
    if num < 10.0:
        # Seconds -> ms
        num *= 1000.0
    return round(num, 1)


def normalize_gct_balance(val: Any) -> float | None:
    """Normalize left-foot ground contact balance to percentage (0-100, ideal ~50%)."""
    if isinstance(val, str):
        cleaned = val.strip().upper().replace("L", "").replace("R", "").replace("%", "").strip()
        num = to_float(cleaned)
    else:
        num = to_float(val)
    if num is None or num <= 0 or num >= 100:
        return None
    return round(num, 1)


def speed_mps_to_pace_sec(speed_mps: Any) -> float | None:
    """Convert speed (m/s) to pace (seconds per km), guarding against zero."""
    speed = to_float(speed_mps)
    if speed is None or speed <= 0.1:
        return None
    pace = 1000.0 / speed
    if pace > 1800.0:  # slower than 30:00/km is invalid/pause noise
        return None
    return round(pace, 1)


def parse_duration_to_sec(value: Any) -> float | None:
    """Parse duration from seconds or HH:MM:SS / MM:SS string."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if value >= 0 else None
    text = str(value).strip()
    if not text or text in {"--", "-"}:
        return None
    if ":" not in text:
        return to_float(text)
    parts = text.split(":")
    try:
        nums = [float(p) for p in parts]
    except ValueError:
        return None
    if len(nums) == 2:
        return round(nums[0] * 60.0 + nums[1], 1)
    if len(nums) == 3:
        return round(nums[0] * 3600.0 + nums[1] * 60.0 + nums[2], 1)
    return None


def parse_pace_to_sec(value: Any) -> float | None:
    """Parse pace from 'MM:SS', 'M:SS/km', or numeric sec/km."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        val = float(value)
        return round(val, 1) if 90.0 <= val <= 1500.0 else None
    text = str(value).strip().replace("/km", "").replace("min/km", "").strip()
    if not text or text in {"--", "-"}:
        return None
    if ":" in text:
        sec = parse_duration_to_sec(text)
        return round(sec, 1) if sec and 90.0 <= sec <= 1500.0 else None
    val = to_float(text)
    return round(val, 1) if val and 90.0 <= val <= 1500.0 else None


def format_pace(sec_per_km: float | None) -> str:
    """Format seconds/km into M:SS."""
    if sec_per_km is None or sec_per_km <= 0:
        return "--:--"
    total = int(round(sec_per_km))
    mins = total // 60
    secs = total % 60
    return f"{mins}:{secs:02d}"


def format_duration(seconds: float | None) -> str:
    """Format duration seconds into H:MM:SS or M:SS."""
    if seconds is None or seconds < 0:
        return "--:--"
    total = int(round(seconds))
    hrs = total // 3600
    mins = (total % 3600) // 60
    secs = total % 60
    if hrs > 0:
        return f"{hrs}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


def normalize_iso_datetime(value: Any) -> str:
    """Normalize various date/timestamp strings to ISO-8601."""
    if not value:
        return datetime.now(timezone.utc).astimezone().isoformat()
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts > 1e12:
            ts /= 1000.0
        return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone().isoformat()
    text = str(value).strip()
    for candidate in (text, text.replace(" ", "T")):
        try:
            dt = datetime.fromisoformat(candidate.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.astimezone()
            return dt.isoformat()
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y/%m/%d %H:%M", "%Y-%m-%d", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(text, fmt).astimezone()
            return dt.isoformat()
        except ValueError:
            continue
    return datetime.now(timezone.utc).astimezone().isoformat()


@dataclass
class Split:
    lap_index: int
    distance_km: float
    duration_sec: float
    pace_sec_per_km: float | None = None
    avg_hr: int | None = None
    max_hr: int | None = None
    cadence_spm: float | None = None
    stride_length_m: float | None = None
    vertical_oscillation_cm: float | None = None
    vertical_ratio_pct: float | None = None
    gct_ms: float | None = None
    gct_balance_left_pct: float | None = None
    elevation_gain_m: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Split":
        dist = to_float(data.get("distance_km"), 1.0) or 1.0
        dur = to_float(data.get("duration_sec"), 300.0) or 300.0
        pace = to_float(data.get("pace_sec_per_km"))
        if pace is None and dist > 0 and dur > 0:
            pace = round(dur / dist, 1)
        return cls(
            lap_index=to_int(data.get("lap_index"), 1) or 1,
            distance_km=round(dist, 3),
            duration_sec=round(dur, 1),
            pace_sec_per_km=pace,
            avg_hr=to_int(data.get("avg_hr")),
            max_hr=to_int(data.get("max_hr")),
            cadence_spm=normalize_cadence(data.get("cadence_spm")),
            stride_length_m=normalize_stride_length(data.get("stride_length_m")),
            vertical_oscillation_cm=normalize_vertical_oscillation(data.get("vertical_oscillation_cm")),
            vertical_ratio_pct=normalize_vertical_ratio(data.get("vertical_ratio_pct")),
            gct_ms=normalize_gct(data.get("gct_ms")),
            gct_balance_left_pct=normalize_gct_balance(data.get("gct_balance_left_pct")),
            elevation_gain_m=to_float(data.get("elevation_gain_m")),
        )


@dataclass
class Activity:
    id: str
    source: str
    name: str
    start_time: str
    activity_type: str = "running"
    distance_km: float = 0.0
    duration_sec: float = 0.0
    avg_pace_sec_per_km: float | None = None
    best_pace_sec_per_km: float | None = None
    avg_hr: int | None = None
    max_hr: int | None = None
    cadence_spm: float | None = None
    max_cadence_spm: float | None = None
    stride_length_m: float | None = None
    vertical_oscillation_cm: float | None = None
    vertical_ratio_pct: float | None = None
    gct_ms: float | None = None
    gct_balance_left_pct: float | None = None
    aerobic_te: float | None = None
    anaerobic_te: float | None = None
    training_load: float | None = None
    vo2max: float | None = None
    avg_power_w: float | None = None
    elevation_gain_m: float | None = None
    calories: int | None = None
    hr_zones_sec: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0, 0.0, 0.0])
    splits: list[Split] = field(default_factory=list)
    notes: str = ""

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["splits"] = [s.to_dict() if isinstance(s, Split) else s for s in self.splits]
        return payload

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Activity":
        dist = to_float(data.get("distance_km"), 0.0) or 0.0
        dur = to_float(data.get("duration_sec"), 0.0) or 0.0
        pace = parse_pace_to_sec(data.get("avg_pace_sec_per_km"))
        if pace is None and dist > 0.05 and dur > 0:
            pace = round(dur / dist, 1)

        cadence = normalize_cadence(data.get("cadence_spm"))
        stride = normalize_stride_length(data.get("stride_length_m"))
        # Derive stride length if missing but pace & cadence are available
        if stride is None and pace and cadence and cadence > 0:
            speed_m_per_min = 1000.0 / (pace / 60.0)
            stride = round(speed_m_per_min / cadence, 3)

        vo = normalize_vertical_oscillation(data.get("vertical_oscillation_cm"))
        vr = normalize_vertical_ratio(data.get("vertical_ratio_pct"))
        if vr is None and vo is not None and stride and stride > 0:
            vr = round((vo / (stride * 100.0)) * 100.0, 2)

        raw_zones = data.get("hr_zones_sec") or [0.0, 0.0, 0.0, 0.0, 0.0]
        zones = [round(to_float(z, 0.0) or 0.0, 1) for z in list(raw_zones)[:5]]
        while len(zones) < 5:
            zones.append(0.0)

        raw_splits = data.get("splits") or []
        splits = [s if isinstance(s, Split) else Split.from_dict(s) for s in raw_splits]

        return cls(
            id=str(data.get("id") or f"run-{int(datetime.now().timestamp() * 1000)}"),
            source=str(data.get("source") or "manual"),
            name=str(data.get("name") or "ランニング"),
            start_time=normalize_iso_datetime(data.get("start_time")),
            activity_type=str(data.get("activity_type") or "running"),
            distance_km=round(dist, 3),
            duration_sec=round(dur, 1),
            avg_pace_sec_per_km=pace,
            best_pace_sec_per_km=parse_pace_to_sec(data.get("best_pace_sec_per_km")),
            avg_hr=to_int(data.get("avg_hr")),
            max_hr=to_int(data.get("max_hr")),
            cadence_spm=cadence,
            max_cadence_spm=normalize_cadence(data.get("max_cadence_spm")),
            stride_length_m=stride,
            vertical_oscillation_cm=vo,
            vertical_ratio_pct=vr,
            gct_ms=normalize_gct(data.get("gct_ms")),
            gct_balance_left_pct=normalize_gct_balance(data.get("gct_balance_left_pct")),
            aerobic_te=to_float(data.get("aerobic_te")),
            anaerobic_te=to_float(data.get("anaerobic_te")),
            training_load=to_float(data.get("training_load")),
            vo2max=to_float(data.get("vo2max")),
            avg_power_w=to_float(data.get("avg_power_w")),
            elevation_gain_m=to_float(data.get("elevation_gain_m")),
            calories=to_int(data.get("calories")),
            hr_zones_sec=zones,
            splits=splits,
            notes=str(data.get("notes") or ""),
        )


@dataclass
class RunnerProfile:
    name: str = "ランナー"
    age: int = 33
    max_hr: int = 188
    resting_hr: int = 50
    lthr: int = 170
    goal_race: str = "full_marathon"
    goal_time: str = "3:30:00"
    weekly_days: int = 4
    preferred_long_run_day: str = "日"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RunnerProfile":
        defaults = cls()
        max_hr = max(120, min(230, to_int(data.get("max_hr"), defaults.max_hr) or defaults.max_hr))
        resting_hr = max(30, min(110, to_int(data.get("resting_hr"), defaults.resting_hr) or defaults.resting_hr))
        if resting_hr >= max_hr - 30:
            resting_hr = max(35, max_hr - 60)
        lthr = to_int(data.get("lthr"), defaults.lthr) or defaults.lthr
        lthr = max(resting_hr + 20, min(max_hr - 2, lthr))
        weekly_days = max(1, min(7, to_int(data.get("weekly_days"), defaults.weekly_days) or defaults.weekly_days))
        return cls(
            name=str(data.get("name") or defaults.name).strip()[:40],
            age=max(12, min(99, to_int(data.get("age"), defaults.age) or defaults.age)),
            max_hr=max_hr,
            resting_hr=resting_hr,
            lthr=lthr,
            goal_race=str(data.get("goal_race") or defaults.goal_race),
            goal_time=str(data.get("goal_time") or defaults.goal_time).strip(),
            weekly_days=weekly_days,
            preferred_long_run_day=str(data.get("preferred_long_run_day") or defaults.preferred_long_run_day),
        )


@dataclass
class AISettings:
    provider: str = "builtin"  # builtin | gemini | openai
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def to_public_dict(self) -> dict[str, Any]:
        """Return settings with API keys masked for frontend display."""
        return {
            "provider": self.provider,
            "gemini_api_key_masked": mask_secret(self.gemini_api_key),
            "has_gemini_key": bool(self.gemini_api_key.strip()),
            "gemini_model": self.gemini_model,
            "openai_api_key_masked": mask_secret(self.openai_api_key),
            "has_openai_key": bool(self.openai_api_key.strip()),
            "openai_model": self.openai_model,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AISettings":
        defaults = cls()
        provider = str(data.get("provider") or defaults.provider).lower()
        if provider not in {"builtin", "gemini", "openai"}:
            provider = "builtin"
        return cls(
            provider=provider,
            gemini_api_key=str(data.get("gemini_api_key") or "").strip(),
            gemini_model=str(data.get("gemini_model") or defaults.gemini_model).strip(),
            openai_api_key=str(data.get("openai_api_key") or "").strip(),
            openai_model=str(data.get("openai_model") or defaults.openai_model).strip(),
        )


def mask_secret(secret: str) -> str:
    """Mask an API key while preserving prefix/suffix hints."""
    cleaned = (secret or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "*" * len(cleaned)
    return f"{cleaned[:4]}...{cleaned[-4:]}"
