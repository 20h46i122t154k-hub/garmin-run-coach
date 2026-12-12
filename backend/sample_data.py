"""Realistic 6-week Garmin running dataset generator for immediate demo exploration."""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from .models import Activity, Split


def _build_splits(
    num_km: float,
    base_pace: float,
    base_hr: int,
    base_cadence: float,
    base_gct: float,
    base_vr: float,
    base_vo: float,
    drift_hr_total: float = 4.0,
    late_gct_rise: float = 3.0,
    late_vr_rise: float = 0.2,
    progression_drop: float = 0.0,
    interval_pattern: bool = False,
    balance_left: float = 50.6,
) -> list[Split]:
    splits: list[Split] = []
    full_laps = int(math.floor(num_km))
    remainder = round(num_km - full_laps, 3)
    total_laps = full_laps + (1 if remainder >= 0.08 else 0)

    for idx in range(1, total_laps + 1):
        lap_dist = 1.0 if idx <= full_laps else remainder
        frac = (idx - 1) / max(1, total_laps - 1)

        if interval_pattern:
            # Warmup (1-2), alternating fast/recovery (3-8), cooldown (9-10)
            if idx <= 2 or idx >= total_laps - 1:
                pace = base_pace + 55.0
                hr = base_hr - 18
                cad = base_cadence - 8.0
                gct = base_gct + 24.0
                vr = base_vr + 0.8
            elif idx % 2 == 1:
                pace = base_pace - 28.0 + (idx * 0.6)
                hr = base_hr + 10 + int(idx * 0.8)
                cad = base_cadence + 8.0
                gct = base_gct - 18.0
                vr = base_vr - 0.6
            else:
                pace = base_pace + 65.0
                hr = base_hr - 12
                cad = base_cadence - 12.0
                gct = base_gct + 28.0
                vr = base_vr + 0.9
        else:
            pace = base_pace - (progression_drop * frac) + (math.sin(idx * 1.3) * 3.5)
            hr = int(round(base_hr - (drift_hr_total * 0.35) + (drift_hr_total * frac) + (progression_drop * 0.16 * frac)))
            # Late-run biomechanical fatigue after 65% of run
            fatigue = max(0.0, (frac - 0.65) / 0.35)
            cad = base_cadence - (2.5 * fatigue) + (0.08 * progression_drop * frac)
            gct = base_gct + (late_gct_rise * fatigue) - (0.12 * progression_drop * frac)
            vr = base_vr + (late_vr_rise * fatigue) - (0.008 * progression_drop * frac)

        speed_m_per_min = 1000.0 / (pace / 60.0)
        stride = round(speed_m_per_min / cad, 3)
        vo = round(base_vo + (vr - base_vr) * 0.65, 2)
        dur = round(pace * lap_dist, 1)

        splits.append(
            Split(
                lap_index=idx,
                distance_km=round(lap_dist, 3),
                duration_sec=dur,
                pace_sec_per_km=round(pace, 1),
                avg_hr=int(hr),
                max_hr=int(hr + 4),
                cadence_spm=round(cad, 1),
                stride_length_m=stride,
                vertical_oscillation_cm=vo,
                vertical_ratio_pct=round(vr, 2),
                gct_ms=round(gct, 1),
                gct_balance_left_pct=round(balance_left + (0.2 if frac > 0.7 else 0.0), 1),
                elevation_gain_m=round(4.0 + (idx % 3) * 2.5, 1),
            )
        )
    return splits


def generate_demo_activities() -> list[Activity]:
    """Create 20 realistic Garmin running sessions spanning the past 6 weeks."""
    now = datetime.now().astimezone().replace(hour=6, minute=30, second=0, microsecond=0)

    # Tuples: (days_ago, hour, name, dist_km, pace_sec, avg_hr, max_hr, cad, gct, vr, vo, aero_te, ana_te, load, zones, pattern, notes)
    specs = [
        (40, 6, "早朝イージーラン 8km", 8.1, 338, 146, 156, 173, 256, 9.1, 9.2, 2.9, 0.0, 74, [620, 1720, 390, 0, 0], "easy", "少しペースが速くなり後半Z3寄り"),
        (38, 18, "閾値テンポ走 10km", 10.2, 272, 171, 180, 183, 224, 7.9, 8.6, 3.8, 1.1, 142, [280, 420, 640, 1320, 114], "tempo", "LT付近で安定したリズム"),
        (35, 7, "ビルドアップ走 12km", 12.0, 305, 158, 177, 179, 238, 8.4, 8.9, 3.6, 0.6, 136, [360, 1380, 1140, 720, 60], "prog", "ラスト3kmで4:35/kmまで上げられた"),
        (33, 6, "リカバリージョグ 5.5km", 5.5, 368, 133, 142, 169, 268, 9.6, 9.1, 2.0, 0.0, 42, [1180, 840, 0, 0, 0], "easy", "疲労抜き目的、接地が長め"),
        (31, 19, "1000m×5 インターバル", 10.0, 286, 166, 185, 184, 222, 8.0, 8.9, 3.9, 2.4, 158, [450, 680, 520, 710, 500], "interval", "疾走区間は3:58-4:03/kmで実施"),
        (28, 7, "週末LSDロング走 20km", 20.1, 336, 150, 166, 174, 254, 9.1, 9.3, 4.1, 0.2, 178, [920, 3520, 2120, 190, 0], "long", "15km以降で心拍ドリフトと上下動上昇"),
        (25, 6, "有酸素ベース 9km", 9.0, 342, 142, 152, 175, 251, 8.9, 9.0, 2.8, 0.0, 72, [740, 2180, 158, 0, 0], "easy", "低心拍を維持できた"),
        (23, 18, "クルーズインターバル 2km×3", 11.2, 280, 169, 179, 182, 228, 8.1, 8.7, 3.7, 0.9, 138, [340, 560, 720, 1420, 96], "tempo", "設定4:30/km前後を楽に維持"),
        (21, 7, "ハーフ相当ロング走 18km", 18.0, 316, 157, 171, 177, 244, 8.7, 9.1, 4.0, 0.3, 168, [480, 2260, 2410, 538, 0], "long", "中強度（Z3）滞在が長め"),
        (19, 6, "回復ジョグ 6km", 6.0, 362, 135, 144, 171, 263, 9.4, 9.0, 2.1, 0.0, 46, [1120, 1050, 0, 0, 0], "easy", "ピッチ意識で脚さばき良好"),
        (17, 19, "トラック 1km×6 インターバル", 10.5, 279, 168, 186, 186, 218, 7.8, 8.8, 4.0, 2.7, 166, [440, 620, 480, 780, 610], "interval", "ピッチ192spmまで上げてキレ良好"),
        (14, 7, "マラソンプランロング 24km", 24.2, 328, 153, 170, 175, 250, 8.9, 9.2, 4.4, 0.3, 206, [760, 3840, 2940, 398, 0], "long", "18km以降で接地時間が+11ms延長"),
        (12, 6, "繋ぎイージー 8.5km", 8.5, 344, 143, 154, 174, 252, 9.0, 9.1, 2.7, 0.0, 69, [690, 2040, 194, 0, 0], "easy", "前日のロング後のほぐし"),
        (10, 18, "変化走 12km（Mペース混ぜ）", 12.1, 296, 162, 176, 180, 234, 8.3, 8.8, 3.8, 0.7, 144, [310, 1020, 1340, 912, 0], "prog", "Mペース区間のエコノミー改善"),
        (8, 6, "早朝イージー 10km（やや速め）", 10.0, 326, 153, 163, 174, 249, 8.9, 9.1, 3.2, 0.0, 98, [260, 1380, 1540, 80, 0], "easy", "ジョグのつもりがZ3に入ってしまった"),
        (6, 19, "LTテンポ走 8km", 8.2, 266, 172, 181, 185, 219, 7.7, 8.5, 3.7, 1.2, 134, [240, 320, 410, 1110, 102], "tempo", "過去最高の有酸素効率"),
        (4, 6, "低心拍ベースラン 9km", 9.0, 346, 139, 149, 176, 247, 8.7, 8.8, 2.7, 0.0, 66, [920, 2140, 54, 0, 0], "easy", "ピッチ176維持・上下動比8.7%へ改善"),
        (2, 18, "1km×5 変化走インターバル", 10.0, 281, 167, 185, 186, 217, 7.7, 8.7, 3.9, 2.5, 162, [420, 630, 510, 730, 520], "interval", "接地時間200ms切り区間あり"),
        (1, 6, "リカバリージョグ 5km", 5.2, 364, 132, 141, 172, 260, 9.3, 8.9, 1.9, 0.0, 39, [1180, 712, 0, 0, 0], "easy", "脚の重さあり、軽めに終了"),
        (0, 7, "週末ロング走 22km", 22.0, 324, 154, 171, 175, 248, 8.9, 9.2, 4.3, 0.4, 192, [640, 3360, 2680, 448, 0], "long", "16km以降でややピッチ低下と心拍上昇"),
    ]

    activities: list[Activity] = []
    for idx, row in enumerate(specs, start=1):
        (
            days_ago,
            hour,
            name,
            dist_km,
            pace_sec,
            avg_hr,
            max_hr,
            cad,
            gct,
            vr,
            vo,
            aero_te,
            ana_te,
            load,
            zones,
            pattern,
            notes,
        ) = row

        dt = (now - timedelta(days=days_ago)).replace(hour=hour, minute=20)
        is_interval = pattern == "interval"
        is_long = pattern == "long"
        prog = 24.0 if pattern == "prog" else 0.0
        drift = 11.0 if is_long else (6.0 if pattern == "easy" else 5.0)
        late_gct = 11.5 if is_long else (4.0 if pattern == "easy" else 2.5)
        late_vr = 0.55 if is_long else 0.15

        splits = _build_splits(
            num_km=dist_km,
            base_pace=float(pace_sec),
            base_hr=avg_hr,
            base_cadence=float(cad),
            base_gct=float(gct),
            base_vr=float(vr),
            base_vo=float(vo),
            drift_hr_total=drift,
            late_gct_rise=late_gct,
            late_vr_rise=late_vr,
            progression_drop=prog,
            interval_pattern=is_interval,
            balance_left=51.4 if is_long else 50.6,
        )
        total_dur = round(sum(s.duration_sec for s in splits), 1)
        avg_pace = round(total_dur / dist_km, 1)
        speed_m_per_min = 1000.0 / (avg_pace / 60.0)
        stride = round(speed_m_per_min / cad, 3)

        activities.append(
            Activity(
                id=f"demo-{idx:03d}",
                source="demo",
                name=name,
                start_time=dt.isoformat(),
                activity_type="running",
                distance_km=dist_km,
                duration_sec=total_dur,
                avg_pace_sec_per_km=avg_pace,
                best_pace_sec_per_km=min(s.pace_sec_per_km for s in splits if s.pace_sec_per_km),
                avg_hr=avg_hr,
                max_hr=max_hr,
                cadence_spm=float(cad),
                max_cadence_spm=float(cad + (14 if is_interval else 7)),
                stride_length_m=stride,
                vertical_oscillation_cm=float(vo),
                vertical_ratio_pct=float(vr),
                gct_ms=float(gct),
                gct_balance_left_pct=51.4 if is_long else 50.6,
                aerobic_te=aero_te,
                anaerobic_te=ana_te,
                training_load=float(load),
                vo2max=53.0 if days_ago > 15 else 54.0,
                avg_power_w=round(275 + (350 - avg_pace) * 0.9, 0),
                elevation_gain_m=round(dist_km * 6.2, 1),
                calories=int(round(dist_km * 66)),
                hr_zones_sec=[float(z) for z in zones],
                splits=splits,
                notes=notes,
            )
        )

    activities.sort(key=lambda a: a.start_time, reverse=True)
    return activities
