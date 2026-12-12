/** Client-side Sports Science Engine, Storage, Importers & Hybrid AI Coach for GitHub Pages */
import { formatPace } from "./charts.js";

const KEYS = {
  ACTIVITIES: "runlab_activities_v1",
  PROFILE: "runlab_profile_v1",
  SETTINGS: "runlab_settings_v1",
  CHAT: "runlab_chat_v1",
  USE_DEMO: "runlab_use_demo_v1",
};

const DEFAULT_PROFILE = {
  name: "ランナー",
  age: 33,
  max_hr: 188,
  resting_hr: 50,
  lthr: 170,
  goal_race: "full_marathon",
  goal_time: "3:30:00",
  weekly_days: 4,
  preferred_long_run_day: "日",
};

const DEFAULT_SETTINGS = {
  provider: "builtin",
  gemini_api_key: "",
  gemini_model: "gemini-2.5-flash",
  openai_api_key: "",
  openai_model: "gpt-4o-mini",
};

const GOAL_LABELS = {
  full_marathon: "フルマラソン (42.195km)",
  half_marathon: "ハーフマラソン (21.0975km)",
  "10k": "10kmレース",
  "5k": "5kmレース",
  fitness: "体力向上・健康維持",
};

function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors
  }
}

function toFloat(val, fallback = null) {
  if (val == null) return fallback;
  if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
  const t = String(val).trim();
  if (!t || ["-", "--", "N/A", "null", "None"].includes(t)) return fallback;
  const n = Number(t.replace(/,/g, "").replace(/%/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

function toInt(val, fallback = null) {
  const n = toFloat(val, null);
  return n != null ? Math.round(n) : fallback;
}

function normCadence(val) {
  let n = toFloat(val);
  if (n == null || n <= 0) return null;
  if (n < 120) n *= 2;
  return Math.round(n * 10) / 10;
}

function normStride(val) {
  let n = toFloat(val);
  if (n == null || n <= 0) return null;
  if (n > 3.5) n /= 100;
  return Math.round(n * 1000) / 1000;
}

function normVo(val) {
  let n = toFloat(val);
  if (n == null || n <= 0) return null;
  if (n > 250) n /= 100;
  else if (n > 25) n /= 10;
  return Math.round(n * 100) / 100;
}

function normVr(val) {
  let n = toFloat(val);
  if (n == null || n <= 0) return null;
  if (n > 30) n /= 10;
  return Math.round(n * 100) / 100;
}

function normGct(val) {
  let n = toFloat(val);
  if (n == null || n <= 0) return null;
  if (n < 10) n *= 1000;
  return Math.round(n * 10) / 10;
}

function normGctBal(val) {
  const s = typeof val === "string" ? val.replace(/[LRlr%\s]/g, "") : val;
  const n = toFloat(s);
  if (n == null || n <= 0 || n >= 100) return null;
  return Math.round(n * 10) / 10;
}

function speedToPace(speed) {
  const s = toFloat(speed);
  if (s == null || s <= 0.1) return null;
  const p = 1000 / s;
  return p > 1800 ? null : Math.round(p * 10) / 10;
}

function parseDurSec(val) {
  if (val == null) return null;
  if (typeof val === "number") return val >= 0 ? val : null;
  const t = String(val).trim();
  if (!t || t === "--" || t === "-") return null;
  if (!t.includes(":")) return toFloat(t);
  const parts = t.split(":").map(Number);
  if (parts.some((x) => !Number.isFinite(x))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parsePaceSec(val) {
  if (val == null) return null;
  if (typeof val === "number") return val >= 90 && val <= 1500 ? Math.round(val * 10) / 10 : null;
  const t = String(val).replace(/\/km|min\/km/g, "").trim();
  if (!t || t === "--") return null;
  const sec = t.includes(":") ? parseDurSec(t) : toFloat(t);
  return sec != null && sec >= 90 && sec <= 1500 ? Math.round(sec * 10) / 10 : null;
}

function formatDuration(sec) {
  if (sec == null || sec < 0) return "--:--";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function normIso(val) {
  if (!val) return new Date().toISOString();
  if (typeof val === "number") {
    const ms = val > 1e12 ? val : val * 1000;
    return new Date(ms).toISOString();
  }
  const d = new Date(String(val).replace(/\//g, "-"));
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function normalizeSplit(s, idx = 1) {
  const dist = toFloat(s.distance_km, 1.0) || 1.0;
  const dur = toFloat(s.duration_sec, 300.0) || 300.0;
  const pace = toFloat(s.pace_sec_per_km) ?? (dist > 0 && dur > 0 ? Math.round((dur / dist) * 10) / 10 : null);
  return {
    lap_index: toInt(s.lap_index, idx) || idx,
    distance_km: Math.round(dist * 1000) / 1000,
    duration_sec: Math.round(dur * 10) / 10,
    pace_sec_per_km: pace,
    avg_hr: toInt(s.avg_hr),
    max_hr: toInt(s.max_hr),
    cadence_spm: normCadence(s.cadence_spm),
    stride_length_m: normStride(s.stride_length_m),
    vertical_oscillation_cm: normVo(s.vertical_oscillation_cm),
    vertical_ratio_pct: normVr(s.vertical_ratio_pct),
    gct_ms: normGct(s.gct_ms),
    gct_balance_left_pct: normGctBal(s.gct_balance_left_pct),
    elevation_gain_m: toFloat(s.elevation_gain_m),
  };
}

function normalizeActivity(raw) {
  const dist = toFloat(raw.distance_km, 0) || 0;
  const dur = toFloat(raw.duration_sec, 0) || 0;
  let pace = parsePaceSec(raw.avg_pace_sec_per_km);
  if (pace == null && dist > 0.05 && dur > 0) pace = Math.round((dur / dist) * 10) / 10;
  const cad = normCadence(raw.cadence_spm);
  let stride = normStride(raw.stride_length_m);
  if (stride == null && pace && cad > 0) {
    stride = Math.round(((1000 / (pace / 60)) / cad) * 1000) / 1000;
  }
  const vo = normVo(raw.vertical_oscillation_cm);
  let vr = normVr(raw.vertical_ratio_pct);
  if (vr == null && vo != null && stride > 0) {
    vr = Math.round(((vo / (stride * 100)) * 100) * 100) / 100;
  }
  const zones = Array.isArray(raw.hr_zones_sec) ? raw.hr_zones_sec.slice(0, 5).map((z) => toFloat(z, 0) || 0) : [0, 0, 0, 0, 0];
  while (zones.length < 5) zones.push(0);
  const splits = Array.isArray(raw.splits) ? raw.splits.map((s, i) => normalizeSplit(s, i + 1)) : [];
  return {
    id: String(raw.id || `run-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
    source: String(raw.source || "manual"),
    name: String(raw.name || "ランニング"),
    start_time: normIso(raw.start_time),
    activity_type: String(raw.activity_type || "running"),
    distance_km: Math.round(dist * 1000) / 1000,
    duration_sec: Math.round(dur * 10) / 10,
    avg_pace_sec_per_km: pace,
    best_pace_sec_per_km: parsePaceSec(raw.best_pace_sec_per_km),
    avg_hr: toInt(raw.avg_hr),
    max_hr: toInt(raw.max_hr),
    cadence_spm: cad,
    max_cadence_spm: normCadence(raw.max_cadence_spm),
    stride_length_m: stride,
    vertical_oscillation_cm: vo,
    vertical_ratio_pct: vr,
    gct_ms: normGct(raw.gct_ms),
    gct_balance_left_pct: normGctBal(raw.gct_balance_left_pct),
    aerobic_te: toFloat(raw.aerobic_te),
    anaerobic_te: toFloat(raw.anaerobic_te),
    training_load: toFloat(raw.training_load),
    vo2max: toFloat(raw.vo2max),
    avg_power_w: toFloat(raw.avg_power_w),
    elevation_gain_m: toFloat(raw.elevation_gain_m),
    calories: toInt(raw.calories),
    hr_zones_sec: zones,
    splits,
    notes: String(raw.notes || ""),
  };
}

function buildDemoSplits(numKm, basePace, baseHr, baseCad, baseGct, baseVr, baseVo, opts = {}) {
  const { driftHr = 4, lateGct = 3, lateVr = 0.2, progDrop = 0, interval = false, bal = 50.6 } = opts;
  const full = Math.floor(numKm);
  const rem = Math.round((numKm - full) * 1000) / 1000;
  const totalLaps = full + (rem >= 0.08 ? 1 : 0);
  const splits = [];
  for (let i = 1; i <= totalLaps; i++) {
    const lapDist = i <= full ? 1.0 : rem;
    const frac = (i - 1) / Math.max(1, totalLaps - 1);
    let pace, hr, cad, gct, vr;
    if (interval) {
      if (i <= 2 || i >= totalLaps - 1) {
        pace = basePace + 55; hr = baseHr - 18; cad = baseCad - 8; gct = baseGct + 24; vr = baseVr + 0.8;
      } else if (i % 2 === 1) {
        pace = basePace - 28 + i * 0.6; hr = baseHr + 10 + Math.floor(i * 0.8); cad = baseCad + 8; gct = baseGct - 18; vr = baseVr - 0.6;
      } else {
        pace = basePace + 65; hr = baseHr - 12; cad = baseCad - 12; gct = baseGct + 28; vr = baseVr + 0.9;
      }
    } else {
      pace = basePace - progDrop * frac + Math.sin(i * 1.3) * 3.5;
      hr = Math.round(baseHr - driftHr * 0.35 + driftHr * frac + progDrop * 0.16 * frac);
      const fat = Math.max(0, (frac - 0.65) / 0.35);
      cad = baseCad - 2.5 * fat + 0.08 * progDrop * frac;
      gct = baseGct + lateGct * fat - 0.12 * progDrop * frac;
      vr = baseVr + lateVr * fat - 0.008 * progDrop * frac;
    }
    const stride = Math.round(((1000 / (pace / 60)) / cad) * 1000) / 1000;
    const vo = Math.round((baseVo + (vr - baseVr) * 0.65) * 100) / 100;
    splits.push({
      lap_index: i,
      distance_km: lapDist,
      duration_sec: Math.round(pace * lapDist * 10) / 10,
      pace_sec_per_km: Math.round(pace * 10) / 10,
      avg_hr: Math.round(hr),
      max_hr: Math.round(hr + 4),
      cadence_spm: Math.round(cad * 10) / 10,
      stride_length_m: stride,
      vertical_oscillation_cm: vo,
      vertical_ratio_pct: Math.round(vr * 100) / 100,
      gct_ms: Math.round(gct * 10) / 10,
      gct_balance_left_pct: Math.round((bal + (frac > 0.7 ? 0.2 : 0)) * 10) / 10,
      elevation_gain_m: 4 + (i % 3) * 2.5,
    });
  }
  return splits;
}

function generateDemoActivities() {
  const now = new Date();
  now.setHours(6, 20, 0, 0);
  const specs = [
    [40, 6, "早朝イージーラン 8km", 8.1, 338, 146, 156, 173, 256, 9.1, 9.2, 2.9, 0.0, 74, [620, 1720, 390, 0, 0], "easy"],
    [38, 18, "閾値テンポ走 10km", 10.2, 272, 171, 180, 183, 224, 7.9, 8.6, 3.8, 1.1, 142, [280, 420, 640, 1320, 114], "tempo"],
    [35, 7, "ビルドアップ走 12km", 12.0, 305, 158, 177, 179, 238, 8.4, 8.9, 3.6, 0.6, 136, [360, 1380, 1140, 720, 60], "prog"],
    [33, 6, "リカバリージョグ 5.5km", 5.5, 368, 133, 142, 169, 268, 9.6, 9.1, 2.0, 0.0, 42, [1180, 840, 0, 0, 0], "easy"],
    [31, 19, "1000m×5 インターバル", 10.0, 286, 166, 185, 184, 222, 8.0, 8.9, 3.9, 2.4, 158, [450, 680, 520, 710, 500], "interval"],
    [28, 7, "週末LSDロング走 20km", 20.1, 336, 150, 166, 174, 254, 9.1, 9.3, 4.1, 0.2, 178, [920, 3520, 2120, 190, 0], "long"],
    [25, 6, "有酸素ベース 9km", 9.0, 342, 142, 152, 175, 251, 8.9, 9.0, 2.8, 0.0, 72, [740, 2180, 158, 0, 0], "easy"],
    [23, 18, "クルーズインターバル 2km×3", 11.2, 280, 169, 179, 182, 228, 8.1, 8.7, 3.7, 0.9, 138, [340, 560, 720, 1420, 96], "tempo"],
    [21, 7, "ハーフ相当ロング走 18km", 18.0, 316, 157, 171, 177, 244, 8.7, 9.1, 4.0, 0.3, 168, [480, 2260, 2410, 538, 0], "long"],
    [19, 6, "回復ジョグ 6km", 6.0, 362, 135, 144, 171, 263, 9.4, 9.0, 2.1, 0.0, 46, [1120, 1050, 0, 0, 0], "easy"],
    [17, 19, "トラック 1km×6 インターバル", 10.5, 279, 168, 186, 186, 218, 7.8, 8.8, 4.0, 2.7, 166, [440, 620, 480, 780, 610], "interval"],
    [14, 7, "マラソンプランロング 24km", 24.2, 328, 153, 170, 175, 250, 8.9, 9.2, 4.4, 0.3, 206, [760, 3840, 2940, 398, 0], "long"],
    [12, 6, "繋ぎイージー 8.5km", 8.5, 344, 143, 154, 174, 252, 9.0, 9.1, 2.7, 0.0, 69, [690, 2040, 194, 0, 0], "easy"],
    [10, 18, "変化走 12km（Mペース混ぜ）", 12.1, 296, 162, 176, 180, 234, 8.3, 8.8, 3.8, 0.7, 144, [310, 1020, 1340, 912, 0], "prog"],
    [8, 6, "早朝イージー 10km（やや速め）", 10.0, 326, 153, 163, 174, 249, 8.9, 9.1, 3.2, 0.0, 98, [260, 1380, 1540, 80, 0], "easy"],
    [6, 19, "LTテンポ走 8km", 8.2, 266, 172, 181, 185, 219, 7.7, 8.5, 3.7, 1.2, 134, [240, 320, 410, 1110, 102], "tempo"],
    [4, 6, "低心拍ベースラン 9km", 9.0, 346, 139, 149, 176, 247, 8.7, 8.8, 2.7, 0.0, 66, [920, 2140, 54, 0, 0], "easy"],
    [2, 18, "1km×5 変化走インターバル", 10.0, 281, 167, 185, 186, 217, 7.7, 8.7, 3.9, 2.5, 162, [420, 630, 510, 730, 520], "interval"],
    [1, 6, "リカバリージョグ 5km", 5.2, 364, 132, 141, 172, 260, 9.3, 8.9, 1.9, 0.0, 39, [1180, 712, 0, 0, 0], "easy"],
    [0, 7, "週末ロング走 22km", 22.0, 324, 154, 171, 175, 248, 8.9, 9.2, 4.3, 0.4, 192, [640, 3360, 2680, 448, 0], "long"],
  ];
  return specs.map((row, idx) => {
    const [daysAgo, hour, name, dist, pace, hr, maxHr, cad, gct, vr, vo, aeroTe, anaTe, load, zones, pat] = row;
    const dt = new Date(now.getTime() - daysAgo * 86400000);
    dt.setHours(hour, 20, 0, 0);
    const splits = buildDemoSplits(dist, pace, hr, cad, gct, vr, vo, {
      interval: pat === "interval",
      progDrop: pat === "prog" ? 24 : 0,
      driftHr: pat === "long" ? 11 : pat === "easy" ? 6 : 5,
      lateGct: pat === "long" ? 11.5 : pat === "easy" ? 4 : 2.5,
      lateVr: pat === "long" ? 0.55 : 0.15,
      bal: pat === "long" ? 51.4 : 50.6,
    });
    const dur = Math.round(splits.reduce((s, x) => s + x.duration_sec, 0) * 10) / 10;
    const avgP = Math.round((dur / dist) * 10) / 10;
    const stride = Math.round(((1000 / (avgP / 60)) / cad) * 1000) / 1000;
    return normalizeActivity({
      id: `demo-${String(idx + 1).padStart(3, "0")}`,
      source: "demo",
      name,
      start_time: dt.toISOString(),
      distance_km: dist,
      duration_sec: dur,
      avg_pace_sec_per_km: avgP,
      best_pace_sec_per_km: Math.min(...splits.map((s) => s.pace_sec_per_km)),
      avg_hr: hr,
      max_hr: maxHr,
      cadence_spm: cad,
      max_cadence_spm: cad + (pat === "interval" ? 14 : 7),
      stride_length_m: stride,
      vertical_oscillation_cm: vo,
      vertical_ratio_pct: vr,
      gct_ms: gct,
      gct_balance_left_pct: pat === "long" ? 51.4 : 50.6,
      aerobic_te: aeroTe,
      anaerobic_te: anaTe,
      training_load: load,
      vo2max: daysAgo > 15 ? 53 : 54,
      hr_zones_sec: zones,
      splits,
    });
  }).sort((a, b) => b.start_time.localeCompare(a.start_time));
}

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const mean = (arr) => {
  const c = arr.filter((v) => v != null && Number.isFinite(v));
  return c.length ? c.reduce((a, b) => a + b, 0) / c.length : null;
};
const std = (arr) => {
  const c = arr.filter((v) => v != null && Number.isFinite(v));
  if (c.length < 2) return 0;
  const m = mean(c);
  return Math.sqrt(c.reduce((s, x) => s + (x - m) ** 2, 0) / c.length);
};

function hrZonesThresholds(p) {
  const hrr = Math.max(30, p.max_hr - p.resting_hr);
  const z1 = Math.round(p.resting_hr + hrr * 0.6);
  const z2 = Math.round(p.resting_hr + hrr * 0.7);
  const z3 = Math.round(p.resting_hr + hrr * 0.8);
  const z4 = Math.round(p.resting_hr + hrr * 0.9);
  return [[0, z1], [z1 + 1, z2], [z2 + 1, z3], [z3 + 1, z4], [z4 + 1, p.max_hr + 20]];
}

function hrToZoneIdx(hr, p) {
  if (hr == null) return 1;
  const th = hrZonesThresholds(p);
  for (let i = 0; i < th.length; i++) {
    if (hr >= th[i][0] && hr <= th[i][1]) return i;
  }
  return 4;
}

function estimateZones(act, p) {
  if (act.hr_zones_sec.reduce((a, b) => a + b, 0) > 30) return act.hr_zones_sec.slice(0, 5);
  const z = [0, 0, 0, 0, 0];
  if (act.splits.length && act.splits.some((s) => s.avg_hr)) {
    for (const s of act.splits) z[hrToZoneIdx(s.avg_hr || act.avg_hr, p)] += Math.max(0, s.duration_sec);
    if (z.reduce((a, b) => a + b, 0) > 0) return z;
  }
  z[hrToZoneIdx(act.avg_hr, p)] = Math.max(0, act.duration_sec);
  return z;
}

function computeEf(pace, hr) {
  if (!pace || pace <= 0 || !hr || hr <= 30) return null;
  return Math.round(((1000 / (pace / 60)) / hr) * 1000) / 1000;
}

function computeDecoupling(act) {
  const v = act.splits.filter((s) => s.pace_sec_per_km && s.avg_hr && s.duration_sec > 30);
  if (v.length < 4) return null;
  const mid = Math.floor(v.length / 2);
  const halfEf = (grp) => {
    const dm = grp.reduce((s, x) => s + x.distance_km * 1000, 0);
    const tm = grp.reduce((s, x) => s + x.duration_sec, 0) / 60;
    const whr = grp.reduce((s, x) => s + x.avg_hr * x.duration_sec, 0);
    const ts = grp.reduce((s, x) => s + x.duration_sec, 0);
    return tm > 0 && whr > 0 ? (dm / tm) / (whr / ts) : null;
  };
  const ef1 = halfEf(v.slice(0, mid));
  const ef2 = halfEf(v.slice(mid));
  if (!ef1 || !ef2) return null;
  return Math.round((((ef1 - ef2) / ef1) * 100) * 100) / 100;
}

function computeFade(act) {
  const v = act.splits.filter((s) => s.duration_sec > 30);
  if (v.length < 4) return { delta_gct_ms: null, delta_vr_pct: null, delta_cadence_spm: null };
  const fEnd = Math.max(1, Math.floor(v.length / 2));
  const lStart = Math.max(fEnd, Math.floor(v.length * 0.75));
  const f = v.slice(0, fEnd);
  const l = v.slice(lStart);
  const g1 = mean(f.map((x) => x.gct_ms)), g2 = mean(l.map((x) => x.gct_ms));
  const v1 = mean(f.map((x) => x.vertical_ratio_pct)), v2 = mean(l.map((x) => x.vertical_ratio_pct));
  const c1 = mean(f.map((x) => x.cadence_spm)), c2 = mean(l.map((x) => x.cadence_spm));
  return {
    delta_gct_ms: g1 != null && g2 != null ? Math.round((g2 - g1) * 10) / 10 : null,
    delta_vr_pct: v1 != null && v2 != null ? Math.round((v2 - v1) * 100) / 100 : null,
    delta_cadence_spm: c1 != null && c2 != null ? Math.round((c2 - c1) * 10) / 10 : null,
  };
}

function rateMetric(metric, val, paceSec = 320) {
  if (val == null) return { value: null, tier: "unknown", label: "データなし", color: "#64748b", percentile: 0, score: null };
  const pf = paceSec ? Math.max(-1.2, Math.min(1.2, (300 - paceSec) / 60)) : 0;
  let tier = "good", label = "良好", color = "#10b981", pct = 60, sc = 74;
  if (metric === "cadence") {
    const a = val - pf * 4;
    if (a >= 184) [tier, label, color, pct, sc] = ["elite", "非常に優秀", "#7c3aed", 92, 95];
    else if (a >= 176) [tier, label, color, pct, sc] = ["excellent", "優秀", "#0284c7", 78, 86];
    else if (a >= 170) [tier, label, color, pct, sc] = ["good", "良好", "#059669", 60, 74];
    else if (a >= 163) [tier, label, color, pct, sc] = ["fair", "改善余地あり", "#d97706", 38, 56];
    else [tier, label, color, pct, sc] = ["poor", "低ピッチ注意", "#e11d48", 18, 38];
  } else if (metric === "gct") {
    const a = val + pf * 12;
    if (a <= 212) [tier, label, color, pct, sc] = ["elite", "非常に優秀", "#7c3aed", 92, 96];
    else if (a <= 235) [tier, label, color, pct, sc] = ["excellent", "優秀", "#0284c7", 76, 86];
    else if (a <= 255) [tier, label, color, pct, sc] = ["good", "良好", "#059669", 58, 74];
    else if (a <= 275) [tier, label, color, pct, sc] = ["fair", "やや長め", "#d97706", 35, 55];
    else [tier, label, color, pct, sc] = ["poor", "接地過多", "#e11d48", 15, 36];
  } else if (metric === "vertical_ratio") {
    if (val <= 6.5) [tier, label, color, pct, sc] = ["elite", "非常に優秀", "#7c3aed", 93, 96];
    else if (val <= 7.8) [tier, label, color, pct, sc] = ["excellent", "優秀", "#0284c7", 78, 87];
    else if (val <= 8.8) [tier, label, color, pct, sc] = ["good", "良好", "#059669", 60, 75];
    else if (val <= 9.8) [tier, label, color, pct, sc] = ["fair", "バウンド多め", "#d97706", 36, 56];
    else [tier, label, color, pct, sc] = ["poor", "推進ロス大", "#e11d48", 16, 36];
  } else if (metric === "vertical_oscillation") {
    if (val <= 7.2) [tier, label, color, pct, sc] = ["elite", "非常に優秀", "#7c3aed", 92, 94];
    else if (val <= 8.4) [tier, label, color, pct, sc] = ["excellent", "優秀", "#0284c7", 76, 85];
    else if (val <= 9.5) [tier, label, color, pct, sc] = ["good", "良好", "#059669", 58, 73];
    else if (val <= 10.6) [tier, label, color, pct, sc] = ["fair", "やや大きめ", "#d97706", 35, 55];
    else [tier, label, color, pct, sc] = ["poor", "上下動過大", "#e11d48", 15, 38];
  } else if (metric === "gct_balance") {
    const d = Math.abs(val - 50);
    if (d <= 0.5) [tier, label, color, pct, sc] = ["elite", "完全均等", "#7c3aed", 95, 96];
    else if (d <= 1.1) [tier, label, color, pct, sc] = ["excellent", "良好バランス", "#0284c7", 80, 86];
    else if (d <= 1.8) [tier, label, color, pct, sc] = ["good", "許容範囲", "#059669", 60, 72];
    else if (d <= 2.6) [tier, label, color, pct, sc] = ["fair", "左右差あり", "#d97706", 35, 52];
    else [tier, label, color, pct, sc] = ["poor", "左右非対称注意", "#e11d48", 15, 34];
  }
  return { value: val, tier, label, color, percentile: pct, score: sc };
}

function classifyWorkout(act, profile, zones) {
  const tot = zones.reduce((a, b) => a + b, 0) || 1;
  const zp = zones.map((z) => z / tot);
  const low = zp[0] + zp[1], high = zp[3] + zp[4];
  const hrr = act.avg_hr && profile.max_hr > profile.resting_hr ? (act.avg_hr - profile.resting_hr) / (profile.max_hr - profile.resting_hr) : 0.65;
  const paces = act.splits.filter((s) => s.pace_sec_per_km && s.distance_km >= 0.4).map((s) => s.pace_sec_per_km);
  const paceCv = paces.length >= 4 && mean(paces) ? std(paces) / mean(paces) : 0;
  let isProg = false;
  if (paces.length >= 6) {
    const t = Math.floor(paces.length / 3);
    if ((mean(paces.slice(0, t)) || 0) - (mean(paces.slice(-t)) || 0) >= 15 && paceCv < 0.1) isProg = true;
  }
  if (zp[4] >= 0.12 || (paceCv >= 0.095 && high >= 0.25) || act.name.includes("インターバル")) return "VO2maxインターバル";
  if (act.distance_km >= 16 || act.duration_sec >= 5400) return "ロング走";
  if (isProg || act.name.includes("ビルドアップ") || act.name.includes("変化走")) return "ビルドアップ走";
  if (high >= 0.35 || hrr >= 0.8 || /閾値|テンポ|クルーズ/.test(act.name)) return "LT閾値・テンポ走";
  if (act.distance_km <= 7 && low >= 0.85 && hrr < 0.62) return "リカバリー";
  if (zp[2] >= 0.42 && high < 0.25) return "マラソンクルーズ";
  return "イージー（有酸素ベース）";
}

function analyzeActivity(act, profile, baselineEf = null) {
  const zones = estimateZones(act, profile);
  const wType = classifyWorkout(act, profile, zones);
  const ef = computeEf(act.avg_pace_sec_per_km, act.avg_hr);
  const dec = computeDecoupling(act);
  const fade = computeFade(act);
  const tot = zones.reduce((a, b) => a + b, 0) || 1;
  const [z1, z2, z3, z4, z5] = zones.map((z) => z / tot);
  const low = z1 + z2, high = z4 + z5;
  const highlights = [], warnings = [];

  let intScore = 75;
  if (wType === "リカバリー" || wType === "イージー（有酸素ベース）") {
    intScore = 92 - Math.max(0, z3 - 0.15) * 95 - high * 140;
    if (low >= 0.85) highlights.push(`低強度（Z1-Z2）比率が${Math.round(low * 100)}%と理想的です。`);
    else if (z3 > 0.3) warnings.push(`イージー走でZ3（中強度）が${Math.round(z3 * 100)}%を占めました。`);
  } else if (wType === "ロング走") {
    intScore = 88 - Math.max(0, high - 0.2) * 90 - Math.max(0, z3 - 0.45) * 45;
    if (low + z3 >= 0.88) highlights.push("持久力養成に適した強度コントロールでロング走を完走しました。");
    if (high > 0.22) warnings.push(`ロング走でZ4以上が${Math.round(high * 100)}%に達しました。`);
  } else if (wType === "LT閾値・テンポ走") {
    intScore = 62 + Math.min(34, z4 * 55 + z3 * 18) - Math.max(0, z5 - 0.25) * 60;
    if (z4 >= 0.4) highlights.push(`LT閾値ゾーン（Z4）に${Math.round(z4 * 100)}%滞在した質の高いテンポ走です。`);
  } else if (wType === "VO2maxインターバル") {
    intScore = 64 + Math.min(34, high * 65);
    if (high >= 0.35) highlights.push(`高強度ゾーン（Z4-Z5）が${Math.round(high * 100)}%あり十分なVO2max刺激です。`);
  } else {
    intScore = 74 + Math.min(20, (z2 + z3 + z4) * 20);
    highlights.push(`${wType}としてバランス良く強度を切り替えられました。`);
  }
  intScore = Math.round(clamp(intScore) * 10) / 10;

  let efScore = 72;
  if (ef != null && baselineEf) {
    const ratio = (ef - baselineEf) / baselineEf;
    efScore = clamp(76 + ratio * 240);
    if (ratio >= 0.03) highlights.push(`有酸素効率（EF=${ef.toFixed(2)}）が平均比+${(ratio * 100).toFixed(1)}%と好調です。`);
    else if (ratio <= -0.05) warnings.push(`有酸素効率（EF=${ef.toFixed(2)}）が平均比${(ratio * 100).toFixed(1)}%低下。疲労等に注意。`);
  } else if (ef != null) efScore = 75;

  let cardScore = 72;
  if (dec != null) {
    cardScore = wType === "ビルドアップ走" ? clamp(88 - Math.max(0, dec - 7) * 3) : clamp(95 - Math.max(0, dec - 2) * 5.2);
    if (wType !== "ビルドアップ走") {
      if (dec <= 3.5) highlights.push(`心拍ドリフト（Pa:Hr）は${dec.toFixed(1)}%と安定しています。`);
      else if (dec >= 6.5) warnings.push(`後半の心拍ドリフトが${dec.toFixed(1)}%と大きめです。`);
    }
  }

  const bioRatings = {
    cadence: rateMetric("cadence", act.cadence_spm, act.avg_pace_sec_per_km),
    gct: rateMetric("gct", act.gct_ms, act.avg_pace_sec_per_km),
    vertical_ratio: rateMetric("vertical_ratio", act.vertical_ratio_pct, act.avg_pace_sec_per_km),
    vertical_oscillation: rateMetric("vertical_oscillation", act.vertical_oscillation_cm, act.avg_pace_sec_per_km),
    gct_balance: rateMetric("gct_balance", act.gct_balance_left_pct, act.avg_pace_sec_per_km),
  };
  const bioScore = Math.round((mean(Object.values(bioRatings).map((r) => r.score)) || 70) * 10) / 10;
  if (act.vertical_ratio_pct && act.vertical_ratio_pct >= 9.0) warnings.push(`上下動比が${act.vertical_ratio_pct.toFixed(1)}%と高めです。`);
  if (act.gct_ms && act.gct_ms >= 258 && (act.avg_pace_sec_per_km || 360) < 350) warnings.push(`接地時間が${Math.round(act.gct_ms)}msとやや長めです。`);

  let formScore = 74;
  if (fade.delta_gct_ms != null || fade.delta_vr_pct != null) {
    let pen = 0;
    if (fade.delta_gct_ms > 4) pen += (fade.delta_gct_ms - 4) * 2.8;
    if (fade.delta_vr_pct > 0.25) pen += (fade.delta_vr_pct - 0.25) * 22;
    if (fade.delta_cadence_spm < -2) pen += Math.abs(fade.delta_cadence_spm + 2) * 3;
    formScore = Math.round(clamp(93 - pen) * 10) / 10;
    if (fade.delta_gct_ms >= 8) warnings.push(`終盤で接地時間が+${fade.delta_gct_ms.toFixed(1)}ms延長しています。`);
  }

  const qScore = Math.round((intScore * 0.25 + efScore * 0.2 + cardScore * 0.2 + bioScore * 0.2 + formScore * 0.15) * 10) / 10;
  return {
    ...act,
    pace_formatted: formatPace(act.avg_pace_sec_per_km),
    best_pace_formatted: formatPace(act.best_pace_sec_per_km),
    duration_formatted: formatDuration(act.duration_sec),
    workout_type: wType,
    efficiency_factor: ef,
    aerobic_decoupling_pct: dec,
    late_form_fade: fade,
    hr_zones_sec: zones,
    hr_zones_pct: zones.map((z) => Math.round((z / tot) * 1000) / 10),
    quality_score: qScore,
    sub_scores: {
      intensity: intScore,
      efficiency: Math.round(efScore * 10) / 10,
      cardiac_stability: Math.round(cardScore * 10) / 10,
      biomechanics: bioScore,
      form_stability: formScore,
    },
    biomechanics_ratings: bioRatings,
    highlights: highlights.slice(0, 3),
    warnings: warnings.slice(0, 3),
    summary_jp: `${wType}（${act.distance_km.toFixed(1)}km / ${formatPace(act.avg_pace_sec_per_km)}/km）。クオリティ ${Math.round(qScore)}/100。`,
  };
}

function analyzePortfolio(activities, profile, isDemoMode) {
  const sorted = [...activities].sort((a, b) => b.start_time.localeCompare(a.start_time));
  if (!sorted.length) {
    return {
      is_demo_mode: isDemoMode, activity_count: 0, kpis: {},
      intensity_80_20: { low_pct: 0, moderate_pct: 0, high_pct: 0, status: "データなし", recommendation: "" },
      load_acwr: { acute_7d: 0, chronic_weekly_28d: 0, acwr: 1.0, zone: "データなし", advice: "" },
      radar_scores: [], archetype: { label: "計測待ち", description: "" },
      biomechanics_summary: {}, drills: [], trends: [], speed_mechanics: [], activities: [],
    };
  }
  const latestMs = new Date(sorted[0].start_time).getTime();
  const refNow = Math.max(Date.now(), latestMs);
  const cut28 = refNow - 28 * 86400000;
  const cut7 = refNow - 7 * 86400000;
  const r28 = sorted.filter((a) => new Date(a.start_time).getTime() >= cut28);
  const recent28 = r28.length ? r28 : sorted.slice(0, 12);
  const recent7 = sorted.filter((a) => new Date(a.start_time).getTime() >= cut7);
  const baseEf = mean(recent28.map((a) => computeEf(a.avg_pace_sec_per_km, a.avg_hr)));
  const analyzed = sorted.map((a) => analyzeActivity(a, profile, baseEf));
  const a28 = analyzed.slice(0, recent28.length);

  const zTot = [0, 0, 0, 0, 0];
  a28.forEach((it) => it.hr_zones_sec.forEach((v, i) => (zTot[i] += v)));
  const zSum = zTot.reduce((a, b) => a + b, 0) || 1;
  const lowPct = Math.round(((zTot[0] + zTot[1]) / zSum) * 1000) / 10;
  const modPct = Math.round((zTot[2] / zSum) * 1000) / 10;
  const highPct = Math.round(((zTot[3] + zTot[4]) / zSum) * 1000) / 10;
  const th = hrZonesThresholds(profile);

  let distStatus = "理想的な80/20ポラライズド配分";
  let distRec = `低強度${lowPct.toFixed(0)}%・中強度${modPct.toFixed(0)}%・高強度${highPct.toFixed(0)}%とバランスの良い配分です。`;
  if (modPct > 25) {
    distStatus = "中強度（Z3）過多・ポラライズ改善推奨";
    distRec = `直近28日のZ3比率が${modPct.toFixed(0)}%と高めです。イージー走の上限を${th[1][1]}bpm以下に抑えましょう。`;
  }

  const actLoad = (a) => {
    if (a.training_load > 0) return a.training_load;
    const hrR = a.avg_hr && profile.max_hr > profile.resting_hr ? Math.max(0.4, (a.avg_hr - profile.resting_hr) / (profile.max_hr - profile.resting_hr)) : 0.7;
    return (a.duration_sec / 60) * (0.64 * Math.exp(1.6 * hrR));
  };
  const acute7 = Math.round(recent7.reduce((s, a) => s + actLoad(a), 0) * 10) / 10;
  const chron28 = Math.round((recent28.reduce((s, a) => s + actLoad(a), 0) / 4) * 10) / 10 || 1;
  const acwr = Math.round((acute7 / Math.max(10, chron28)) * 100) / 100;
  let acwrZone = "最適適応ゾーン（スイートスポット）", acwrAdvice = "急性負荷と慢性負荷のバランスが最適です。";
  if (acwr < 0.8) [acwrZone, acwrAdvice] = ["リカバリー / 負荷低下", "直近7日の負荷が軽めです。疲労抜き中なら良好です。"];
  else if (acwr > 1.5) [acwrZone, acwrAdvice] = ["過負荷・故障リスク高", "ACWR 1.50超のため、即座に強度と距離を落とすことを推奨します。"];
  else if (acwr > 1.3) [acwrZone, acwrAdvice] = ["負荷上昇注意", "負荷がやや急増中。次の2〜3日は軽めのジョグや休養を入れましょう。"];

  const avgQ = Math.round((mean(a28.map((x) => x.quality_score)) || 0) * 10) / 10;
  const avgCad = mean(recent28.map((a) => a.cadence_spm));
  const avgStr = mean(recent28.map((a) => a.stride_length_m));
  const avgGct = mean(recent28.map((a) => a.gct_ms));
  const avgVr = mean(recent28.map((a) => a.vertical_ratio_pct));
  const avgVo = mean(recent28.map((a) => a.vertical_oscillation_cm));
  const avgBal = mean(recent28.filter((a) => a.gct_balance_left_pct).map((a) => Math.abs(a.gct_balance_left_pct - 50)));
  const avgDec = mean(a28.map((x) => x.aerobic_decoupling_pct));
  const avgLateGct = mean(a28.map((x) => x.late_form_fade.delta_gct_ms));

  const drills = [];
  if (avgVr >= 8.5) drills.push({ id: "d1", title: "天井意識・前傾フォールラン", target_metric: `上下動比（現在平均 ${avgVr.toFixed(1)}% → 目標 8.2%以下）`, priority: "高", frequency: "イージー走のW-upで 30m × 3本", how_to: "低い天井の下を走るイメージで前傾し、跳ねずに真下〜後方へ押す接地を覚えます。" });
  if (avgGct >= 242) drills.push({ id: "d2", title: "アンクルホップ・クイック接地", target_metric: `接地時間（現在平均 ${Math.round(avgGct)}ms → 目標 235ms以下）`, priority: "高", frequency: "週2回・ポイント練習前に 20秒 × 3", how_to: "足首のバネで連続ジャンプし、熱い鉄板に触れるように短く切り上げます。" });
  if (avgLateGct >= 5) drills.push({ id: "d3", title: "ロング走後の100mウィンドスプリント", target_metric: `終盤の接地延長（+${avgLateGct.toFixed(1)}ms）改善`, priority: "高", frequency: "週1〜2回、ロング走直後に 100m × 3本", how_to: "疲労した状態で80%の力感でキレのあるフォームを再現し、後半の耐性を高めます。" });
  if (drills.length < 3) drills.push({ id: "d4", title: "Aスキップ（引き上げ＆真下接地）", target_metric: "ランニングエコノミー全般", priority: "標準", frequency: "動的W-upで 30m × 2本", how_to: "遊脚を素早くたたみ、重心真下へ踏み下ろすタイミングを揃えます。" });

  const dist28 = Math.round(recent28.reduce((s, a) => s + a.distance_km, 0) * 10) / 10;
  const dist7 = Math.round(recent7.reduce((s, a) => s + a.distance_km, 0) * 10) / 10;
  const dur28 = recent28.reduce((s, a) => s + a.duration_sec, 0);

  return {
    is_demo_mode: isDemoMode,
    activity_count: analyzed.length,
    kpis: {
      total_distance_7d_km: dist7,
      total_distance_28d_km: dist28,
      weekly_avg_km: Math.round((dist28 / 4) * 10) / 10,
      runs_28d: recent28.length,
      duration_28d_formatted: formatDuration(dur28),
      avg_quality_score: avgQ,
      baseline_ef: baseEf ? Math.round(baseEf * 1000) / 1000 : null,
      vo2max: sorted.find((a) => a.vo2max)?.vo2max ?? null,
      avg_cadence_spm: avgCad ? Math.round(avgCad * 10) / 10 : null,
      avg_stride_m: avgStr ? Math.round(avgStr * 100) / 100 : null,
      avg_gct_ms: avgGct ? Math.round(avgGct * 10) / 10 : null,
      avg_vr_pct: avgVr ? Math.round(avgVr * 100) / 100 : null,
      avg_vo_cm: avgVo ? Math.round(avgVo * 100) / 100 : null,
      avg_decoupling_pct: avgDec != null ? Math.round(avgDec * 10) / 10 : null,
    },
    hr_zones_thresholds: th,
    intensity_80_20: { low_pct: lowPct, moderate_pct: modPct, high_pct: highPct, status: distStatus, recommendation: distRec },
    load_acwr: { acute_7d: acute7, chronic_weekly_28d: chron28, acwr, zone: acwrZone, advice: acwrAdvice },
    radar_scores: [
      { axis: "有酸素エコノミー", score: Math.round((mean(a28.map((x) => x.sub_scores.efficiency)) || 72) * 10) / 10 },
      { axis: "心拍持久力", score: Math.round((mean(a28.map((x) => x.sub_scores.cardiac_stability)) || 72) * 10) / 10 },
      { axis: "接地効率(GCT)", score: rateMetric("gct", avgGct, 320).score || 72 },
      { axis: "推進・上下動比", score: rateMetric("vertical_ratio", avgVr, 320).score || 72 },
      { axis: "ピッチ＆フォーム安定", score: Math.round((mean(a28.map((x) => x.sub_scores.form_stability)) || 72) * 10) / 10 },
      { axis: "強度配分(80/20)", score: Math.round(clamp(92 - Math.max(0, modPct - 18) * 1.8) * 10) / 10 },
    ],
    archetype: {
      label: (avgCad || 175) >= 180 ? "ハイピッチ・回転型" : "ハイブリッド・バランス型",
      description: `平均ピッチ${Math.round(avgCad || 0)}spm・歩幅${(avgStr || 0).toFixed(2)}m。速度に応じて回転数とストライドを両立しています。`,
    },
    biomechanics_summary: {
      cadence: rateMetric("cadence", avgCad, 320),
      gct: rateMetric("gct", avgGct, 320),
      vertical_ratio: rateMetric("vertical_ratio", avgVr, 320),
      vertical_oscillation: rateMetric("vertical_oscillation", avgVo, 320),
      avg_late_gct_rise_ms: avgLateGct != null ? Math.round(avgLateGct * 10) / 10 : null,
      avg_balance_diff_pct: avgBal != null ? Math.round(avgBal * 100) / 100 : null,
    },
    drills,
    trends: [...analyzed.slice(0, 20)].reverse().map((x) => ({
      id: x.id, date: x.start_time.slice(0, 10), short_date: x.start_time.slice(5, 10),
      name: x.name, workout_type: x.workout_type, distance_km: x.distance_km,
      pace_sec: x.avg_pace_sec_per_km, pace_formatted: x.pace_formatted, avg_hr: x.avg_hr,
      ef: x.efficiency_factor, quality_score: x.quality_score, gct_ms: x.gct_ms,
      vertical_ratio_pct: x.vertical_ratio_pct, cadence_spm: x.cadence_spm, stride_length_m: x.stride_length_m,
    })),
    speed_mechanics: analyzed.filter((x) => x.avg_pace_sec_per_km && x.cadence_spm).map((x) => ({
      id: x.id, name: x.name, workout_type: x.workout_type, pace_sec: x.avg_pace_sec_per_km,
      pace_formatted: x.pace_formatted, cadence_spm: x.cadence_spm, stride_length_m: x.stride_length_m,
    })),
    activities: analyzed,
  };
}

function derivePaces(profile, analysis) {
  const goalSec = parseDurSec(profile.goal_time) || 12600;
  const distKm = { full_marathon: 42.195, half_marathon: 21.0975, "10k": 10, "5k": 5 }[profile.goal_race] || 42.195;
  const mBase = Math.max(160, Math.min(540, goalSec / distKm));
  const acts = analysis.activities || [];
  const tPaces = acts.filter((a) => a.workout_type === "LT閾値・テンポ走" && a.avg_pace_sec_per_km).map((a) => a.avg_pace_sec_per_km);
  const tBase = mean(tPaces) || Math.max(195, mBase - 24);
  const eBase = tBase + 74;
  const iBase = Math.max(175, tBase - 24);
  return {
    easy: `${formatPace(eBase)}〜${formatPace(eBase + 18)}`,
    marathon: `${formatPace(mBase - 3)}〜${formatPace(mBase + 5)}`,
    threshold: `${formatPace(tBase - 4)}〜${formatPace(tBase + 5)}`,
    interval: `${formatPace(iBase - 5)}〜${formatPace(iBase + 5)}`,
  };
}

function buildReport(profile, analysis) {
  const k = analysis.kpis || {}, d80 = analysis.intensity_80_20 || {}, acwr = analysis.load_acwr || {}, bio = analysis.biomechanics_summary || {};
  const paces = derivePaces(profile, analysis);
  const th = analysis.hr_zones_thresholds || [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]];
  const headline = (k.avg_quality_score || 0) >= 82 ? `総合クオリティ ${Math.round(k.avg_quality_score)}/100：安定した有酸素基盤とフォームです` : `総合クオリティ ${Math.round(k.avg_quality_score || 0)}/100：Z3整理と接地効率で走力を伸ばせる局面です`;
  const radarSorted = [...(analysis.radar_scores || [])].sort((a, b) => b.score - a.score);
  const strengths = radarSorted.slice(0, 2).map((r) => `「${r.axis}」スコアが ${Math.round(r.score)}/100 と高水準です。`);
  if (k.baseline_ef) strengths.push(`基準EF ${k.baseline_ef}・週平均 ${k.weekly_avg_km}km を継続できています。`);
  const issues = [];
  if (d80.moderate_pct > 24) issues.push({ title: "イージー走の中強度化（Z3偏重）", evidence: `Z3比率 ${d80.moderate_pct}%`, action: `イージー走を心拍 ${th[1][1]}bpm以下（${paces.easy}/km）に抑えてメリハリをつけましょう。` });
  if (k.avg_vr_pct >= 8.6) issues.push({ title: "上下動比の低減", evidence: `平均 ${k.avg_vr_pct}%`, action: "頭の高さを水平に保ち、ピッチ+3spmで跳ねロスを抑えましょう。" });
  if (bio.avg_late_gct_rise_ms >= 5) issues.push({ title: "ロング走終盤の接地時間延長", evidence: `終盤 +${bio.avg_late_gct_rise_ms}ms`, action: "ロング走直後の100m流しと後半の糖質補給を導入しましょう。" });
  if (!issues.length) issues.push({ title: "レースペースの安定化", evidence: `ACWR ${acwr.acwr}`, action: "現在の80/20配分を維持しながら閾値走の継続距離を延ばしましょう。" });
  return {
    headline,
    executive_summary: `直近28日間で${k.runs_28d || 0}回・計${k.total_distance_28d_km || 0}kmを走行。ACWRは${acwr.acwr}（${acwr.zone}）です。${issues[0].title}から改善するのが最短ルートです。`,
    strengths,
    priority_issues: issues.slice(0, 3),
    target_paces: paces,
  };
}

function buildPlan(profile, analysis, opts = {}) {
  const daysN = Math.max(2, Math.min(7, Number(opts.weekly_days || profile.weekly_days || 4)));
  const focus = opts.focus || "balanced";
  const acwrVal = analysis.load_acwr?.acwr || 1.0;
  const recWeek = acwrVal > 1.35;
  const weeklyKm = Math.max(20, (analysis.kpis?.weekly_avg_km || 35) * (recWeek ? 0.8 : 1.05));
  const paces = derivePaces(profile, analysis);
  const th = analysis.hr_zones_thresholds || [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]];
  const runMap = { 2: [6, 2], 3: [6, 1, 3], 4: [6, 1, 3, 5], 5: [6, 0, 1, 3, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] }[daysN];
  const names = ["月", "火", "水", "木", "金", "土", "日"];
  const longKm = Math.round(Math.max(12, Math.min(28, weeklyKm * 0.36)));
  const q1Km = Math.round(Math.max(7, Math.min(14, weeklyKm * 0.22)));
  const easyKm = Math.round(Math.max(5, (weeklyKm - longKm - q1Km) / Math.max(1, runMap.length - 2)));
  const qIdx = runMap.find((x) => x !== 6 && x >= 2) ?? runMap[0];

  const days = names.map((day, i) => {
    if (!runMap.includes(i)) {
      return { day, title: "完全休養 & モビリティ", type: "休養", distance_km: 0, target_pace: "-", target_hr_bpm: "-", form_focus: "股関節ストレッチ・睡眠確保", reason: "超回復を促し次回の接地効率を高めるため。" };
    }
    if (i === 6) {
      return { day, title: `有酸素ロング走 ${longKm}km`, type: "ロング走", distance_km: longKm, target_pace: paces.easy, target_hr_bpm: `${th[1][0]}〜${th[2][0]} bpm`, form_focus: "15km以降のピッチ維持＋終了後100m流し3本", reason: "後半の接地時間延長を抑え持久力を養成します。" };
    }
    if (i === qIdx) {
      if (recWeek || focus === "recovery") return { day, title: `有酸素調整走 ${q1Km}km`, type: "調整走", distance_km: q1Km, target_pace: paces.marathon, target_hr_bpm: `${th[2][0]}〜${th[2][1]} bpm`, form_focus: "接地リズムと脱力フォーム意識", reason: "負荷バランスを整えながら有酸素刺激を入れます。" };
      if (focus === "speed") return { day, title: `1000m×5 インターバル（計 ${q1Km}km）`, type: "VO2maxインターバル", distance_km: q1Km, target_pace: paces.interval, target_hr_bpm: `${th[3][1]}〜${th[4][1]} bpm`, form_focus: "接地215ms以下・ピッチ184spm+を意識", reason: "VO2maxと接地反発力を引き上げます。" };
      return { day, title: `LT閾値クルーズ 2km×3（計 ${q1Km}km）`, type: "LT閾値・テンポ走", distance_km: q1Km, target_pace: paces.threshold, target_hr_bpm: `${th[3][0]}〜${th[3][1]} bpm`, form_focus: "上下動比8.0%以下を意識して真下接地", reason: "乳酸性作業閾値を引き上げます。" };
    }
    return { day, title: `低心拍イージーラン ${easyKm}km`, type: "イージー（有酸素ベース）", distance_km: easyKm, target_pace: paces.easy, target_hr_bpm: `${th[1][1]} bpm以下 (Z1-Z2)`, form_focus: "176〜180spmの小刻みリズム", reason: "80/20の低強度比率を確保し回復を促します。" };
  });
  const total = Math.round(days.reduce((s, d) => s + d.distance_km, 0) * 10) / 10;
  return { summary: `週間目標 ${total}km（週${daysN}日走）`, acwr_adjusted: recWeek, planned_total_km: total, days };
}

function parseCsvRows(text) {
  const rows = [];
  let row = [], cur = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQ && text[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ;
    } else if (ch === "," && !inQ) { row.push(cur); cur = ""; }
    else if ((ch === "\n" || ch === "\r") && !inQ) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      if (row.some((c) => c.trim())) rows.push(row);
      row = []; cur = "";
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function parseGarminCsvText(csvText) {
  const rows = parseCsvRows(csvText.replace(/^\ufeff/, "").trim());
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const pick = (obj, keys) => {
    for (const k of keys) {
      if (obj[k] && obj[k] !== "--") return obj[k];
      const lk = k.toLowerCase();
      const found = Object.keys(obj).find((ok) => ok.toLowerCase() === lk && obj[ok] && obj[ok] !== "--");
      if (found) return obj[found];
    }
    return null;
  };
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = (rows[r][i] || "").trim()));
    const typ = pick(obj, ["アクティビティタイプ", "Activity Type", "Type"]) || "running";
    if (/cycling|swim|walk|バイク|スイム|ウォーキング/i.test(typ)) continue;
    const distRaw = toFloat(pick(obj, ["距離", "Distance"]));
    const durRaw = parseDurSec(pick(obj, ["タイム", "Time", "経過時間", "Elapsed Time", "移動時間"]));
    if (distRaw == null && !durRaw) continue;
    const distKm = distRaw > 200 ? Math.round((distRaw / 1000) * 1000) / 1000 : (distRaw || 0);
    const title = pick(obj, ["タイトル", "Title", "アクティビティ名", "Activity Name"]) || `${typ} #${r}`;
    const dateStr = pick(obj, ["日付", "Date", "Start Time", "開始時間"]);
    out.push(normalizeActivity({
      id: `csv-${Date.now()}-${r}`,
      source: "csv",
      name: title,
      start_time: normIso(dateStr),
      distance_km: distKm,
      duration_sec: durRaw || 0,
      avg_pace_sec_per_km: parsePaceSec(pick(obj, ["平均ペース", "Avg Pace", "ペース"])),
      avg_hr: pick(obj, ["平均心拍数", "Avg HR"]),
      max_hr: pick(obj, ["最大心拍数", "Max HR"]),
      cadence_spm: pick(obj, ["平均ピッチ", "平均ランニングピッチ", "Avg Run Cadence", "Avg Cadence"]),
      stride_length_m: pick(obj, ["平均歩幅", "Avg Stride Length"]),
      vertical_ratio_pct: pick(obj, ["平均上下動比", "Avg Vertical Ratio"]),
      vertical_oscillation_cm: pick(obj, ["平均上下動", "Avg Vertical Oscillation"]),
      gct_ms: pick(obj, ["平均接地時間", "Avg Ground Contact Time", "GCT"]),
      gct_balance_left_pct: pick(obj, ["平均GCTバランス", "Avg GCT Balance"]),
    }));
  }
  return out;
}

function parseGarminJsonPayload(payload) {
  const arr = Array.isArray(payload)
    ? payload
    : payload?.activities || payload?.activityDetails || payload?.activitySummary || payload?.items || [payload];
  return arr.filter((x) => x && typeof x === "object").map((rec, i) => {
    if (rec.distance_km != null && rec.duration_sec != null) return normalizeActivity({ ...rec, source: rec.source || "json" });
    const dm = toFloat(rec.distance ?? rec.distanceInMeters);
    const distKm = dm && dm > 30 ? Math.round((dm / 1000) * 1000) / 1000 : (toFloat(rec.distance_km, 0) || 0);
    const dur = toFloat(rec.duration ?? rec.durationInSeconds ?? rec.movingDuration, 0) || 0;
    return normalizeActivity({
      id: `json-${rec.activityId || rec.summaryId || Date.now() + "-" + i}`,
      source: "garmin_health_api",
      name: rec.activityName || rec.name || "Garmin ランニング",
      start_time: rec.startTimeLocal || rec.startTimeGMT || rec.startTimeInSeconds || rec.start_time,
      distance_km: distKm,
      duration_sec: dur,
      avg_pace_sec_per_km: speedToPace(rec.averageSpeed ?? rec.averageSpeedInMetersPerSecond),
      avg_hr: rec.averageHR ?? rec.averageHeartRateInBeatsPerMinute,
      max_hr: rec.maxHR ?? rec.maxHeartRateInBeatsPerMinute,
      cadence_spm: rec.averageRunningCadenceInStepsPerMinute ?? rec.averageRunCadence ?? rec.averageRunCadenceInStepsPerMinute,
      stride_length_m: rec.avgStrideLength ?? rec.strideLength,
      vertical_oscillation_cm: rec.avgVerticalOscillation ?? rec.verticalOscillation,
      vertical_ratio_pct: rec.avgVerticalRatio ?? rec.verticalRatio,
      gct_ms: rec.avgGroundContactTime ?? rec.groundContactTime,
      gct_balance_left_pct: rec.avgGroundContactBalanceLeft ?? rec.groundContactBalanceLeft,
      splits: rec.splits || rec.laps || [],
    });
  });
}

function maskSecret(s) {
  const c = (s || "").trim();
  if (!c) return "";
  return c.length <= 8 ? "*".repeat(c.length) : `${c.slice(0, 4)}...${c.slice(-4)}`;
}

function getProfileData() {
  return { ...DEFAULT_PROFILE, ...(readStore(KEYS.PROFILE, {}) || {}) };
}

function getSettingsData() {
  return { ...DEFAULT_SETTINGS, ...(readStore(KEYS.SETTINGS, {}) || {}) };
}

function getActiveActivities() {
  const userActs = readStore(KEYS.ACTIVITIES, []);
  const useDemo = readStore(KEYS.USE_DEMO, true);
  if (useDemo || !Array.isArray(userActs) || !userActs.length) {
    return { activities: generateDemoActivities(), isDemo: true, userCount: Array.isArray(userActs) ? userActs.length : 0 };
  }
  return { activities: userActs.map(normalizeActivity), isDemo: false, userCount: userActs.length };
}

function upsertUserActivities(items) {
  const cur = readStore(KEYS.ACTIVITIES, []);
  const map = new Map((Array.isArray(cur) ? cur : []).map((a) => [a.id, a]));
  let added = 0, updated = 0;
  for (const it of items) {
    if (map.has(it.id)) updated++; else added++;
    map.set(it.id, it);
  }
  const merged = [...map.values()].sort((a, b) => b.start_time.localeCompare(a.start_time));
  writeStore(KEYS.ACTIVITIES, merged);
  if (merged.length) writeStore(KEYS.USE_DEMO, false);
  return { added, updated };
}

function offlineReply(msg, profile, analysis) {
  const t = msg.toLowerCase();
  const k = analysis.kpis || {}, d80 = analysis.intensity_80_20 || {}, acwr = analysis.load_acwr || {};
  const latest = analysis.activities?.[0];
  const paces = derivePaces(profile, analysis);
  const th = analysis.hr_zones_thresholds || [[0, 130], [131, 147], [148, 161], [162, 175], [176, 195]];
  if (/最新|直近|前回|この練習|ワークアウト/.test(t) && latest) {
    return `### 直近ワークアウト分析: ${latest.name}\n- **種別 / 質**: ${latest.workout_type} ・ **${Math.round(latest.quality_score)}/100点**\n- **距離 / ペース / 心拍**: ${latest.distance_km}km / ${latest.pace_formatted}/km / ${latest.avg_hr ?? "--"}bpm\n- **ダイナミクス**: ピッチ ${latest.cadence_spm ?? "--"}spm ・ 接地 ${latest.gct_ms ?? "--"}ms ・ 上下動比 ${latest.vertical_ratio_pct ?? "--"}%\n\n次回の繋ぎジョグは **${th[1][1]}bpm以下**（${paces.easy}/km）に抑えて回復させましょう。`;
  }
  if (/ピッチ|歩幅|接地|上下動|フォーム/.test(t)) {
    return `### バイオメカニクス診断\n平均 **ピッチ ${k.avg_cadence_spm ?? "--"}spm / 歩幅 ${k.avg_stride_m ?? "--"}m / 接地 ${k.avg_gct_ms ?? "--"}ms / 上下動比 ${k.avg_vr_pct ?? "--"}%** です。\n${analysis.drills?.[0] ? `最優先ドリルは **「${analysis.drills[0].title}」**（${analysis.drills[0].frequency}）です。` : ""}`;
  }
  if (/心拍|80\/20|ゾーン|ペース/.test(t)) {
    return `### 心拍・80/20配分ガイド\n直近28日は 低強度 **${d80.low_pct}%** / 中強度 **${d80.moderate_pct}%** / 高強度 **${d80.high_pct}%** です。\n- **Eペース**: ${paces.easy}/km（${th[1][1]}bpm以下）\n- **Tペース**: ${paces.threshold}/km（${th[3][0]}〜${th[3][1]}bpm）`;
  }
  const rep = buildReport(profile, analysis);
  return `### 総合アドバイス\n${rep.executive_summary}\n- **最優先テーマ**: **${rep.priority_issues[0].title}** — ${rep.priority_issues[0].action}`;
}

export const localEngine = {
  getNetworkInfo: async () => ({
    local_url: window.location.href,
    primary_lan_url: window.location.href,
    public_url: window.location.href,
    recommended_url: window.location.href,
    qr_available: false,
  }),
  getDashboard: async () => {
    const profile = getProfileData();
    const { activities, isDemo, userCount } = getActiveActivities();
    const analysis = analyzePortfolio(activities, profile, isDemo);
    const rep = buildReport(profile, analysis);
    return {
      profile,
      analysis,
      quick_report: { headline: rep.headline, executive_summary: rep.executive_summary, top_issue: rep.priority_issues[0] || null, target_paces: rep.target_paces },
      is_demo_mode: isDemo,
      user_activity_count: userCount,
    };
  },
  getActivities: async () => {
    const profile = getProfileData();
    const { activities, isDemo } = getActiveActivities();
    const analysis = analyzePortfolio(activities, profile, isDemo);
    return { activities: analysis.activities, is_demo_mode: isDemo };
  },
  deleteActivity: async (id) => {
    const cur = readStore(KEYS.ACTIVITIES, []);
    const filtered = (Array.isArray(cur) ? cur : []).filter((a) => a.id !== id);
    writeStore(KEYS.ACTIVITIES, filtered);
    return { status: "ok" };
  },
  addManualActivity: async (payload) => {
    const act = normalizeActivity({ ...payload, source: "manual" });
    if (act.distance_km <= 0 || act.duration_sec <= 0) throw new Error("距離(km)とタイムを入力してください。");
    const res = upsertUserActivities([act]);
    return { status: "ok", ...res, activity: act };
  },
  importCsv: async (csvText) => {
    const items = parseGarminCsvText(csvText);
    if (!items.length) throw new Error("CSVから有効なランニングデータを読み取れませんでした。");
    const res = upsertUserActivities(items);
    return { status: "ok", imported: items.length, ...res, message: `CSVから ${items.length}件を取り込みました（新規 ${res.added}件 / 更新 ${res.updated}件）。` };
  },
  importJson: async (jsonPayload) => {
    const items = parseGarminJsonPayload(jsonPayload);
    if (!items.length) throw new Error("JSONから有効なランニングデータが見つかりませんでした。");
    const res = upsertUserActivities(items);
    return { status: "ok", imported: items.length, ...res, message: `JSONから ${items.length}件を取り込みました（新規 ${res.added}件 / 更新 ${res.updated}件）。` };
  },
  setDataMode: async (mode) => {
    const useDemo = mode === "demo";
    const cur = readStore(KEYS.ACTIVITIES, []);
    if (!useDemo && (!Array.isArray(cur) || !cur.length)) throw new Error("取り込み済みデータがありません。CSV/JSONインポートまたは手動登録を行ってください。");
    writeStore(KEYS.USE_DEMO, useDemo);
    return { status: "ok", is_demo_mode: useDemo };
  },
  getGarminStatus: async () => ({ library_installed: false, authenticated: false, static_mode: true }),
  getProfile: async () => ({ profile: getProfileData() }),
  saveProfile: async (payload) => {
    const next = { ...getProfileData(), ...payload };
    writeStore(KEYS.PROFILE, next);
    return { status: "ok", profile: next };
  },
  getSettings: async () => {
    const s = getSettingsData();
    return {
      settings: {
        provider: s.provider,
        gemini_api_key_masked: maskSecret(s.gemini_api_key),
        has_gemini_key: Boolean(s.gemini_api_key),
        gemini_model: s.gemini_model,
        openai_api_key_masked: maskSecret(s.openai_api_key),
        has_openai_key: Boolean(s.openai_api_key),
        openai_model: s.openai_model,
      },
    };
  },
  saveSettings: async (payload) => {
    const cur = getSettingsData();
    const next = {
      ...cur,
      provider: payload.provider || cur.provider,
      gemini_model: payload.gemini_model || cur.gemini_model,
      openai_model: payload.openai_model || cur.openai_model,
      gemini_api_key: payload.gemini_api_key ? String(payload.gemini_api_key).trim() : cur.gemini_api_key,
      openai_api_key: payload.openai_api_key ? String(payload.openai_api_key).trim() : cur.openai_api_key,
    };
    writeStore(KEYS.SETTINGS, next);
    return localEngine.getSettings();
  },
  testLlm: async (payload) => {
    const cur = getSettingsData();
    const prov = payload.provider || cur.provider;
    if (prov === "builtin") return { status: "ok", message: "内蔵専門スポーツ科学AIが有効です（APIキー不要）。" };
    if (prov === "gemini") {
      const key = payload.gemini_api_key || cur.gemini_api_key;
      const model = payload.gemini_model || cur.gemini_model || "gemini-2.5-flash";
      if (!key) throw new Error("Gemini APIキーが未設定です。");
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "「接続テストOK」と短く返答してください" }] }] }),
      });
      if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
      return { status: "ok", message: "Gemini API接続成功！" };
    }
    if (prov === "openai") {
      const key = payload.openai_api_key || cur.openai_api_key;
      const model = payload.openai_model || cur.openai_model || "gpt-4o-mini";
      if (!key) throw new Error("OpenAI APIキーが未設定です。");
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: [{ role: "user", content: "接続テストOKと短く返答してください" }], max_tokens: 40 }),
      });
      if (!r.ok) throw new Error(`OpenAI HTTP ${r.status}`);
      return { status: "ok", message: "OpenAI API接続成功！" };
    }
    return { status: "ok", message: "設定確認完了" };
  },
  getCoachReport: async () => {
    const profile = getProfileData();
    const { activities, isDemo } = getActiveActivities();
    return { report: buildReport(profile, analyzePortfolio(activities, profile, isDemo)) };
  },
  generateWeeklyPlan: async (opts = {}) => {
    const profile = getProfileData();
    const { activities, isDemo } = getActiveActivities();
    return { plan: buildPlan(profile, analyzePortfolio(activities, profile, isDemo), opts) };
  },
  getChatHistory: async () => ({ history: readStore(KEYS.CHAT, []) }),
  clearChat: async () => {
    writeStore(KEYS.CHAT, []);
    return { status: "ok", history: [] };
  },
  sendChat: async (message) => {
    const profile = getProfileData();
    const { activities, isDemo } = getActiveActivities();
    const analysis = analyzePortfolio(activities, profile, isDemo);
    const settings = getSettingsData();
    const hist = readStore(KEYS.CHAT, []);
    const k = analysis.kpis || {};
    const telemetry = `走行距離28日:${k.total_distance_28d_km}km, クオリティ:${k.avg_quality_score}/100, ピッチ:${k.avg_cadence_spm}spm, 接地:${k.avg_gct_ms}ms, 上下動比:${k.avg_vr_pct}%, ACWR:${analysis.load_acwr?.acwr}`;
    let reply = "", engine = "内蔵専門スポーツ科学AI";
    if (settings.provider === "gemini" && settings.gemini_api_key) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${settings.gemini_model || "gemini-2.5-flash"}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": settings.gemini_api_key },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: `あなたはランニング生理学＆バイオメカニクス専門AIコーチです。Garmin数値(${telemetry})を引用して日本語で具体的に指導してください。` }] },
            contents: [{ role: "user", parts: [{ text: message }] }],
          }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        reply = d.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
        engine = `Gemini (${settings.gemini_model})`;
      } catch (e) {
        reply = `> ⚠ Gemini呼出失敗のため内蔵AIで応答 (${e.message})\n\n` + offlineReply(message, profile, analysis);
      }
    } else if (settings.provider === "openai" && settings.openai_api_key) {
      try {
        const r = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.openai_api_key}` },
          body: JSON.stringify({
            model: settings.openai_model || "gpt-4o-mini",
            messages: [
              { role: "system", content: `あなたはランニング専門AIコーチです。Garmin数値(${telemetry})に基づき日本語で具体的に回答してください。` },
              { role: "user", content: message },
            ],
          }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        reply = d.choices?.[0]?.message?.content || "";
        engine = `OpenAI (${settings.openai_model})`;
      } catch (e) {
        reply = `> ⚠ OpenAI呼出失敗のため内蔵AIで応答 (${e.message})\n\n` + offlineReply(message, profile, analysis);
      }
    } else {
      reply = offlineReply(message, profile, analysis);
    }
    const nextHist = [...hist, { role: "user", content: message }, { role: "assistant", content: reply, engine }].slice(-40);
    writeStore(KEYS.CHAT, nextHist);
    return { reply, engine, history: nextHist };
  },
};
