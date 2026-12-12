"""Hybrid Specialized AI Running Coach (offline sports-science engine + Gemini/OpenAI API)."""

from __future__ import annotations

import math
from typing import Any

import requests

from .models import AISettings, Activity, RunnerProfile, format_pace, parse_duration_to_sec


GOAL_LABELS = {
    "full_marathon": "フルマラソン (42.195km)",
    "half_marathon": "ハーフマラソン (21.0975km)",
    "10k": "10kmレース",
    "5k": "5kmレース",
    "fitness": "体力向上・健康維持",
}


def _goal_pace_sec(profile: RunnerProfile) -> float:
    dist_km = {
        "full_marathon": 42.195,
        "half_marathon": 21.0975,
        "10k": 10.0,
        "5k": 5.0,
    }.get(profile.goal_race, 42.195)
    target_sec = parse_duration_to_sec(profile.goal_time)
    if not target_sec or target_sec < 600:
        return 300.0
    return max(160.0, min(540.0, target_sec / dist_km))


def _derive_training_paces(profile: RunnerProfile, analysis: dict[str, Any]) -> dict[str, str]:
    """Derive personalized E / M / T / I pace targets anchored to recent workouts & goal."""
    acts = analysis.get("activities") or []
    tempo_paces = [a["avg_pace_sec_per_km"] for a in acts if a.get("workout_type") == "LT閾値・テンポ走" and a.get("avg_pace_sec_per_km")]
    easy_paces = [a["avg_pace_sec_per_km"] for a in acts if "イージー" in (a.get("workout_type") or "") and a.get("avg_pace_sec_per_km")]

    goal_m_pace = _goal_pace_sec(profile)
    t_base = sum(tempo_paces) / len(tempo_paces) if tempo_paces else max(195.0, goal_m_pace - 24.0)
    e_base = sum(easy_paces) / len(easy_paces) if easy_paces else t_base + 72.0
    # Ensure easy pace isn't too fast if runner had Z3 creep
    if analysis.get("intensity_80_20", {}).get("moderate_pct", 0) > 25:
        e_base = max(e_base, t_base + 75.0)
    i_base = max(175.0, t_base - 24.0)

    return {
        "easy": f"{format_pace(e_base)}〜{format_pace(e_base + 18)}",
        "marathon": f"{format_pace(goal_m_pace - 3)}〜{format_pace(goal_m_pace + 5)}",
        "threshold": f"{format_pace(t_base - 4)}〜{format_pace(t_base + 5)}",
        "interval": f"{format_pace(i_base - 5)}〜{format_pace(i_base + 5)}",
    }


def build_telemetry_context(profile: RunnerProfile, analysis: dict[str, Any]) -> str:
    """Create a dense, exact Japanese telemetry summary for LLM prompts."""
    kpis = analysis.get("kpis") or {}
    dist80 = analysis.get("intensity_80_20") or {}
    acwr = analysis.get("load_acwr") or {}
    arch = analysis.get("archetype") or {}
    bio = analysis.get("biomechanics_summary") or {}
    acts = (analysis.get("activities") or [])[:12]

    lines = [
        f"【ランナープロフィール】名前:{profile.name}, 年齢:{profile.age}, 最大心拍:{profile.max_hr}bpm, 安静時心拍:{profile.resting_hr}bpm, LT心拍:{profile.lthr}bpm",
        f"【目標】{GOAL_LABELS.get(profile.goal_race, profile.goal_race)} / 目標タイム:{profile.goal_time} / 週間練習日数:{profile.weekly_days}日",
        f"【直近28日KPI】走行距離:{kpis.get('total_distance_28d_km')}km (週平均{kpis.get('weekly_avg_km')}km), 直近7日:{kpis.get('total_distance_7d_km')}km, 平均練習クオリティ:{kpis.get('avg_quality_score')}/100, 基準EF:{kpis.get('baseline_ef')}, VO2max:{kpis.get('vo2max')}",
        f"【バイオメカニクス平均】ピッチ:{kpis.get('avg_cadence_spm')}spm, 歩幅:{kpis.get('avg_stride_m')}m, 接地時間:{kpis.get('avg_gct_ms')}ms, 上下動比:{kpis.get('avg_vr_pct')}%, 上下動:{kpis.get('avg_vo_cm')}cm, 終盤GCT増加:{bio.get('avg_late_gct_rise_ms')}ms, 左右差平均:{bio.get('avg_balance_diff_pct')}%",
        f"【走法タイプ】{arch.get('label')} - {arch.get('description')}",
        f"【80/20強度配分】低強度(Z1-Z2):{dist80.get('low_pct')}%, 中強度(Z3):{dist80.get('moderate_pct')}%, 高強度(Z4-Z5):{dist80.get('high_pct')}% ({dist80.get('status')})",
        f"【負荷ACWR】ACWR:{acwr.get('acwr')} (7日負荷:{acwr.get('acute_7d')} / 4週平均:{acwr.get('chronic_weekly_28d')}) -> {acwr.get('zone')}",
        "【直近ワークアウト一覧】",
    ]
    for a in acts:
        lines.append(
            f"- {a['start_time'][:10]} | {a['name']} ({a['workout_type']}) | {a['distance_km']}km | ペース{a['pace_formatted']}/km | HR:{a.get('avg_hr')}bpm | ピッチ:{a.get('cadence_spm')}spm | 接地:{a.get('gct_ms')}ms | 上下動比:{a.get('vertical_ratio_pct')}% | ドリフト:{a.get('aerobic_decoupling_pct')}% | 質:{a['quality_score']}/100"
        )
    return "\n".join(lines)


def generate_coaching_report(profile: RunnerProfile, analysis: dict[str, Any]) -> dict[str, Any]:
    """Generate a structured, quantitative Japanese sports-science diagnosis report."""
    kpis = analysis.get("kpis") or {}
    dist80 = analysis.get("intensity_80_20") or {}
    acwr = analysis.get("load_acwr") or {}
    bio = analysis.get("biomechanics_summary") or {}
    zones = analysis.get("hr_zones_thresholds") or [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]]
    paces = _derive_training_paces(profile, analysis)

    avg_q = kpis.get("avg_quality_score") or 0.0
    vr = kpis.get("avg_vr_pct")
    gct = kpis.get("avg_gct_ms")
    cad = kpis.get("avg_cadence_spm")
    late_gct = bio.get("avg_late_gct_rise_ms")
    mod_pct = dist80.get("moderate_pct") or 0.0
    acwr_val = acwr.get("acwr") or 1.0

    # Headline
    if avg_q >= 82 and acwr_val <= 1.3:
        headline = f"総合クオリティ {avg_q:.0f}/100：有酸素基盤とフォームの土台が非常に安定しています"
    elif mod_pct > 25:
        headline = f"総合クオリティ {avg_q:.0f}/100：Z3グレーゾーンの整理とフォーム後半耐性で一段上の走力へ"
    else:
        headline = f"総合クオリティ {avg_q:.0f}/100：計画的な負荷管理のもとでエコノミーを伸ばせる局面です"

    # Strengths
    strengths: list[str] = []
    radar = sorted(analysis.get("radar_scores") or [], key=lambda r: r["score"], reverse=True)
    for item in radar[:2]:
        strengths.append(f"「{item['axis']}」スコアが {item['score']:.0f}/100 と高水準です。")
    if kpis.get("baseline_ef"):
        strengths.append(f"基準有酸素効率（EF）は {kpis['baseline_ef']:.3f}、週間平均走行距離 {kpis.get('weekly_avg_km', 0):.1f}km を安定して継続できています。")

    # Priority issues
    issues: list[dict[str, str]] = []
    if mod_pct > 24.0:
        issues.append(
            {
                "title": "イージー走の中強度化（Z3グレーゾーン偏重）",
                "evidence": f"直近28日の中強度（Z3）比率が {mod_pct:.1f}%（理想は15%以下）",
                "action": f"繋ぎ・ベースランの上限心拍を {zones[1][1]}bpm（Z2上限）に厳守し、設定ペースを {paces['easy']}/km に落とすことで、ポイント練習の質と疲労回復を両立できます。",
            }
        )
    if vr is not None and vr >= 8.6:
        issues.append(
            {
                "title": "上下動比（エネルギーロス）の低減",
                "evidence": f"平均上下動比 {vr:.2f}%（Garmin優良ライン 7.8〜8.4%）",
                "action": "着地時に上へ跳ね上げる動きを抑え、ピッチを+3〜4spm高めて真下着地を意識することで、同じ心拍でも約3〜5秒/kmの省エネ余地があります。",
            }
        )
    if late_gct is not None and late_gct >= 5.0:
        issues.append(
            {
                "title": "ロング走終盤のフォーム沈み込み（接地時間延長）",
                "evidence": f"後半ラスト25%で接地時間が平均 +{late_gct:.1f}ms 延長",
                "action": "ロング走後半に臀筋・ハムストリングス疲労で接地が長くなっています。ロング走直後の流し（100m×3）と後半の炭水化物補給を取り入れましょう。",
            }
        )
    if gct is not None and gct >= 252 and len(issues) < 3:
        issues.append(
            {
                "title": "接地時間（GCT）の短縮によるバネ活用",
                "evidence": f"平均接地時間 {gct:.0f}ms（目標 235〜242ms）",
                "action": "アンクルホップ等の反発ドリルを練習前に導入し、ブレーキの少ないフォア〜ミッドフット真下着地へ導きます。",
            }
        )
    if acwr_val > 1.35:
        issues.insert(
            0,
            {
                "title": "急性負荷の上昇（ACWR警戒）",
                "evidence": f"ACWR = {acwr_val:.2f}（最適範囲 0.80〜1.30 を超過）",
                "action": "今週は総距離を15〜20%抑え、強度をZ1-Z2中心にして回復を優先してください。",
            },
        )
    if not issues:
        issues.append(
            {
                "title": "さらなるレースペースの安定化",
                "evidence": f"現在の平均ピッチ {cad or '--'}spm / 接地 {gct or '--'}ms は良好水準",
                "action": "現在の80/20配分とACWRを維持しつつ、閾値走の継続距離を少しずつ延長していきましょう。",
            }
        )

    exec_summary = (
        f"直近28日間で{kpis.get('runs_28d', 0)}回・計{kpis.get('total_distance_28d_km', 0):.1f}kmを走行。"
        f"走法タイプは「{(analysis.get('archetype') or {}).get('label', 'バランス型')}」、"
        f"ACWRは{acwr_val:.2f}（{acwr.get('zone', '')}）です。"
        f"{issues[0]['title']}に優先して取り組むことで、{GOAL_LABELS.get(profile.goal_race, '目標レース')}のタイム更新に直結します。"
    )

    return {
        "headline": headline,
        "executive_summary": exec_summary,
        "strengths": strengths,
        "priority_issues": issues[:3],
        "target_paces": paces,
        "hr_guidance": {
            "easy_max_bpm": zones[1][1],
            "threshold_range_bpm": f"{zones[3][0]}〜{zones[3][1]}",
            "interval_min_bpm": zones[4][0],
        },
        "form_cues": [
            f"イージー走ピッチ目安: {round((cad or 175) + 2)}spm 前後で小刻み・低上下動を意識",
            f"目標上下動比: {max(7.6, round((vr or 8.8) - 0.5, 1))}% 以下（頭の位置を水平に保つ）",
            "腕振りは前へ振るより『肘を後ろへコンパクトに引く』意識で骨盤回旋を引き出す",
        ],
        "recommended_drills": analysis.get("drills") or [],
    }


def generate_weekly_plan(
    profile: RunnerProfile,
    analysis: dict[str, Any],
    options: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Generate an adaptive 7-day training plan tailored to ACWR, 80/20 & biomechanics."""
    opts = options or {}
    weekly_days = int(opts.get("weekly_days") or profile.weekly_days or 4)
    weekly_days = max(2, min(7, weekly_days))
    long_day = str(opts.get("preferred_long_run_day") or profile.preferred_long_run_day or "日")
    focus_theme = str(opts.get("focus") or "balanced")

    acwr_val = (analysis.get("load_acwr") or {}).get("acwr") or 1.0
    weekly_km = max(20.0, float((analysis.get("kpis") or {}).get("weekly_avg_km") or 35.0))
    paces = _derive_training_paces(profile, analysis)
    zones = analysis.get("hr_zones_thresholds") or [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]]
    drills = analysis.get("drills") or []
    primary_drill = drills[0]["title"] if drills else "アンクルホップ＆流し"

    # Scale volume if ACWR > 1.35 (protective recovery week)
    recovery_week = acwr_val > 1.35
    scale = 0.80 if recovery_week else 1.05
    target_km = round(weekly_km * scale, 1)

    days_order = ["月", "火", "水", "木", "金", "土", "日"]
    if long_day not in days_order:
        long_day = "日"
    long_idx = days_order.index(long_day)

    # Choose workout day indices evenly around long_idx
    if weekly_days == 2:
        run_indices = sorted({long_idx, (long_idx + 3) % 7})
    elif weekly_days == 3:
        run_indices = sorted({long_idx, (long_idx + 2) % 7, (long_idx + 4) % 7})
    elif weekly_days == 4:
        run_indices = sorted({long_idx, (long_idx + 2) % 7, (long_idx + 4) % 7, (long_idx + 6) % 7})
    elif weekly_days == 5:
        run_indices = sorted({long_idx, (long_idx + 1) % 7, (long_idx + 2) % 7, (long_idx + 4) % 7, (long_idx + 6) % 7})
    elif weekly_days == 6:
        rest_idx = (long_idx + 1) % 7
        run_indices = [i for i in range(7) if i != rest_idx]
    else:
        run_indices = list(range(7))

    # Assign session roles
    other_days = [i for i in run_indices if i != long_idx]
    quality_day_1 = other_days[len(other_days) // 2] if other_days else None
    quality_day_2 = other_days[0] if (len(other_days) >= 3 and not recovery_week and focus_theme != "recovery") else None

    long_km = round(max(12.0, min(30.0, target_km * 0.36)), 1)
    q1_km = round(max(7.0, min(14.0, target_km * 0.22)), 1)
    q2_km = round(max(6.0, min(12.0, target_km * 0.18)), 1)
    easy_count = max(1, len(run_indices) - 1 - (1 if quality_day_1 is not None else 0) - (1 if quality_day_2 is not None else 0))
    rem_km = max(5.0, target_km - long_km - (q1_km if quality_day_1 is not None else 0) - (q2_km if quality_day_2 is not None else 0))
    easy_km = round(max(5.0, rem_km / easy_count), 1)

    plan_days: list[dict[str, Any]] = []
    for i, day_name in enumerate(days_order):
        if i not in run_indices:
            plan_days.append(
                {
                    "day": day_name,
                    "title": "完全休養 & モビリティ",
                    "type": "休養",
                    "distance_km": 0,
                    "target_pace": "-",
                    "target_hr_bpm": "-",
                    "form_focus": "股関節ストレッチ・カーフほぐし・睡眠確保",
                    "reason": "超回復を促し、次回のポイント練習やロング走での接地効率を維持するため。",
                }
            )
            continue

        if i == long_idx:
            plan_days.append(
                {
                    "day": day_name,
                    "title": f"有酸素ロング走 {long_km:.0f}km" + ("（後半ビルドアップ控えめ）" if recovery_week else " + 流し3本"),
                    "type": "ロング走",
                    "distance_km": long_km,
                    "target_pace": paces["easy"],
                    "target_hr_bpm": f"{zones[1][0]}〜{zones[2][0]} bpm (Z2〜Z3前半)",
                    "form_focus": "15km以降のピッチ維持（-3spm以上落とさない）＋終了後に100m流し3本でフォーム再覚醒",
                    "reason": "終盤の接地時間延長を抑えつつ、マラソンの脂質代謝と毛細血管密度を高めます。",
                }
            )
        elif i == quality_day_1:
            if recovery_week or focus_theme == "recovery":
                plan_days.append(
                    {
                        "day": day_name,
                        "title": f"有酸素テンポ（ファルトレク軽め）{q1_km:.0f}km",
                        "type": "調整走",
                        "distance_km": q1_km,
                        "target_pace": paces["marathon"],
                        "target_hr_bpm": f"{zones[2][0]}〜{zones[2][1]} bpm (Z3)",
                        "form_focus": f"練習前ドリル: {primary_drill}",
                        "reason": f"ACWR({acwr_val:.2f})が高めのため、高強度インターバルを避けて安全な有酸素刺激に調整しました。",
                    }
                )
            elif focus_theme == "speed":
                plan_days.append(
                    {
                        "day": day_name,
                        "title": f"1000m × 5 インターバル（計 {q1_km:.0f}km）",
                        "type": "VO2maxインターバル",
                        "distance_km": q1_km,
                        "target_pace": f"疾走 {paces['interval']}",
                        "target_hr_bpm": f"{zones[3][1]}〜{zones[4][1]} bpm (Z4-Z5)",
                        "form_focus": f"接地時間215ms以下・ピッチ184spm+を意識 / 練習前: {primary_drill}",
                        "reason": "VO2max引き上げと同時に、速い接地反発と神経系の回転スピードを強化します。",
                    }
                )
            else:
                plan_days.append(
                    {
                        "day": day_name,
                        "title": f"LT閾値クルーズ 2km×3（計 {q1_km:.0f}km）",
                        "type": "LT閾値・テンポ走",
                        "distance_km": q1_km,
                        "target_pace": f"閾値区間 {paces['threshold']}（繋ぎジョグ60秒）",
                        "target_hr_bpm": f"{zones[3][0]}〜{zones[3][1]} bpm (Z4)",
                        "form_focus": f"上下動比8.0%以下を意識して真下接地 / 練習前: {primary_drill}",
                        "reason": "乳酸性作業閾値（LT）を引き上げ、目標レースペースの余裕度を直接改善します。",
                    }
                )
        elif i == quality_day_2:
            plan_days.append(
                {
                    "day": day_name,
                    "title": f"ビルドアップ走 {q2_km:.0f}km（E→Mペース）",
                    "type": "ビルドアップ走",
                    "distance_km": q2_km,
                    "target_pace": f"前半 {paces['easy']} → ラスト3km {paces['marathon']}",
                    "target_hr_bpm": f"{zones[1][0]}→{zones[3][0]} bpm",
                    "form_focus": "後半ペースアップ時にストライドを無理に伸ばさずピッチ+4spmで加速",
                    "reason": "疲労状態からレースペースへ切り替える脚と、後半のバイオメカニクス安定性を養います。",
                }
            )
        else:
            plan_days.append(
                {
                    "day": day_name,
                    "title": f"低心拍イージーラン {easy_km:.0f}km",
                    "type": "イージー（有酸素ベース）",
                    "distance_km": easy_km,
                    "target_pace": paces["easy"],
                    "target_hr_bpm": f"{zones[1][1]} bpm以下 (Z1-Z2厳守)",
                    "form_focus": "176〜180spmの小刻みリズム・上下動を抑えた脱力フォーム",
                    "reason": "80/20の低強度比率を確保し、前回の練習からの回復を妨げずに有酸素容量を増やします。",
                }
            )

    planned_total = round(sum(d["distance_km"] for d in plan_days), 1)
    return {
        "summary": (
            f"週間目標 {planned_total:.1f}km（週{weekly_days}日走）"
            + (" ※ACWR上昇中のため回復重視ボリュームに自動調整済み" if recovery_week else " ・80/20配分最適化プラン")
        ),
        "acwr_adjusted": recovery_week,
        "planned_total_km": planned_total,
        "days": plan_days,
    }


def _builtin_chat_reply(message: str, profile: RunnerProfile, analysis: dict[str, Any]) -> str:
    """Rich, metric-grounded offline Japanese sports-science coaching reply."""
    text = message.lower()
    kpis = analysis.get("kpis") or {}
    dist80 = analysis.get("intensity_80_20") or {}
    acwr = analysis.get("load_acwr") or {}
    bio = analysis.get("biomechanics_summary") or {}
    acts = analysis.get("activities") or []
    latest = acts[0] if acts else None
    paces = _derive_training_paces(profile, analysis)
    zones = analysis.get("hr_zones_thresholds") or [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]]

    # Detect specific workout mention or latest workout query
    if any(k in text for k in ("最新", "直近", "前回", "昨日", "今日", "この練習", "ワークアウト")):
        if not latest:
            return "まだ分析できるワークアウトがありません。Garmin Connectから同期するかCSV/手動で1件登録してください。"
        highlights = "\n".join(f"- **良い点**: {h}" for h in latest.get("highlights", [])) or "- 全体として安定したセッションでした。"
        warnings = "\n".join(f"- **改善ポイント**: {w}" for w in latest.get("warnings", [])) or "- 目立ったフォーム・心拍の崩れは見られません。"
        return (
            f"### 直近ワークアウト分析: {latest['name']}（{latest['start_time'][:10]}）\n"
            f"- **分類 / クオリティ**: {latest['workout_type']} ・ **{latest['quality_score']:.0f}/100点**\n"
            f"- **距離 / ペース / 心拍**: {latest['distance_km']:.1f}km / {latest['pace_formatted']}/km / 平均{latest.get('avg_hr') or '--'}bpm\n"
            f"- **ランニングダイナミクス**: ピッチ {latest.get('cadence_spm') or '--'}spm ・ 接地時間 {latest.get('gct_ms') or '--'}ms ・ 上下動比 {latest.get('vertical_ratio_pct') or '--'}%\n\n"
            f"{highlights}\n{warnings}\n\n"
            f"**次回の推奨アクション**: 翌日は心拍 **{zones[1][1]}bpm以下**（{paces['easy']}/km）の軽いイージー走または休養で回復させてから次のポイント練習に入りましょう。"
        )

    if any(k in text for k in ("ピッチ", "歩幅", "ストライド", "接地", "上下動", "フォーム", "バランス")):
        cad = kpis.get("avg_cadence_spm")
        gct = kpis.get("avg_gct_ms")
        vr = kpis.get("avg_vr_pct")
        stride = kpis.get("avg_stride_m")
        late_gct = bio.get("avg_late_gct_rise_ms")
        drills = analysis.get("drills") or []
        drill_txt = f"おすすめドリルは **「{drills[0]['title']}」**（{drills[0]['frequency']}）です。{drills[0]['how_to']}" if drills else ""
        return (
            f"### バイオメカニクス＆フォーム診断\n"
            f"あなたの直近28日平均は **ピッチ {cad or '--'}spm / 歩幅 {stride or '--'}m / 接地時間 {gct or '--'}ms / 上下動比 {vr or '--'}%** です。\n\n"
            f"- **走法特性**: {(analysis.get('archetype') or {}).get('label')} — {(analysis.get('archetype') or {}).get('description')}\n"
            + (f"- **上下動比の見解**: {vr:.2f}%は" + ("やや上方向への跳ねが多めです。頭の高さを一定に保ち、ピッチを+3spm上げると8.2%前後まで改善できます。\n" if vr >= 8.6 else "優秀な推進効率です。\n") if vr else "")
            + (f"- **接地時間と後半耐性**: 平均{gct:.0f}ms、終盤ラスト25%で {late_gct:+.1f}ms 変化しています。" + ("後半のフォーム沈み込みを抑えるため、Eラン後に100m流しを3本入れるのが有効です。\n" if (late_gct or 0) >= 5 else "終盤まで安定した接地を維持できています。\n") if gct else "")
            + f"\n{drill_txt}"
        )

    if any(k in text for k in ("心拍", "ドリフト", "ゾーン", "グレー", "ペース", "80/20", "eペース", "閾値")):
        return (
            f"### 心拍ゾーン＆ペース配分アドバイス\n"
            f"- **直近28日の強度配分**: 低強度(Z1-Z2) **{dist80.get('low_pct')}%** / 中強度(Z3) **{dist80.get('moderate_pct')}%** / 高強度(Z4-Z5) **{dist80.get('high_pct')}%**\n"
            f"- **診断**: {dist80.get('recommendation')}\n\n"
            f"#### あなた専用の基準ペース＆心拍ガイド\n"
            f"- **イージー / ベース走**: **{paces['easy']}/km**（心拍 **{zones[1][1]}bpm以下** を厳守）\n"
            f"- **マラソンペース (M)**: **{paces['marathon']}/km**（心拍 {zones[2][0]}〜{zones[2][1]}bpm）\n"
            f"- **LT閾値 / テンポ走**: **{paces['threshold']}/km**（心拍 {zones[3][0]}〜{zones[3][1]}bpm）\n"
            f"- **インターバル (VO2max)**: **{paces['interval']}/km**（心拍 {zones[4][0]}bpm以上）\n\n"
            f"平均心拍ドリフト（Pa:Hr）は **{kpis.get('avg_decoupling_pct') or '--'}%** です。"
            + ("5%を超えている日は水分補給と前半の入りを5〜10秒/km抑えることで後半の失速を防げます。" if (kpis.get("avg_decoupling_pct") or 0) > 5 else "有酸素の土台は順調に仕上がっています。")
        )

    if any(k in text for k in ("疲労", "怪我", "故障", "負荷", "acwr", "休養", "痛い", "重い")):
        return (
            f"### トレーニング負荷（ACWR）＆コンディショニング診断\n"
            f"- **現在のACWR**: **{acwr.get('acwr')}**（7日急性負荷 {acwr.get('acute_7d')} / 4週平均 {acwr.get('chronic_weekly_28d')}）→ **{acwr.get('zone')}**\n"
            f"- **コメント**: {acwr.get('advice')}\n\n"
            f"脚の重さや違和感がある場合は、次の2〜3日を完全休養または30分以内のリカバリージョグ（心拍{zones[0][1] + 8}bpm以下）に切り替え、接地バランス（現在左右差 ±{bio.get('avg_balance_diff_pct') or '--'}%）の偏りが悪化していないか確認しましょう。"
        )

    if any(k in text for k in ("次", "メニュー", "プラン", "明日", "今週", "練習", "おすすめ")):
        plan = generate_weekly_plan(profile, analysis)
        next_key = next((d for d in plan["days"] if d["type"] in ("LT閾値・テンポ走", "VO2maxインターバル", "調整走", "ロング走")), plan["days"][0])
        return (
            f"### 次の練習提案＆今週の方向性\n"
            f"- **現在の状態**: 練習クオリティ平均 {kpis.get('avg_quality_score')}/100 ・ ACWR {acwr.get('acwr')}（{acwr.get('zone')}）\n"
            f"- **直近の重点ポイント練習案**: **{next_key['title']}**\n"
            f"  - 設定ペース: {next_key['target_pace']} / 心拍目安: {next_key['target_hr_bpm']}\n"
            f"  - フォーム意識: {next_key['form_focus']}\n"
            f"  - 狙い: {next_key['reason']}\n\n"
            f"繋ぎのジョグは **{paces['easy']}/km（{zones[1][1]}bpm以下）** でしっかり落とし、メリハリをつけるのが最短でタイムを伸ばす鍵です。"
        )

    # General comprehensive coaching summary
    report = generate_coaching_report(profile, analysis)
    top_issue = report["priority_issues"][0]
    return (
        f"### 総合コーチングアドバイス\n"
        f"{report['executive_summary']}\n\n"
        f"- **あなたの強み**: {report['strengths'][0] if report['strengths'] else '継続的なトレーニング習慣'}\n"
        f"- **最優先の改善テーマ**: **{top_issue['title']}**（{top_issue['evidence']}）\n"
        f"  - 具体策: {top_issue['action']}\n\n"
        f"「最新の練習を詳しく」「上下動比と接地時間を改善したい」「今週のおすすめ練習は？」のように具体的に聞いていただければ、Garmin指標をもとに深掘りします！"
    )


def _call_gemini(
    message: str,
    history: list[dict[str, str]],
    telemetry: str,
    settings: AISettings,
) -> str:
    model = settings.gemini_model or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    system_prompt = (
        "あなたは世界トップクラスのマラソン・ランニング専門の運動生理学者およびバイオメカニクスコーチです。"
        "以下のユーザーのGarmin実測データに基づき、根拠ある定量的で実践的な日本語のコーチングを行ってください。"
        "必ず具体的な数値（ペース、心拍、ピッチ、接地時間、上下動比、ACWR、80/20配分など）を引用し、明日から実行できる具体的な練習とフォームのキューを提示してください。\n\n"
        + telemetry
    )

    contents: list[dict[str, Any]] = []
    for item in history[-8:]:
        role = "model" if item.get("role") == "assistant" else "user"
        contents.append({"role": role, "parts": [{"text": item.get("content", "")}]})
    contents.append({"role": "user", "parts": [{"text": message}]})

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": 1200},
    }
    resp = requests.post(
        url,
        headers={"Content-Type": "application/json", "x-goog-api-key": settings.gemini_api_key},
        json=payload,
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    candidates = data.get("candidates") or []
    parts = (((candidates[0] if candidates else {}).get("content") or {}).get("parts") or [])
    reply = "".join(p.get("text", "") for p in parts).strip()
    if not reply:
        raise ValueError("Gemini APIから空の応答が返りました。")
    return reply


def _call_openai(
    message: str,
    history: list[dict[str, str]],
    telemetry: str,
    settings: AISettings,
) -> str:
    model = settings.openai_model or "gpt-4o-mini"
    system_prompt = (
        "あなたは世界トップクラスのマラソン・ランニング専門の運動生理学者およびバイオメカニクスコーチです。"
        "以下のユーザーのGarmin実測データに基づき、根拠ある定量的で実践的な日本語のコーチングを行ってください。\n\n"
        + telemetry
    )
    messages = [{"role": "system", "content": system_prompt}]
    for item in history[-8:]:
        role = "assistant" if item.get("role") == "assistant" else "user"
        messages.append({"role": role, "content": item.get("content", "")})
    messages.append({"role": "user", "content": message})

    resp = requests.post(
        "https://api.openai.com/v1/chat/completions",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {settings.openai_api_key}"},
        json={"model": model, "messages": messages, "temperature": 0.4, "max_tokens": 1200},
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    choices = data.get("choices") or []
    reply = (((choices[0] if choices else {}).get("message") or {}).get("content") or "").strip()
    if not reply:
        raise ValueError("OpenAI APIから空の応答が返りました。")
    return reply


def chat_with_coach(
    message: str,
    history: list[dict[str, str]],
    profile: RunnerProfile,
    analysis: dict[str, Any],
    settings: AISettings,
) -> dict[str, Any]:
    """Answer user coaching question using external LLM if configured, else builtin engine."""
    telemetry = build_telemetry_context(profile, analysis)
    provider = settings.provider

    if provider == "gemini" and settings.gemini_api_key:
        try:
            reply = _call_gemini(message, history, telemetry, settings)
            return {"reply": reply, "engine": f"Gemini ({settings.gemini_model})", "fallback": False}
        except Exception as exc:
            fallback_reply = _builtin_chat_reply(message, profile, analysis)
            return {
                "reply": f"> ⚠ Gemini API呼び出しに失敗したため内蔵専門AIで応答しました（{exc}）\n\n{fallback_reply}",
                "engine": "内蔵専門AI（フォールバック）",
                "fallback": True,
            }

    if provider == "openai" and settings.openai_api_key:
        try:
            reply = _call_openai(message, history, telemetry, settings)
            return {"reply": reply, "engine": f"OpenAI ({settings.openai_model})", "fallback": False}
        except Exception as exc:
            fallback_reply = _builtin_chat_reply(message, profile, analysis)
            return {
                "reply": f"> ⚠ OpenAI API呼び出しに失敗したため内蔵専門AIで応答しました（{exc}）\n\n{fallback_reply}",
                "engine": "内蔵専門AI（フォールバック）",
                "fallback": True,
            }

    reply = _builtin_chat_reply(message, profile, analysis)
    return {"reply": reply, "engine": "内蔵専門スポーツ科学AI", "fallback": False}


def test_llm_connection(settings: AISettings) -> dict[str, Any]:
    """Verify configured Gemini or OpenAI API key with a minimal request."""
    if settings.provider == "gemini":
        if not settings.gemini_api_key:
            return {"status": "error", "message": "Gemini APIキーが設定されていません。"}
        try:
            reply = _call_gemini("「接続テストOK」とだけ短く返答してください。", [], "接続確認", settings)
            return {"status": "ok", "message": f"Gemini接続成功: {reply[:80]}"}
        except Exception as exc:
            return {"status": "error", "message": f"Gemini接続エラー: {exc}"}
    if settings.provider == "openai":
        if not settings.openai_api_key:
            return {"status": "error", "message": "OpenAI APIキーが設定されていません。"}
        try:
            reply = _call_openai("「接続テストOK」とだけ短く返答してください。", [], "接続確認", settings)
            return {"status": "ok", "message": f"OpenAI接続成功: {reply[:80]}"}
        except Exception as exc:
            return {"status": "error", "message": f"OpenAI接続エラー: {exc}"}
    return {"status": "ok", "message": "内蔵専門スポーツ科学AIが選択されています（APIキー不要）。"}
