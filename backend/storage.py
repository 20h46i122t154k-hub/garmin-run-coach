"""Thread-safe JSON persistence layer under data/."""

from __future__ import annotations

import json
import os
import shutil
import threading
from pathlib import Path
from typing import Any

from .models import AISettings, Activity, RunnerProfile
from .sample_data import generate_demo_activities

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
ACTIVITIES_FILE = DATA_DIR / "activities.json"
PROFILE_FILE = DATA_DIR / "profile.json"
SETTINGS_FILE = DATA_DIR / "settings.json"
CHAT_FILE = DATA_DIR / "chat_history.json"
STATE_FILE = DATA_DIR / "app_state.json"
GARMIN_TOKENS_DIR = DATA_DIR / "garmin_tokens"

_LOCK = threading.RLock()


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def _read_json(path: Path, default: Any) -> Any:
    ensure_data_dir()
    if not path.exists():
        return default
    try:
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return default


def _write_json(path: Path, payload: Any) -> None:
    ensure_data_dir()
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, path)


def get_app_state() -> dict[str, Any]:
    with _LOCK:
        state = _read_json(STATE_FILE, {"use_demo": True})
        if not isinstance(state, dict):
            state = {"use_demo": True}
        return state


def set_use_demo(use_demo: bool) -> dict[str, Any]:
    with _LOCK:
        state = get_app_state()
        state["use_demo"] = bool(use_demo)
        _write_json(STATE_FILE, state)
        return state


def get_user_activities() -> list[Activity]:
    with _LOCK:
        raw = _read_json(ACTIVITIES_FILE, [])
        if not isinstance(raw, list):
            return []
        items = [Activity.from_dict(item) for item in raw if isinstance(item, dict)]
        items.sort(key=lambda a: a.start_time, reverse=True)
        return items


def save_user_activities(activities: list[Activity]) -> None:
    with _LOCK:
        sorted_items = sorted(activities, key=lambda a: a.start_time, reverse=True)
        _write_json(ACTIVITIES_FILE, [a.to_dict() for a in sorted_items])


def upsert_user_activities(new_items: list[Activity], switch_to_user_mode: bool = True) -> tuple[int, int]:
    """Merge new activities by ID, returning (added_count, updated_count)."""
    with _LOCK:
        existing = {a.id: a for a in get_user_activities()}
        added = 0
        updated = 0
        for item in new_items:
            if item.id in existing:
                updated += 1
            else:
                added += 1
            existing[item.id] = item
        save_user_activities(list(existing.values()))
        if switch_to_user_mode and len(existing) > 0:
            set_use_demo(False)
        return added, updated


def delete_activity(activity_id: str) -> bool:
    with _LOCK:
        state = get_app_state()
        user_items = get_user_activities()
        if state.get("use_demo", True) and not user_items:
            return False
        filtered = [a for a in user_items if a.id != activity_id]
        if len(filtered) == len(user_items):
            return False
        save_user_activities(filtered)
        return True


def get_active_activities() -> tuple[list[Activity], bool]:
    """Return (activities, is_demo_mode).

    Falls back to rich demo data when user hasn't synced/imported or when demo mode is selected.
    """
    with _LOCK:
        state = get_app_state()
        user_items = get_user_activities()
        if state.get("use_demo", True) or not user_items:
            demo = generate_demo_activities()
            demo.sort(key=lambda a: a.start_time, reverse=True)
            return demo, True
        return user_items, False


def get_profile() -> RunnerProfile:
    with _LOCK:
        raw = _read_json(PROFILE_FILE, {})
        if not isinstance(raw, dict):
            raw = {}
        return RunnerProfile.from_dict(raw)


def save_profile(data: dict[str, Any]) -> RunnerProfile:
    with _LOCK:
        current = get_profile().to_dict()
        current.update({k: v for k, v in data.items() if v is not None})
        profile = RunnerProfile.from_dict(current)
        _write_json(PROFILE_FILE, profile.to_dict())
        return profile


def get_settings() -> AISettings:
    with _LOCK:
        raw = _read_json(SETTINGS_FILE, {})
        if not isinstance(raw, dict):
            raw = {}
        return AISettings.from_dict(raw)


def save_settings(data: dict[str, Any]) -> AISettings:
    with _LOCK:
        current = get_settings().to_dict()
        for key in ("provider", "gemini_model", "openai_model"):
            if key in data and data[key] is not None:
                current[key] = data[key]
        # Only overwrite API keys if non-empty explicit value is supplied, or explicit clear flag
        if data.get("clear_gemini_key"):
            current["gemini_api_key"] = ""
        elif data.get("gemini_api_key"):
            current["gemini_api_key"] = str(data["gemini_api_key"]).strip()

        if data.get("clear_openai_key"):
            current["openai_api_key"] = ""
        elif data.get("openai_api_key"):
            current["openai_api_key"] = str(data["openai_api_key"]).strip()

        settings = AISettings.from_dict(current)
        _write_json(SETTINGS_FILE, settings.to_dict())
        return settings


def get_chat_history() -> list[dict[str, str]]:
    with _LOCK:
        raw = _read_json(CHAT_FILE, [])
        if not isinstance(raw, list):
            return []
        return [m for m in raw if isinstance(m, dict) and "role" in m and "content" in m]


def append_chat_messages(messages: list[dict[str, str]]) -> list[dict[str, str]]:
    with _LOCK:
        history = get_chat_history()
        history.extend(messages)
        history = history[-40:]
        _write_json(CHAT_FILE, history)
        return history


def clear_chat_history() -> None:
    with _LOCK:
        _write_json(CHAT_FILE, [])


def has_garmin_tokens() -> bool:
    if not GARMIN_TOKENS_DIR.exists():
        return False
    return any(GARMIN_TOKENS_DIR.iterdir())


def clear_garmin_tokens() -> None:
    if GARMIN_TOKENS_DIR.exists():
        shutil.rmtree(GARMIN_TOKENS_DIR, ignore_errors=True)
