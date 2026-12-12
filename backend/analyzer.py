"""Sports-science & Garmin running dynamics analysis engine."""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any

from .models import Activity, RunnerProfile, format_duration, format_pace


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, value))


def _mean(values: list[float]) -> float | None:
    clean = [v for v in values if v is not None and not math.isnan(v)]
    if not clean:
        return None
    return sum(clean) / len(clean)


def _std(values: list[float]) -> float:
    clean = [v for v in values if v is not None and not math.isnan(v)]
    if len(clean) < 2:
        return 0.0
    m = sum(clean) / len(clean)
    return math.sqrt(sum((x - m) ** 2 for x in clean) / len(clean))


def _parse_dt(iso_str: str) -> datetime:
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.astimezone()
        return dt
    except ValueError:
        return datetime.now().astimezone()


def hr_zone_thresholds(profile: RunnerProfile) -> list[tuple[int, int]]:
    """Return 5 HR zone [min_bpm, max_bpm] ranges using Karvonen HRR."""
    hrr = max(30, profile.max_hr - profile.resting_hr)
    z1_top = round(profile.resting_hr + hrr * 0.60)
    z2_top = round(profile.resting_hr + hrr * 0.70)
    z3_top = round(profile.resting_hr + hrr * 0.80)
    z4_top = round(profile.resting_hr + hrr * 0.90)
    return [
        (0, z1_top),
        (z1_top + 1, z2_top),
        (z2_top + 1, z3_top),
        (z3_top + 1, z4_top),
        (z4_top + 1, profile.max_hr + 20),
    ]


def hr_to_zone_index(hr: int | float | None, profile: RunnerProfile) -> int:
    """Return 0..4 zone index for a given heart rate."""
    if hr is None:
        return 1
    thresholds = hr_zone_thresholds(profile)
    for idx, (low, high) in enumerate(thresholds):
        if low <= hr <= high:
            return idx
    return 4


def estimate_hr_zones(activity: Activity, profile: RunnerProfile) -> list[float]:
    """Use Garmin HR zones if present; otherwise estimate from splits or avg_hr."""
    if sum(activity.hr_zones_sec) > 30:
        return [round(x, 1) for x in activity.hr_zones_sec[:5]]

    zones = [0.0, 0.0, 0.0, 0.0, 0.0]
    if activity.splits and any(s.avg_hr for s in activity.splits):
        for s in activity.splits:
            z = hr_to_zone_index(s.avg_hr or activity.avg_hr, profile)
            zones[z] += max(0.0, s.duration_sec)
        if sum(zones) > 0:
            return [round(x, 1) for x in zones]

    dur = max(0.0, activity.duration_sec)
    z = hr_to_zone_index(activity.avg_hr, profile)
    zones[z] = round(dur, 1)
    return zones


def compute_efficiency_factor(pace_sec: float | None, avg_hr: int | float | None) -> float | None:
    """Compute Efficiency Factor = speed (m/min) / avg_hr."""
    if not pace_sec or pace_sec <= 0 or not avg_hr or avg_hr <= 30:
        return None
    speed_m_per_min = 1000.0 / (pace_sec / 60.0)
    return round(speed_m_per_min / float(avg_hr), 3)


def compute_aerobic_decoupling(activity: Activity) -> float | None:
    """Compute Pa:Hr aerobic decoupling (%) between 1st half and 2nd half of splits."""
    valid = [s for s in activity.splits if s.pace_sec_per_km and s.avg_hr and s.duration_sec > 30]
    if len(valid) < 4:
        return None
    mid = len(valid) // 2
    first = valid[:mid]
    second = valid[mid:]

    def half_ef(group: list[Any]) -> float | None:
        total_dist_m = sum(s.distance_km * 1000.0 for s in group)
        total_min = sum(s.duration_sec for s in group) / 60.0
        weighted_hr = sum((s.avg_hr or 0) * s.duration_sec for s in group)
        total_sec = sum(s.duration_sec for s in group)
        if total_min <= 0 or total_sec <= 0 or weighted_hr <= 0:
            return None
        avg_speed = total_dist_m / total_min
        avg_hr = weighted_hr / total_sec
        return avg_speed / avg_hr

    ef1 = half_ef(first)
    ef2 = half_ef(second)
    if not ef1 or not ef2 or ef1 <= 0:
        return None
    return round(((ef1 - ef2) / ef1) * 100.0, 2)


def compute_late_form_fade(activity: Activity) -> dict[str, float | None]:
    """Compare first half vs final 25% of splits for GCT, VR, and cadence fade."""
    valid = [s for s in activity.splits if s.duration_sec > 30]
    if len(valid) < 4:
        return {"delta_gct_ms": None, "delta_vr_pct": None, "delta_cadence_spm": None}

    first_end = max(1, len(valid) // 2)
    last_start = max(first_end, int(math.floor(len(valid) * 0.75)))
    first_half = valid[:first_end]
    final_quarter = valid[last_start:] or valid[-1:]

    gct1 = _mean([s.gct_ms for s in first_half if s.gct_ms is not None])
    gct2 = _mean([s.gct_ms for s in final_quarter if s.gct_ms is not None])
    vr1 = _mean([s.vertical_ratio_pct for s in first_half if s.vertical_ratio_pct is not None])
    vr2 = _mean([s.vertical_ratio_pct for s in final_quarter if s.vertical_ratio_pct is not None])
    cad1 = _mean([s.cadence_spm for s in first_half if s.cadence_spm is not None])
    cad2 = _mean([s.cadence_spm for s in final_quarter if s.cadence_spm is not None])

    return {
        "delta_gct_ms": round(gct2 - gct1, 1) if gct1 is not None and gct2 is not None else None,
        "delta_vr_pct": round(vr2 - vr1, 2) if vr1 is not None and vr2 is not None else None,
        "delta_cadence_spm": round(cad2 - cad1, 1) if cad1 is not None and cad2 is not None else None,
    }


def classify_workout(activity: Activity, profile: RunnerProfile, zones_sec: list[float]) -> str:
    """Classify workout type from HR zone distribution, distance, and split pacing."""
    total_z = sum(zones_sec) or 1.0
    z_pct = [z / total_z for z in zones_sec]
    low_pct = z_pct[0] + z_pct[1]
    z3_pct = z_pct[2]
    high_pct = z_pct[3] + z_pct[4]

    hrr_pct = 0.65
    if activity.avg_hr and profile.max_hr > profile.resting_hr:
        hrr_pct = (activity.avg_hr - profile.resting_hr) / float(profile.max_hr - profile.resting_hr)

    # Detect intervals from split pace variance
    paces = [s.pace_sec_per_km for s in activity.splits if s.pace_sec_per_km and s.distance_km >= 0.4]
    pace_cv = (_std(paces) / _mean(paces)) if (len(paces) >= 4 and _mean(paces)) else 0.0

    # Detect progression run (last third noticeably faster than first third)
    is_progression = False
    if len(paces) >= 6:
        third = len(paces) // 3
        p_start = _mean(paces[:third]) or 0.0
        p_end = _mean(paces[-third:]) or 0.0
        if p_start - p_end >= 15.0 and pace_cv < 0.10:
            is_progression = True

    if z_pct[4] >= 0.12 or (pace_cv >= 0.095 and high_pct >= 0.25) or "インターバル" in activity.name:
        return "VO2maxインターバル"
    if activity.distance_km >= 16.0 or activity.duration_sec >= 5400:
        return "ロング走"
    if is_progression or "ビルドアップ" in activity.name or "変化走" in activity.name:
        return "ビルドアップ走"
    if high_pct >= 0.35 or hrr_pct >= 0.80 or "閾値" in activity.name or "テンポ" in activity.name or "クルーズ" in activity.name:
        return "LT閾値・テンポ走"
    if activity.distance_km <= 7.0 and low_pct >= 0.85 and hrr_pct < 0.62:
        return "リカバリー"
    if z3_pct >= 0.42 and high_pct < 0.25:
        return "マラソンクルーズ"
    return "イージー（有酸素ベース）"


def rate_biomech_metric(metric: str, value: float | None, pace_sec: float | None = None) -> dict[str, Any]:
    """Rate a Garmin Running Dynamics metric into Garmin-style 5-band tiers."""
    if value is None:
        return {
            "value": None,
            "tier": "unknown",
            "label": "データなし",
            "color": "#64748b",
            "percentile": 0,
            "score": None,
        }

    # Contextual target adjustment: faster pace naturally shortens GCT & increases cadence
    pace_factor = 0.0
    if pace_sec:
        # Reference pace: 300s (5:00/km). Faster (+1), slower (-1)
        pace_factor = max(-1.2, min(1.2, (300.0 - pace_sec) / 60.0))

    if metric == "cadence":
        # Ideal target shifts mildly with pace (~174 at 5:30/km, ~184 at 4:00/km)
        adj = value - (pace_factor * 4.0)
        if adj >= 184:
            tier, label, color, pct, sc = "elite", "非常に優秀", "#a78bfa", 92, 95
        elif adj >= 176:
            tier, label, color, pct, sc = "excellent", "優秀", "#22d3ee", 78, 86
        elif adj >= 170:
            tier, label, color, pct, sc = "good", "良好", "#10b981", 60, 74
        elif adj >= 163:
            tier, label, color, pct, sc = "fair", "改善余地あり", "#f59e0b", 38, 56
        else:
            tier, label, color, pct, sc = "poor", "低ピッチ注意", "#f43f5e", 18, 38
    elif metric == "gct":
        # Lower is better; faster pace expects lower GCT
        adj = value + (pace_factor * 12.0)
        if adj <= 212:
            tier, label, color, pct, sc = "elite", "非常に優秀", "#a78bfa", 92, 96
        elif adj <= 235:
            tier, label, color, pct, sc = "excellent", "優秀", "#22d3ee", 76, 86
        elif adj <= 255:
            tier, label, color, pct, sc = "good", "良好", "#10b981", 58, 74
        elif adj <= 275:
            tier, label, color, pct, sc = "fair", "やや長め", "#f59e0b", 35, 55
        else:
            tier, label, color, pct, sc = "poor", "接地過多", "#f43f5e", 15, 36
    elif metric == "vertical_ratio":
        # Garmin Vertical Ratio bands: <6.1% purple, 6.1-7.4 blue, 7.5-8.6 green, 8.7-10.1 amber, >10.1 red
        if value <= 6.5:
            tier, label, color, pct, sc = "elite", "非常に優秀", "#a78bfa", 93, 96
        elif value <= 7.8:
            tier, label, color, pct, sc = "excellent", "優秀", "#22d3ee", 78, 87
        elif value <= 8.8:
            tier, label, color, pct, sc = "good", "良好", "#10b981", 60, 75
        elif value <= 9.8:
            tier, label, color, pct, sc = "fair", "バウンド多め", "#f59e0b", 36, 56
        else:
            tier, label, color, pct, sc = "poor", "推進ロス大", "#f43f5e", 16, 36
    elif metric == "vertical_oscillation":
        if value <= 7.2:
            tier, label, color, pct, sc = "elite", "非常に優秀", "#a78bfa", 92, 94
        elif value <= 8.4:
            tier, label, color, pct, sc = "excellent", "優秀", "#22d3ee", 76, 85
        elif value <= 9.5:
            tier, label, color, pct, sc = "good", "良好", "#10b981", 58, 73
        elif value <= 10.6:
            tier, label, color, pct, sc = "fair", "やや大きめ", "#f59e0b", 35, 55
        else:
            tier, label, color, pct, sc = "poor", "上下動過大", "#f43f5e", 15, 38
    elif metric == "gct_balance":
        diff = abs(value - 50.0)
        if diff <= 0.5:
            tier, label, color, pct, sc = "elite", "完全均等", "#a78bfa", 95, 96
        elif diff <= 1.1:
            tier, label, color, pct, sc = "excellent", "良好バランス", "#22d3ee", 80, 86
        elif diff <= 1.8:
            tier, label, color, pct, sc = "good", "許容範囲", "#10b981", 60, 72
        elif diff <= 2.6:
            tier, label, color, pct, sc = "fair", "左右差あり", "#f59e0b", 35, 52
        else:
            tier, label, color, pct, sc = "poor", "左右非対称注意", "#f43f5e", 15, 34
    else:
        tier, label, color, pct, sc = "good", "計測済み", "#10b981", 60, 70

    return {
        "value": value,
        "tier": tier,
        "label": label,
        "color": color,
        "percentile": pct,
        "score": sc,
    }


def _score_intensity(workout_type: str, zones_sec: list[float]) -> tuple[float, list[str], list[str]]:
    total = sum(zones_sec) or 1.0
    z1, z2, z3, z4, z5 = [z / total for z in zones_sec]
    low = z1 + z2
    high = z4 + z5
    highlights: list[str] = []
    warnings: list[str] = []

    if workout_type in {"リカバリー", "イージー（有酸素ベース）"}:
        # Penalize grey zone (Z3) & anaerobic creep (Z4+Z5)
        score = 92.0 - max(0.0, z3 - 0.15) * 95.0 - high * 140.0
        if low >= 0.85:
            highlights.append(f"低強度（Z1-Z2）比率が{round(low * 100)}%と理想的。毛細血管・ミトコンドリア発達に最適な刺激です。")
        elif z3 > 0.30:
            warnings.append(f"イージー走でZ3（中強度ゾーン）が{round(z3 * 100)}%を占めました。疲労蓄積の割に刺激が中途半端になりやすい「グレーゾーン」傾向です。")
    elif workout_type == "ロング走":
        score = 88.0 - max(0.0, high - 0.20) * 90.0 - max(0.0, z3 - 0.45) * 45.0
        if low + z3 >= 0.88:
            highlights.append("持久力養成に適した強度コントロールでロング走を完走できました。")
        if high > 0.22:
            warnings.append(f"ロング走でZ4以上が{round(high * 100)}%に達しました。後半のオーバーペースに注意してください。")
    elif workout_type == "LT閾値・テンポ走":
        score = 62.0 + min(34.0, (z4 * 55.0 + z3 * 18.0)) - max(0.0, z5 - 0.25) * 60.0
        if z4 >= 0.40:
            highlights.append(f"LT閾値ゾーン（Z4）に{round(z4 * 100)}%滞在し、乳酸処理能力を高める質の高いテンポ走でした。")
        elif z4 < 0.25:
            warnings.append("テンポ走の割にZ4滞在時間が短めでした。ウォームアップ後の主練習ペースを5秒/kmほど調整しても良いでしょう。")
    elif workout_type == "VO2maxインターバル":
        score = 64.0 + min(34.0, high * 65.0)
        if high >= 0.35:
            highlights.append(f"高強度ゾーン（Z4-Z5）が{round(high * 100)}%あり、最大酸素摂取量（VO2max）へ十分な刺激が入っています。")
        else:
            warnings.append("インターバルの疾走区間での心拍立ち上がりがやや控えめでした。")
    else:
        # ビルドアップ走 / マラソンクルーズ
        score = 74.0 + min(20.0, (z2 + z3 + z4) * 20.0)
        highlights.append(f"{workout_type}としてバランス良く強度段階を切り替えられました。")

    return round(_clamp(score), 1), highlights, warnings


def analyze_activity(
    activity: Activity,
    profile: RunnerProfile,
    baseline_ef: float | None = None,
) -> dict[str, Any]:
    """Perform full multi-dimensional analysis for a single workout."""
    zones_sec = estimate_hr_zones(activity, profile)
    workout_type = classify_workout(activity, profile, zones_sec)
    ef = compute_efficiency_factor(activity.avg_pace_sec_per_km, activity.avg_hr)
    decoupling = compute_aerobic_decoupling(activity)
    fade = compute_late_form_fade(activity)

    # 1. Intensity score
    intensity_score, highlights, warnings = _score_intensity(workout_type, zones_sec)

    # 2. Efficiency score (compare to 28-day baseline EF)
    if ef is not None and baseline_ef and baseline_ef > 0:
        ef_ratio = (ef - baseline_ef) / baseline_ef
        efficiency_score = _clamp(76.0 + ef_ratio * 240.0)
        if ef_ratio >= 0.03:
            highlights.append(f"有酸素効率（EF={ef:.2f}）が直近平均より{ef_ratio * 100:+.1f}%高く、走りのキレが良好です。")
        elif ef_ratio <= -0.05:
            warnings.append(f"有酸素効率（EF={ef:.2f}）が直近平均比{ef_ratio * 100:.1f}%低下。暑熱・疲労・睡眠不足の影響が疑われます。")
    elif ef is not None:
        efficiency_score = _clamp(75.0)
    else:
        efficiency_score = 70.0

    # 3. Cardiac stability score (Pa:Hr decoupling)
    if decoupling is not None:
        if workout_type == "ビルドアップ走":
            # Progression runs naturally drop EF in fast finish; evaluate mildly
            cardiac_score = _clamp(88.0 - max(0.0, decoupling - 7.0) * 3.0)
        else:
            cardiac_score = _clamp(95.0 - max(0.0, decoupling - 2.0) * 5.2)
            if decoupling <= 3.5:
                highlights.append(f"心拍ドリフト（Pa:Hr）は{decoupling:.1f}%と安定しており、強固な有酸素ベースを示しています。")
            elif decoupling >= 6.5:
                warnings.append(f"後半の心拍ドリフトが{decoupling:.1f}%と大きめです（目安5%以下）。後半のペース維持と水分・糖質補給を意識しましょう。")
    else:
        cardiac_score = 72.0

    # 4. Biomechanics score
    bio_ratings = {
        "cadence": rate_biomech_metric("cadence", activity.cadence_spm, activity.avg_pace_sec_per_km),
        "gct": rate_biomech_metric("gct", activity.gct_ms, activity.avg_pace_sec_per_km),
        "vertical_ratio": rate_biomech_metric("vertical_ratio", activity.vertical_ratio_pct, activity.avg_pace_sec_per_km),
        "vertical_oscillation": rate_biomech_metric("vertical_oscillation", activity.vertical_oscillation_cm, activity.avg_pace_sec_per_km),
        "gct_balance": rate_biomech_metric("gct_balance", activity.gct_balance_left_pct, activity.avg_pace_sec_per_km),
    }
    bio_scores = [r["score"] for r in bio_ratings.values() if r["score"] is not None]
    biomechanics_score = round(_mean(bio_scores) or 70.0, 1)

    if activity.vertical_ratio_pct and activity.vertical_ratio_pct >= 9.0:
        warnings.append(f"上下動比が{activity.vertical_ratio_pct:.1f}%と高めです。真上への跳ねを抑え、前方向への推進エネルギー比率を高める余地があります。")
    if activity.gct_ms and activity.gct_ms >= 258 and (activity.avg_pace_sec_per_km or 360) < 350:
        warnings.append(f"接地時間が{activity.gct_ms:.0f}msとやや長めです。足裏の真下着地と反発（スティフネス）を強化するとスピード維持が楽になります。")
    if activity.gct_balance_left_pct and abs(activity.gct_balance_left_pct - 50.0) >= 1.5:
        side = "左" if activity.gct_balance_left_pct > 50 else "右"
        warnings.append(f"接地バランスに左右差（L {activity.gct_balance_left_pct:.1f}%）があり、{side}脚への負担がやや偏っています。")
    if activity.cadence_spm and activity.cadence_spm >= 180 and (activity.gct_ms or 300) <= 235:
        highlights.append(f"ピッチ{activity.cadence_spm:.0f}spm・接地{activity.gct_ms:.0f}msで非常にキレのある接地ができています。")

    # 5. Late-run form stability
    delta_gct = fade["delta_gct_ms"]
    delta_vr = fade["delta_vr_pct"]
    delta_cad = fade["delta_cadence_spm"]
    if delta_gct is not None or delta_vr is not None:
        penalty = 0.0
        if delta_gct is not None and delta_gct > 4.0:
            penalty += (delta_gct - 4.0) * 2.8
        if delta_vr is not None and delta_vr > 0.25:
            penalty += (delta_vr - 0.25) * 22.0
        if delta_cad is not None and delta_cad < -2.0:
            penalty += abs(delta_cad + 2.0) * 3.0
        form_stability_score = round(_clamp(93.0 - penalty), 1)
        if delta_gct is not None and delta_gct >= 8.0:
            warnings.append(f"終盤（ラスト25%）で接地時間が+{delta_gct:.1f}ms延長しており、後半の筋持久力低下（フォームの沈み込み）が見られます。")
        elif penalty < 5.0:
            highlights.append("スタートから終盤までフォーム指標（接地時間・上下動比）の崩れが少なく安定しています。")
    else:
        form_stability_score = 74.0

    quality_score = round(
        intensity_score * 0.25
        + efficiency_score * 0.20
        + cardiac_score * 0.20
        + biomechanics_score * 0.20
        + form_stability_score * 0.15,
        1,
    )

    total_z = sum(zones_sec) or 1.0
    hr_zones_pct = [round((z / total_z) * 100.0, 1) for z in zones_sec]

    return {
        **activity.to_dict(),
        "pace_formatted": format_pace(activity.avg_pace_sec_per_km),
        "best_pace_formatted": format_pace(activity.best_pace_sec_per_km),
        "duration_formatted": format_duration(activity.duration_sec),
        "workout_type": workout_type,
        "efficiency_factor": ef,
        "aerobic_decoupling_pct": decoupling,
        "late_form_fade": fade,
        "hr_zones_sec": zones_sec,
        "hr_zones_pct": hr_zones_pct,
        "quality_score": quality_score,
        "sub_scores": {
            "intensity": round(intensity_score, 1),
            "efficiency": round(efficiency_score, 1),
            "cardiac_stability": round(cardiac_score, 1),
            "biomechanics": round(biomechanics_score, 1),
            "form_stability": round(form_stability_score, 1),
        },
        "biomechanics_ratings": bio_ratings,
        "highlights": highlights[:3],
        "warnings": warnings[:3],
        "summary_jp": (
            f"{workout_type}（{activity.distance_km:.1f}km / {format_pace(activity.avg_pace_sec_per_km)}/km / "
            f"平均心拍{activity.avg_hr or '--'}bpm）。総合クオリティ {quality_score:.0f}/100。"
        ),
    }


def _linear_slope(xs: list[float], ys: list[float]) -> float:
    if len(xs) < 3 or len(xs) != len(ys):
        return 0.0
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    denom = sum((x - mx) ** 2 for x in xs)
    if denom <= 1e-9:
        return 0.0
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / denom


def _select_drills(
    avg_vr: float | None,
    avg_gct: float | None,
    avg_cad: float | None,
    avg_balance_diff: float | None,
    avg_late_gct_rise: float | None,
) -> list[dict[str, Any]]:
    drills: list[dict[str, Any]] = []

    if avg_vr is not None and avg_vr >= 8.5:
        drills.append(
            {
                "id": "drill-low-bounce",
                "title": "天井意識・前傾フォールラン",
                "target_metric": f"上下動比（現在平均 {avg_vr:.1f}% → 目標 8.2%以下）",
                "priority": "高",
                "frequency": "イージー走のウォームアップで 30m × 3本",
                "how_to": "頭上に低い天井があるイメージで、足首から体全体をごく軽く前傾させ、地面を真下〜後方へ押して『跳ねない・滑る』接地を体得します。",
            }
        )

    if avg_gct is not None and avg_gct >= 242:
        drills.append(
            {
                "id": "drill-ankling",
                "title": "アンクルホップ＆ミニハードル・クイック接地",
                "target_metric": f"接地時間（現在平均 {avg_gct:.0f}ms → 目標 235ms以下）",
                "priority": "高",
                "frequency": "週2回・ポイント練習前に 20秒 × 3セット",
                "how_to": "膝を軽くロックしつつ足首のバネで連続ジャンプし、接地瞬間を『熱い鉄板に触れるように』短く切り上げます。踵からのブレーキ着地を防止します。",
            }
        )

    if avg_cad is not None and avg_cad < 177:
        drills.append(
            {
                "id": "drill-cadence-180",
                "title": "メトロノーム180bpm 3分テンポドリル",
                "target_metric": f"ピッチ（現在平均 {avg_cad:.0f}spm → 目標 178-182spm）",
                "priority": "中",
                "frequency": "イージー走の中盤に 3分 × 2本",
                "how_to": "歩幅をわざと少し狭くして、180bpmのリズムに合わせて重心真下への脚の回転を刻みます。腕振りの引き（肘を後ろへ引く）を意識すると自然にピッチが上がります。",
            }
        )

    if avg_late_gct_rise is not None and avg_late_gct_rise >= 5.0:
        drills.append(
            {
                "id": "drill-post-fatigue-stride",
                "title": "ロング走後の100mウィンドスプリント（流し）",
                "target_metric": f"終盤の接地時間延長（後半 +{avg_late_gct_rise:.1f}ms）改善",
                "priority": "高",
                "frequency": "週1〜2回、Eランまたはロング走終了直後に 100m × 3〜4本",
                "how_to": "疲労した脚の状態で、80%の力感で骨盤を立てた綺麗でキレのあるフォームを100mだけ再現します。レース終盤のフォーム崩壊耐性が劇的に向上します。",
            }
        )

    if avg_balance_diff is not None and avg_balance_diff >= 1.1:
        drills.append(
            {
                "id": "drill-single-leg",
                "title": "片脚バランス＆シングルレッグ・デッドリフト",
                "target_metric": f"左右接地バランス（平均偏差 ±{avg_balance_diff:.1f}% → ±0.8%以内）",
                "priority": "中",
                "frequency": "補強として週2回・左右各10回 × 2セット",
                "how_to": "中殿筋の左右差を整え、片脚支持期の骨盤ドロップを防ぎます。左右の接地時間差からくる片側への故障リスクを低減します。",
            }
        )

    if len(drills) < 3:
        drills.append(
            {
                "id": "drill-high-knee-pull",
                "title": "Aスキップ（引き上げ＆真下接地ドリル）",
                "target_metric": "ランニングエコノミー全般（ストライド×接地効率）",
                "priority": "標準",
                "frequency": "ポイント練習前の動的ウォームアップで 30m × 2本",
                "how_to": "遊脚を素早くたたんで引き上げ、支持脚の真下へ踏み下ろすタイミングを揃えます。",
            }
        )
    return drills[:4]


def analyze_portfolio(activities: list[Activity], profile: RunnerProfile, is_demo_mode: bool = False) -> dict[str, Any]:
    """Analyze the entire running history and return dashboard-ready insights."""
    sorted_acts = sorted(activities, key=lambda a: a.start_time, reverse=True)
    if not sorted_acts:
        return {
            "is_demo_mode": is_demo_mode,
            "activity_count": 0,
            "kpis": {},
            "intensity_80_20": {"low_pct": 0, "moderate_pct": 0, "high_pct": 0, "status": "データなし", "recommendation": ""},
            "load_acwr": {"acute_7d": 0, "chronic_weekly_28d": 0, "acwr": 1.0, "zone": "データなし", "advice": ""},
            "radar_scores": [],
            "archetype": {"label": "計測待ち", "description": "データを取り込むと走法タイプを判定します。"},
            "biomechanics_summary": {},
            "drills": [],
            "trends": [],
            "speed_mechanics": [],
            "activities": [],
        }

    # Anchor "now" to latest activity if demo or recent, else actual today
    now = datetime.now().astimezone()
    latest_dt = _parse_dt(sorted_acts[0].start_time)
    ref_now = max(now, latest_dt)
    cutoff_28 = ref_now - timedelta(days=28)
    cutoff_7 = ref_now - timedelta(days=7)

    recent_28 = [a for a in sorted_acts if _parse_dt(a.start_time) >= cutoff_28] or sorted_acts[:12]
    recent_7 = [a for a in sorted_acts if _parse_dt(a.start_time) >= cutoff_7]

    # Compute 28-day baseline EF
    efs_28 = [compute_efficiency_factor(a.avg_pace_sec_per_km, a.avg_hr) for a in recent_28]
    baseline_ef = _mean([x for x in efs_28 if x is not None])

    analyzed_acts = [analyze_activity(a, profile, baseline_ef=baseline_ef) for a in sorted_acts]
    analyzed_28 = analyzed_acts[: len(recent_28)] if recent_28 == sorted_acts[: len(recent_28)] else [
        x for x in analyzed_acts if _parse_dt(x["start_time"]) >= cutoff_28
    ] or analyzed_acts[:10]

    # 80/20 Intensity distribution (28d)
    z_totals = [0.0, 0.0, 0.0, 0.0, 0.0]
    for item in analyzed_28:
        for i in range(5):
            z_totals[i] += item["hr_zones_sec"][i]
    z_sum = sum(z_totals) or 1.0
    low_pct = round(((z_totals[0] + z_totals[1]) / z_sum) * 100.0, 1)
    mod_pct = round((z_totals[2] / z_sum) * 100.0, 1)
    high_pct = round(((z_totals[3] + z_totals[4]) / z_sum) * 100.0, 1)

    if mod_pct > 25.0:
        dist_status = "中強度（Z3）過多・ポラライズ改善推奨"
        dist_rec = (
            f"直近28日のZ3（グレーゾーン）が{mod_pct:.0f}%と高めです。イージー走をさらにゆっくり（低心拍{hr_zone_thresholds(profile)[1][1]}bpm以下）に抑え、"
            "低強度80%・高強度15〜20%のメリハリ（ポラライズド配分）にすると効率と疲労回復が大きく向上します。"
        )
    elif low_pct >= 72.0:
        dist_status = "理想的な80/20ポラライズド配分"
        dist_rec = f"低強度{low_pct:.0f}%・中強度{mod_pct:.0f}%・高強度{high_pct:.0f}%と非常に理想的な持久系バランスです。"
    else:
        dist_status = "高強度寄りバランス"
        dist_rec = f"高強度比率が{high_pct:.0f}%と攻めた配分です。繋ぎジョグの心拍を抑えて回復を確保しましょう。"

    # ACWR calculation (using training_load or estimated TRIMP-like load = duration_min * hr_factor)
    def act_load(act: Activity) -> float:
        if act.training_load and act.training_load > 0:
            return float(act.training_load)
        dur_min = act.duration_sec / 60.0
        hr_ratio = 0.7
        if act.avg_hr and profile.max_hr > profile.resting_hr:
            hr_ratio = max(0.4, (act.avg_hr - profile.resting_hr) / float(profile.max_hr - profile.resting_hr))
        return round(dur_min * (0.64 * math.exp(1.6 * hr_ratio)), 1)

    acute_7d = round(sum(act_load(a) for a in recent_7), 1)
    chronic_total_28d = sum(act_load(a) for a in recent_28)
    chronic_weekly_28d = round(chronic_total_28d / 4.0, 1) if chronic_total_28d > 0 else 1.0
    acwr = round(acute_7d / max(10.0, chronic_weekly_28d), 2)

    if acwr < 0.80:
        acwr_zone = "リカバリー / 負荷低下"
        acwr_advice = "直近7日の負荷が4週平均より軽めです。疲労抜きやテーパリング中であれば良好、通常期なら少しずつ距離を戻せます。"
    elif acwr <= 1.30:
        acwr_zone = "最適適応ゾーン（スイートスポット）"
        acwr_advice = "急性負荷と慢性負荷のバランス（0.8〜1.3）が最適です。故障リスクを抑えながら着実に走力が向上する状態です。"
    elif acwr <= 1.50:
        acwr_zone = "負荷上昇注意"
        acwr_advice = "直近の負荷がやや急増しています。次の2〜3日はリカバリージョグや休養を入れて怪我を予防しましょう。"
    else:
        acwr_zone = "過負荷・故障リスク高"
        acwr_advice = "ACWRが1.50を超えています。シンスプリントやアキレス腱トラブル予防のため、即座に強度と距離を落とすことを推奨します。"

    # Aggregate 28d averages
    avg_quality = round(_mean([x["quality_score"] for x in analyzed_28]) or 0.0, 1)
    avg_cadence = _mean([a.cadence_spm for a in recent_28 if a.cadence_spm])
    avg_stride = _mean([a.stride_length_m for a in recent_28 if a.stride_length_m])
    avg_gct = _mean([a.gct_ms for a in recent_28 if a.gct_ms])
    avg_vr = _mean([a.vertical_ratio_pct for a in recent_28 if a.vertical_ratio_pct])
    avg_vo = _mean([a.vertical_oscillation_cm for a in recent_28 if a.vertical_oscillation_cm])
    avg_bal_diff = _mean([abs(a.gct_balance_left_pct - 50.0) for a in recent_28 if a.gct_balance_left_pct])
    avg_decoupling = _mean([x["aerobic_decoupling_pct"] for x in analyzed_28 if x["aerobic_decoupling_pct"] is not None])
    avg_late_gct = _mean([
        x["late_form_fade"]["delta_gct_ms"]
        for x in analyzed_28
        if x["late_form_fade"]["delta_gct_ms"] is not None
    ])

    # Runner archetype (Cadence vs Stride speed decomposition)
    speeds = []
    cads = []
    strides = []
    for a in sorted_acts:
        if a.avg_pace_sec_per_km and a.cadence_spm and a.stride_length_m:
            spd = 1000.0 / (a.avg_pace_sec_per_km / 60.0)  # m/min
            speeds.append(spd)
            cads.append(a.cadence_spm)
            strides.append(a.stride_length_m)

    cad_slope = _linear_slope(speeds, cads)  # spm per m/min
    stride_slope = _linear_slope(speeds, strides)  # m per m/min
    if (avg_cadence or 175) >= 180 and cad_slope >= 0.16:
        archetype = {
            "label": "ハイピッチ・回転型",
            "description": f"平均ピッチ{avg_cadence:.0f}spm。ペースアップ時に回転数を上げて加速する省エネ型です。後半の脚持ちに優れます。",
        }
    elif (avg_stride or 1.05) >= 1.15 and stride_slope >= 0.0055 and (avg_cadence or 175) < 176:
        archetype = {
            "label": "ストライド・推進型",
            "description": f"平均歩幅{avg_stride:.2f}mで1歩の伸びを活かす走法です。疲労時にオーバーストライド（接地時間延長）にならないよう注意するとさらに伸びます。",
        }
    else:
        archetype = {
            "label": "ハイブリッド・バランス型",
            "description": f"平均ピッチ{avg_cadence or 0:.0f}spm・歩幅{avg_stride or 0:.2f}m。速度に応じてピッチとストライドの両面を自然に引き上げられています。",
        }

    # 6-Axis Radar Scores
    radar_scores = [
        {"axis": "有酸素エコノミー", "score": round(_mean([x["sub_scores"]["efficiency"] for x in analyzed_28]) or 72.0, 1)},
        {"axis": "心拍持久力", "score": round(_mean([x["sub_scores"]["cardiac_stability"] for x in analyzed_28]) or 72.0, 1)},
        {"axis": "接地効率(GCT)", "score": round(rate_biomech_metric("gct", avg_gct, 320)["score"] or 72.0, 1)},
        {"axis": "推進・上下動比", "score": round(rate_biomech_metric("vertical_ratio", avg_vr, 320)["score"] or 72.0, 1)},
        {"axis": "ピッチ＆フォーム安定", "score": round(_mean([x["sub_scores"]["form_stability"] for x in analyzed_28]) or 72.0, 1)},
        {"axis": "強度配分(80/20)", "score": round(_clamp(92.0 - max(0.0, mod_pct - 18.0) * 1.8), 1)},
    ]

    # Trends (chronological order for charts, up to 20 runs)
    chrono = list(reversed(analyzed_acts[:20]))
    trends = [
        {
            "id": item["id"],
            "date": item["start_time"][:10],
            "short_date": item["start_time"][5:10],
            "name": item["name"],
            "workout_type": item["workout_type"],
            "distance_km": item["distance_km"],
            "pace_sec": item["avg_pace_sec_per_km"],
            "pace_formatted": item["pace_formatted"],
            "avg_hr": item["avg_hr"],
            "ef": item["efficiency_factor"],
            "quality_score": item["quality_score"],
            "gct_ms": item["gct_ms"],
            "vertical_ratio_pct": item["vertical_ratio_pct"],
            "cadence_spm": item["cadence_spm"],
            "stride_length_m": item["stride_length_m"],
        }
        for item in chrono
    ]

    speed_mechanics = [
        {
            "id": item["id"],
            "name": item["name"],
            "workout_type": item["workout_type"],
            "pace_sec": item["avg_pace_sec_per_km"],
            "pace_formatted": item["pace_formatted"],
            "cadence_spm": item["cadence_spm"],
            "stride_length_m": item["stride_length_m"],
            "gct_ms": item["gct_ms"],
            "vertical_ratio_pct": item["vertical_ratio_pct"],
        }
        for item in analyzed_acts
        if item["avg_pace_sec_per_km"] and item["cadence_spm"]
    ]

    total_dist_28 = round(sum(a.distance_km for a in recent_28), 1)
    total_dist_7 = round(sum(a.distance_km for a in recent_7), 1)
    total_dur_28 = sum(a.duration_sec for a in recent_28)
    vo2max_latest = next((a.vo2max for a in sorted_acts if a.vo2max), None)

    drills = _select_drills(avg_vr, avg_gct, avg_cadence, avg_bal_diff, avg_late_gct)

    return {
        "is_demo_mode": is_demo_mode,
        "activity_count": len(analyzed_acts),
        "kpis": {
            "total_distance_7d_km": total_dist_7,
            "total_distance_28d_km": total_dist_28,
            "weekly_avg_km": round(total_dist_28 / 4.0, 1),
            "runs_28d": len(recent_28),
            "duration_28d_formatted": format_duration(total_dur_28),
            "avg_quality_score": avg_quality,
            "baseline_ef": round(baseline_ef, 3) if baseline_ef else None,
            "vo2max": vo2max_latest,
            "avg_cadence_spm": round(avg_cadence, 1) if avg_cadence else None,
            "avg_stride_m": round(avg_stride, 2) if avg_stride else None,
            "avg_gct_ms": round(avg_gct, 1) if avg_gct else None,
            "avg_vr_pct": round(avg_vr, 2) if avg_vr else None,
            "avg_vo_cm": round(avg_vo, 2) if avg_vo else None,
            "avg_decoupling_pct": round(avg_decoupling, 1) if avg_decoupling is not None else None,
        },
        "hr_zones_thresholds": hr_zone_thresholds(profile),
        "intensity_80_20": {
            "low_pct": low_pct,
            "moderate_pct": mod_pct,
            "high_pct": high_pct,
            "status": dist_status,
            "recommendation": dist_rec,
        },
        "load_acwr": {
            "acute_7d": acute_7d,
            "chronic_weekly_28d": chronic_weekly_28d,
            "acwr": acwr,
            "zone": acwr_zone,
            "advice": acwr_advice,
        },
        "radar_scores": radar_scores,
        "archetype": archetype,
        "biomechanics_summary": {
            "cadence": rate_biomech_metric("cadence", round(avg_cadence, 1) if avg_cadence else None, 320),
            "gct": rate_biomech_metric("gct", round(avg_gct, 1) if avg_gct else None, 320),
            "vertical_ratio": rate_biomech_metric("vertical_ratio", round(avg_vr, 2) if avg_vr else None, 320),
            "vertical_oscillation": rate_biomech_metric("vertical_oscillation", round(avg_vo, 2) if avg_vo else None, 320),
            "avg_late_gct_rise_ms": round(avg_late_gct, 1) if avg_late_gct is not None else None,
            "avg_balance_diff_pct": round(avg_bal_diff, 2) if avg_bal_diff is not None else None,
        },
        "drills": drills,
        "trends": trends,
        "speed_mechanics": speed_mechanics,
        "activities": analyzed_acts,
    }
