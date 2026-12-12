"""Comprehensive tests for Garmin Run Lab AI backend modules."""

from __future__ import annotations

import json
import unittest

from backend import ai_coach, analyzer, garmin_client
from backend.models import (
    AISettings,
    Activity,
    RunnerProfile,
    normalize_cadence,
    normalize_stride_length,
    normalize_vertical_oscillation,
)
from backend.sample_data import generate_demo_activities


class TestModelsAndNormalization(unittest.TestCase):
    def test_unit_normalization(self) -> None:
        # Half cadence (single-foot rpm) -> full spm
        self.assertEqual(normalize_cadence(88.5), 177.0)
        self.assertEqual(normalize_cadence(182), 182.0)
        self.assertIsNone(normalize_cadence("--"))

        # Stride length cm -> m
        self.assertEqual(normalize_stride_length(118.0), 1.18)
        self.assertEqual(normalize_stride_length(1.15), 1.15)

        # Vertical oscillation mm -> cm
        self.assertEqual(normalize_vertical_oscillation(86.0), 8.6)
        self.assertEqual(normalize_vertical_oscillation(8.7), 8.7)

    def test_api_key_masking(self) -> None:
        settings = AISettings(
            provider="gemini",
            gemini_api_key="AIzaSySecretKeyExample1234",
            openai_api_key="sk-proj-TestKey9876",
        )
        pub = settings.to_public_dict()
        self.assertNotIn("SecretKeyExample", json.dumps(pub))
        self.assertNotIn("TestKey", json.dumps(pub))
        self.assertTrue(pub["has_gemini_key"])
        self.assertEqual(pub["gemini_api_key_masked"], "AIza...1234")


class TestAnalyzerAndDemoData(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = RunnerProfile()
        self.demo = generate_demo_activities()

    def test_demo_portfolio_analysis(self) -> None:
        self.assertEqual(len(self.demo), 20)
        res = analyzer.analyze_portfolio(self.demo, self.profile, is_demo_mode=True)
        self.assertEqual(res["activity_count"], 20)
        self.assertEqual(len(res["radar_scores"]), 6)
        for act in res["activities"]:
            self.assertGreaterEqual(act["quality_score"], 0.0)
            self.assertLessEqual(act["quality_score"], 100.0)
            self.assertEqual(len(act["hr_zones_sec"]), 5)
            self.assertTrue(act["workout_type"])

        d80 = res["intensity_80_20"]
        self.assertAlmostEqual(d80["low_pct"] + d80["moderate_pct"] + d80["high_pct"], 100.0, delta=0.5)
        self.assertGreater(res["load_acwr"]["acwr"], 0.0)
        self.assertGreaterEqual(len(res["drills"]), 2)

    def test_edge_case_missing_dynamics_and_zero_splits(self) -> None:
        minimal = Activity.from_dict(
            {
                "id": "min-1",
                "source": "manual",
                "name": "シンプルジョグ",
                "start_time": "2026-12-10T07:00:00+09:00",
                "distance_km": 5.0,
                "duration_sec": 1750.0,
            }
        )
        res = analyzer.analyze_portfolio([minimal], self.profile, is_demo_mode=False)
        self.assertEqual(res["activity_count"], 1)
        q = res["activities"][0]["quality_score"]
        self.assertGreaterEqual(q, 0.0)
        self.assertLessEqual(q, 100.0)


class TestImporters(unittest.TestCase):
    def test_parse_japanese_and_english_csv(self) -> None:
        jp_csv = (
            "アクティビティタイプ,日付,タイトル,距離,タイム,平均心拍数,平均ピッチ,平均歩幅,平均上下動比,平均接地時間,平均ペース\n"
            "ランニング,2026-12-10 06:30:00,朝ラン,10.0,49:30,148,176,1.14,8.6,246,4:57\n"
        )
        acts_jp = garmin_client.parse_garmin_csv(jp_csv)
        self.assertEqual(len(acts_jp), 1)
        self.assertEqual(acts_jp[0].distance_km, 10.0)
        self.assertEqual(acts_jp[0].cadence_spm, 176.0)
        self.assertEqual(acts_jp[0].gct_ms, 246.0)

        en_csv = (
            "Activity Type,Date,Title,Distance,Time,Avg HR,Avg Run Cadence,Avg Stride Length,Avg Vertical Ratio,Avg Ground Contact Time,Avg Pace\n"
            "Running,2026-12-11 07:00:00,Tempo Run,8.5,38:15,168,91,118,7.9,224,4:30\n"
        )
        acts_en = garmin_client.parse_garmin_csv(en_csv)
        self.assertEqual(len(acts_en), 1)
        self.assertEqual(acts_en[0].cadence_spm, 182.0)  # doubled from half-cadence 91
        self.assertEqual(acts_en[0].stride_length_m, 1.18)  # cm -> m

    def test_parse_garmin_health_api_json(self) -> None:
        payload = {
            "activitySummary": [
                {
                    "summaryId": "health-99",
                    "activityType": "RUNNING",
                    "activityName": "Health API Run",
                    "startTimeInSeconds": 1765320000,
                    "distanceInMeters": 12000,
                    "durationInSeconds": 3600,
                    "averageHeartRateInBeatsPerMinute": 152,
                    "averageRunCadenceInStepsPerMinute": 178,
                    "avgVerticalRatio": 8.4,
                    "avgGroundContactTime": 240,
                }
            ]
        }
        acts = garmin_client.parse_garmin_json(payload)
        self.assertEqual(len(acts), 1)
        self.assertEqual(acts[0].distance_km, 12.0)
        self.assertEqual(acts[0].avg_hr, 152)


class TestAICoach(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = RunnerProfile()
        self.demo = generate_demo_activities()
        self.analysis = analyzer.analyze_portfolio(self.demo, self.profile, is_demo_mode=True)

    def test_report_plan_and_chat(self) -> None:
        report = ai_coach.generate_coaching_report(self.profile, self.analysis)
        self.assertIn("headline", report)
        self.assertGreaterEqual(len(report["priority_issues"]), 1)

        plan = ai_coach.generate_weekly_plan(self.profile, self.analysis, {"weekly_days": 4})
        self.assertEqual(len(plan["days"]), 7)
        run_days = [d for d in plan["days"] if d["type"] != "休養"]
        self.assertEqual(len(run_days), 4)

        # High ACWR triggers recovery adjustment
        high_acwr_analysis = {**self.analysis, "load_acwr": {"acwr": 1.62, "zone": "過負荷"}}
        rec_plan = ai_coach.generate_weekly_plan(self.profile, high_acwr_analysis, {"weekly_days": 4})
        self.assertTrue(rec_plan["acwr_adjusted"])

        settings = AISettings(provider="builtin")
        for prompt in (
            "直近の練習の質を評価して",
            "上下動比と接地時間を改善するには？",
            "心拍ゾーンと80/20配分は？",
            "今週のおすすめメニューは？",
        ):
            res = ai_coach.chat_with_coach(prompt, [], self.profile, self.analysis, settings)
            self.assertTrue(len(res["reply"]) > 50)
            self.assertEqual(res["engine"], "内蔵専門スポーツ科学AI")


if __name__ == "__main__":
    unittest.main()
