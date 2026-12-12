/** View renderers for Garmin Run Lab AI */
import {
  escapeHtml,
  formatPace,
  renderBiomechTrendSvg,
  renderQualityRingSvg,
  renderRadarSvg,
  renderSpeedMechanicsScatterSvg,
  renderSplitsChartSvg,
  renderTrendDualSvg,
} from "./charts.js";

function badgeClassForType(type) {
  if (!type) return "badge";
  if (type.includes("インターバル")) return "badge badge-rose";
  if (type.includes("閾値") || type.includes("テンポ")) return "badge badge-amber";
  if (type.includes("ロング")) return "badge badge-violet";
  if (type.includes("ビルドアップ")) return "badge badge-cyan";
  return "badge badge-emerald";
}

function renderGaugeCard(title, unit, rating, idealText) {
  const val = rating?.value != null ? rating.value : "--";
  const pct = rating?.percentile || 0;
  return `
    <div class="gauge-card">
      <div class="gauge-top">
        <div>
          <div style="font-size:12px;color:var(--text-dim);font-weight:600;">${escapeHtml(title)}</div>
          <div class="num" style="font-size:21px;font-weight:800;">${val}<span style="font-size:12px;color:var(--text-dim);margin-left:3px;">${escapeHtml(unit)}</span></div>
        </div>
        <span class="badge gauge-badge" style="color:${rating?.color || "#64748b"};">${escapeHtml(rating?.label || "計測なし")}</span>
      </div>
      <div class="gauge-track">
        <div class="gauge-band-1"></div>
        <div class="gauge-band-2"></div>
        <div class="gauge-band-3"></div>
        <div class="gauge-band-4"></div>
        <div class="gauge-band-5"></div>
        ${rating?.value != null ? `<div class="gauge-marker" style="left:${Math.max(4, Math.min(96, pct))}%;"></div>` : ""}
      </div>
      <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(idealText)}</div>
    </div>
  `;
}

export function renderDashboardView(state) {
  const { dashboard } = state;
  if (!dashboard || !dashboard.analysis) return "";
  const a = dashboard.analysis;
  const k = a.kpis || {};
  const d80 = a.intensity_80_20 || {};
  const acwr = a.load_acwr || {};
  const quick = dashboard.quick_report || {};
  const acts = a.activities || [];

  const acwrColor =
    acwr.acwr > 1.5 ? "var(--rose)" : acwr.acwr > 1.3 ? "var(--amber)" : acwr.acwr >= 0.8 ? "var(--emerald)" : "var(--cyan)";

  return `
    <div class="kpi-grid">
      <div class="kpi-card kpi-sky">
        <div class="kpi-label">直近28日 走行距離</div>
        <div class="kpi-value">${k.total_distance_28d_km ?? 0} <span style="font-size:14px;font-weight:600;color:var(--text-dim);">km</span></div>
        <div class="kpi-meta">週平均 ${k.weekly_avg_km ?? 0} km ・ 直近7日 ${k.total_distance_7d_km ?? 0} km</div>
      </div>
      <div class="kpi-card kpi-mint">
        <div class="kpi-label">平均練習クオリティ</div>
        <div class="kpi-value" style="color:var(--cyan-deep);">${k.avg_quality_score ?? "--"} <span style="font-size:14px;color:var(--text-dim);">/ 100</span></div>
        <div class="kpi-meta">基準有酸素効率 EF: ${k.baseline_ef ?? "--"}</div>
      </div>
      <div class="kpi-card kpi-amber">
        <div class="kpi-label">負荷バランス (ACWR)</div>
        <div class="kpi-value" style="color:${acwrColor};">${acwr.acwr ?? "--"}</div>
        <div class="kpi-meta">${escapeHtml(acwr.zone || "")}</div>
      </div>
      <div class="kpi-card kpi-violet">
        <div class="kpi-label">平均ピッチ / 歩幅</div>
        <div class="kpi-value">${k.avg_cadence_spm ?? "--"} <span style="font-size:13px;color:var(--text-dim);">spm</span></div>
        <div class="kpi-meta">歩幅 ${k.avg_stride_m ?? "--"} m ・ 推定VO2max ${k.vo2max ?? "--"}</div>
      </div>
      <div class="kpi-card kpi-coral">
        <div class="kpi-label">接地時間 / 上下動比</div>
        <div class="kpi-value">${k.avg_gct_ms ?? "--"} <span style="font-size:13px;color:var(--text-dim);">ms</span></div>
        <div class="kpi-meta">上下動比 ${k.avg_vr_pct ?? "--"}% ・ 後半ドリフト ${k.avg_decoupling_pct ?? "--"}%</div>
      </div>
    </div>

    <div class="grid-asymmetric">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">練習クオリティ &amp; 有酸素効率（EF）推移</h3>
            <div class="card-sub">棒グラフ＝総合クオリティ / 緑線＝スピード÷心拍の効率推移（右肩上がりで走力向上）</div>
          </div>
        </div>
        ${renderTrendDualSvg(a.trends)}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">6軸 走力・フォームレーダー</h3>
            <div class="card-sub">走法タイプ: <strong style="color:var(--cyan-deep);">${escapeHtml(a.archetype?.label || "")}</strong></div>
          </div>
        </div>
        ${renderRadarSvg(a.radar_scores)}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">80/20 ポラライズド強度配分（直近28日）</h3>
            <div class="card-sub">${escapeHtml(d80.status || "")}</div>
          </div>
          <span class="badge ${d80.moderate_pct > 25 ? "badge-amber" : "badge-emerald"}">Z3比率 ${d80.moderate_pct ?? 0}%</span>
        </div>
        <div class="stacked-bar">
          <div class="stacked-seg" style="width:${d80.low_pct ?? 0}%;background:#10b981;" title="低強度 Z1-Z2"></div>
          <div class="stacked-seg" style="width:${d80.moderate_pct ?? 0}%;background:#f59e0b;" title="中強度 Z3"></div>
          <div class="stacked-seg" style="width:${d80.high_pct ?? 0}%;background:#f43f5e;" title="高強度 Z4-Z5"></div>
        </div>
        <div class="legend-row">
          <span><span class="legend-dot" style="background:#10b981;"></span>低強度 Z1-Z2: <strong>${d80.low_pct ?? 0}%</strong>（理想 75-80%）</span>
          <span><span class="legend-dot" style="background:#f59e0b;"></span>中強度 Z3: <strong>${d80.moderate_pct ?? 0}%</strong>（理想 &lt;15%）</span>
          <span><span class="legend-dot" style="background:#f43f5e;"></span>高強度 Z4-Z5: <strong>${d80.high_pct ?? 0}%</strong>（理想 15-20%）</span>
        </div>
        <p class="muted" style="margin:12px 0 0;font-size:12.5px;">${escapeHtml(d80.recommendation || "")}</p>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">専門AIコーチ クイック診断</h3>
          </div>
          <button class="btn-secondary" data-nav="coach">詳細アドバイスへ →</button>
        </div>
        <div class="coach-hero-banner">
          <div class="mascot-ring"><img src="./assets/coach-icon.jpg" alt="AIコーチ" /></div>
          <div style="font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(quick.headline || "")}</div>
        </div>
        <p style="margin:0 0 10px;font-size:13px;">${escapeHtml(quick.executive_summary || "")}</p>
        ${
          quick.top_issue
            ? `<div class="diag-item warn"><strong>最優先ポイント: ${escapeHtml(quick.top_issue.title)}</strong><br><span class="muted">${escapeHtml(quick.top_issue.action)}</span></div>`
            : ""
        }
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">直近のランニングログ（クリックで詳細テレメトリを表示）</h3>
          <div class="card-sub">全 ${acts.length} 件のアクティビティ</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>日付</th>
              <th>ワークアウト</th>
              <th>種別</th>
              <th>距離</th>
              <th>ペース</th>
              <th>平均心拍</th>
              <th>ピッチ</th>
              <th>歩幅</th>
              <th>上下動比</th>
              <th>接地時間</th>
              <th>クオリティ</th>
            </tr>
          </thead>
          <tbody>
            ${acts
              .map(
                (item) => `
              <tr class="activity-row" data-act-id="${escapeHtml(item.id)}">
                <td>${escapeHtml(item.start_time.slice(0, 10))}</td>
                <td style="font-weight:600;color:var(--text);">${escapeHtml(item.name)}</td>
                <td><span class="${badgeClassForType(item.workout_type)}">${escapeHtml(item.workout_type)}</span></td>
                <td>${item.distance_km.toFixed(1)} km</td>
                <td>${escapeHtml(item.pace_formatted)}/km</td>
                <td>${item.avg_hr ?? "--"} bpm</td>
                <td>${item.cadence_spm ?? "--"} spm</td>
                <td>${item.stride_length_m ? item.stride_length_m.toFixed(2) + " m" : "--"}</td>
                <td>${item.vertical_ratio_pct ? item.vertical_ratio_pct.toFixed(1) + "%" : "--"}</td>
                <td>${item.gct_ms ? Math.round(item.gct_ms) + " ms" : "--"}</td>
                <td><strong style="color:var(--cyan-deep);">${Math.round(item.quality_score)}</strong>/100</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderWorkoutDetailView(state) {
  const acts = state.dashboard?.analysis?.activities || [];
  if (!acts.length) {
    return `<div class="card">ワークアウトデータがありません。</div>`;
  }
  const selected = acts.find((x) => x.id === state.selectedActivityId) || acts[0];
  const sub = selected.sub_scores || {};
  const bio = selected.biomechanics_ratings || {};
  const fade = selected.late_form_fade || {};

  const subItems = [
    ["強度適正 (25%)", sub.intensity, "#0ea5e9"],
    ["有酸素効率 EF (20%)", sub.efficiency, "#10b981"],
    ["心拍安定性 Pa:Hr (20%)", sub.cardiac_stability, "#8b5cf6"],
    ["バイオメカニクス (20%)", sub.biomechanics, "#f59e0b"],
    ["終盤フォーム維持 (15%)", sub.form_stability, "#3b82f6"],
  ];

  const metrics = [
    { key: "pace", label: "ペース" },
    { key: "hr", label: "心拍" },
    { key: "gct", label: "接地時間" },
    { key: "vr", label: "上下動比" },
    { key: "cadence", label: "ピッチ" },
  ];

  return `
    <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;">
      <div style="flex:1;min-width:260px;">
        <label style="margin:0;">
          <span>分析するワークアウトを選択</span>
          <select id="workoutSelector">
            ${acts
              .map(
                (a) =>
                  `<option value="${escapeHtml(a.id)}" ${a.id === selected.id ? "selected" : ""}>${escapeHtml(a.start_time.slice(0, 10))} | ${escapeHtml(a.name)} (${a.distance_km.toFixed(1)}km ・ ${Math.round(a.quality_score)}点)</option>`
              )
              .join("")}
          </select>
        </label>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <button id="btnAskAboutWorkout" class="btn-primary">この練習をAIコーチに相談</button>
        ${selected.source !== "demo" ? `<button id="btnDeleteWorkout" class="btn-danger" data-id="${escapeHtml(selected.id)}">削除</button>` : ""}
      </div>
    </div>

    <div class="grid-asymmetric">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">${escapeHtml(selected.name)}</h3>
            <div class="card-sub">${escapeHtml(selected.start_time.slice(0, 16).replace("T", " "))} ・ <span class="${badgeClassForType(selected.workout_type)}">${escapeHtml(selected.workout_type)}</span></div>
          </div>
          <div class="num" style="font-size:13px;color:var(--text-dim);">
            ${selected.distance_km.toFixed(2)} km / ${escapeHtml(selected.duration_formatted)} / ${escapeHtml(selected.pace_formatted)}/km
          </div>
        </div>
        <div class="quality-hero">
          ${renderQualityRingSvg(selected.quality_score)}
          <div class="subscore-list">
            ${subItems
              .map(
                ([label, val, col]) => `
              <div class="subscore-row">
                <span class="muted">${label}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round(val || 0)}%;background:${col};"></div></div>
                <strong class="num" style="text-align:right;">${Math.round(val || 0)}</strong>
              </div>`
              )
              .join("")}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">自動診断サマリー</h3>
          <span class="badge badge-cyan">ドリフト ${selected.aerobic_decoupling_pct ?? "--"}%</span>
        </div>
        <ul class="diag-list">
          ${(selected.highlights || []).map((h) => `<li class="diag-item good">✓ ${escapeHtml(h)}</li>`).join("")}
          ${(selected.warnings || []).map((w) => `<li class="diag-item warn">! ${escapeHtml(w)}</li>`).join("")}
          ${!(selected.highlights?.length || selected.warnings?.length) ? `<li class="diag-item good">${escapeHtml(selected.summary_jp)}</li>` : ""}
        </ul>
        <div class="muted" style="margin-top:12px;font-size:12px;">
          終盤25%フォーム変化: 接地時間 <strong>${fade.delta_gct_ms != null ? (fade.delta_gct_ms >= 0 ? "+" : "") + fade.delta_gct_ms + "ms" : "--"}</strong> ／
          上下動比 <strong>${fade.delta_vr_pct != null ? (fade.delta_vr_pct >= 0 ? "+" : "") + fade.delta_vr_pct + "%" : "--"}</strong> ／
          ピッチ <strong>${fade.delta_cadence_spm != null ? (fade.delta_cadence_spm >= 0 ? "+" : "") + fade.delta_cadence_spm + "spm" : "--"}</strong>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Garmin ランニングダイナミクス 5段階評価</h3>
        <span class="muted" style="font-size:12px;">左(赤)=要改善 → 右(紫)=エリート水準</span>
      </div>
      <div class="gauge-grid">
        ${renderGaugeCard("平均ピッチ", "spm", bio.cadence, "理想目安: 175〜188 spm（ペースに応じて上昇）")}
        ${renderGaugeCard("接地時間 (GCT)", "ms", bio.gct, "理想目安: 210〜245 ms（短いほど反発効率◎）")}
        ${renderGaugeCard("上下動比", "%", bio.vertical_ratio, "理想目安: 8.2%以下（跳ねロスの少なさ）")}
        ${renderGaugeCard("上下動", "cm", bio.vertical_oscillation, "理想目安: 7.0〜9.0 cm")}
        ${renderGaugeCard("左右接地バランス (L%)", "%", bio.gct_balance, "理想目安: 49.0〜51.0%（左右均等）")}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">1kmラップ テレメトリ推移</h3>
          <div class="card-sub">棒グラフにマウスを重ねると各ラップの全バイオメカニクス数値を確認できます</div>
        </div>
        <div class="pill-toggle">
          ${metrics
            .map(
              (m) =>
                `<button class="metric-chip ${state.splitMetrics.includes(m.key) ? "active" : ""}" data-split-metric="${m.key}">${m.label}</button>`
            )
            .join("")}
        </div>
      </div>
      ${renderSplitsChartSvg(selected.splits, state.splitMetrics)}
    </div>
  `;
}

export function renderBiomechanicsView(state) {
  const a = state.dashboard?.analysis;
  if (!a) return "";
  const acwr = a.load_acwr || {};
  const drills = a.drills || [];

  return `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">接地時間 &amp; 上下動比 28日推移</h3>
            <div class="card-sub">どちらも右肩下がり（数値減少）になるほどランニングエコノミーが向上</div>
          </div>
        </div>
        ${renderBiomechTrendSvg(a.trends)}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">スピード × ピッチ特性マップ</h3>
            <div class="card-sub">${escapeHtml(a.archetype?.label || "")}: ${escapeHtml(a.archetype?.description || "")}</div>
          </div>
        </div>
        ${renderSpeedMechanicsScatterSvg(a.speed_mechanics)}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">急性・慢性トレーニング負荷比率（ACWR）モニター</h3>
          <div class="card-sub">${escapeHtml(acwr.advice || "")}</div>
        </div>
        <span class="badge ${acwr.acwr > 1.3 ? "badge-amber" : "badge-emerald"}">ACWR ${acwr.acwr ?? "--"}</span>
      </div>
      <div class="form-grid-3">
        <div class="kpi-card kpi-sky">
          <div class="kpi-label">急性負荷（直近7日）</div>
          <div class="kpi-value">${acwr.acute_7d ?? 0}</div>
        </div>
        <div class="kpi-card kpi-violet">
          <div class="kpi-label">慢性負荷（4週平均）</div>
          <div class="kpi-value">${acwr.chronic_weekly_28d ?? 0}</div>
        </div>
        <div class="kpi-card kpi-mint">
          <div class="kpi-label">最適適応スイートスポット</div>
          <div class="kpi-value" style="font-size:20px;color:var(--emerald-deep);">0.80 〜 1.30</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">あなたの弱点指標に基づく処方ドリル</h3>
          <div class="card-sub">Garminの接地時間・上下動比・終盤フォーム低下・左右差から自動選定</div>
        </div>
      </div>
      <div class="grid-2">
        ${drills
          .map(
            (d) => `
          <div class="drill-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong style="font-size:14.5px;color:var(--cyan-deep);">${escapeHtml(d.title)}</strong>
              <span class="badge ${d.priority === "高" ? "badge-rose" : "badge-cyan"}">優先度: ${escapeHtml(d.priority)}</span>
            </div>
            <div style="font-size:12px;color:var(--amber-deep);margin-bottom:6px;font-weight:600;">改善ターゲット: ${escapeHtml(d.target_metric)}</div>
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px;">実施頻度: ${escapeHtml(d.frequency)}</div>
            <p style="margin:0;font-size:13px;">${escapeHtml(d.how_to)}</p>
          </div>`
          )
          .join("")}
      </div>
    </div>
  `;
}

function formatSimpleMarkdown(text) {
  const esc = escapeHtml(text || "");
  return esc
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^#### (.+)$/gm, "<h4>$1</h4>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/^- (.+)$/gm, "<li>$1</li>")
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/\n/g, "<br>");
}

export function renderCoachView(state) {
  const report = state.coachReport;
  const plan = state.weeklyPlan;
  const history = state.chatHistory || [];
  const profile = state.dashboard?.profile || {};
  const aiProvider = state.settings?.provider || "builtin";
  const engineLabel =
    aiProvider === "gemini" && state.settings?.has_gemini_key
      ? `Gemini (${state.settings.gemini_model})`
      : aiProvider === "openai" && state.settings?.has_openai_key
        ? `OpenAI (${state.settings.openai_model})`
        : "内蔵専門スポーツ科学AI";

  return `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">総合AIコーチング診断</h3>
            <div class="card-sub">${escapeHtml(report?.headline || "解析中...")}</div>
          </div>
          <span class="badge badge-cyan">${escapeHtml(engineLabel)}</span>
        </div>
        ${
          report
            ? `
          <p style="margin:0 0 12px;">${escapeHtml(report.executive_summary)}</p>
          <div style="margin-bottom:12px;">
            <strong style="font-size:12.5px;color:var(--emerald-deep);">現在の強み</strong>
            <ul class="diag-list" style="margin-top:6px;">
              ${(report.strengths || []).map((s) => `<li class="diag-item good">${escapeHtml(s)}</li>`).join("")}
            </ul>
          </div>
          <div>
            <strong style="font-size:12.5px;color:var(--amber-deep);">優先改善ボトルネック</strong>
            <ul class="diag-list" style="margin-top:6px;">
              ${(report.priority_issues || [])
                .map(
                  (i) =>
                    `<li class="diag-item warn"><strong>${escapeHtml(i.title)}</strong>（${escapeHtml(i.evidence)}）<br><span class="muted">${escapeHtml(i.action)}</span></li>`
                )
                .join("")}
            </ul>
          </div>
          <div style="margin-top:14px;padding:11px 13px;border-radius:11px;background:#f0f9ff;border:1px solid rgba(14,165,233,0.18);font-size:12.5px;">
            <strong>推奨ペース帯:</strong>
            E ${escapeHtml(report.target_paces?.easy)}/km ｜
            M ${escapeHtml(report.target_paces?.marathon)}/km ｜
            T ${escapeHtml(report.target_paces?.threshold)}/km ｜
            I ${escapeHtml(report.target_paces?.interval)}/km
          </div>
        `
            : `<div class="muted">読み込み中...</div>`
        }
      </div>

      <div class="card chat-shell">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h3 class="card-title">対話型 専門AIランニングコーチ</h3>
            <div class="card-sub">あなたのGarmin指標をすべて参照して回答します</div>
          </div>
          <button id="btnClearChat" class="btn-secondary" style="padding:5px 10px;font-size:11.5px;">履歴クリア</button>
        </div>

        <div id="chatMessages" class="chat-messages">
          ${
            history.length
              ? history
                  .map((m) =>
                    m.role === "user"
                      ? `<div class="chat-row user"><div class="chat-bubble user">${escapeHtml(m.content)}</div></div>`
                      : `<div class="chat-row assistant"><div class="chat-avatar"><img src="./assets/coach-icon.jpg" alt="AIコーチ" /></div><div class="chat-bubble assistant">${formatSimpleMarkdown(m.content)}</div></div>`
                  )
                  .join("")
              : `<div class="chat-row assistant"><div class="chat-avatar"><img src="./assets/coach-icon.jpg" alt="AIコーチ" /></div><div class="chat-bubble assistant">こんにちは！あなたの直近Garminデータを解析済みです。練習の質、上下動比・接地時間の改善、次のポイント練習など何でも質問してください。</div></div>`
          }
        </div>

        <div class="chat-chips">
          <button class="chip-btn" data-prompt="直近の練習の質を詳しく評価して">直近の練習を評価</button>
          <button class="chip-btn" data-prompt="上下動比と接地時間を改善するには？">上下動比＆接地改善</button>
          <button class="chip-btn" data-prompt="心拍ゾーンと80/20配分はどう調整すべき？">心拍＆80/20配分</button>
          <button class="chip-btn" data-prompt="今週のおすすめポイント練習は？">次のポイント練習</button>
        </div>

        <form id="chatForm" class="chat-input-row">
          <input id="chatInput" type="text" placeholder="例: 後半15km以降で接地時間が伸びるのを防ぐには？" required />
          <button id="btnSendChat" type="submit" class="btn-primary">送信</button>
        </form>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">来週の適応型トレーニングプラン</h3>
          <div class="card-sub">${escapeHtml(plan?.summary || "")}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select id="planFocusSelect" style="width:auto;">
            <option value="balanced" ${state.planOptions.focus === "balanced" ? "selected" : ""}>バランス（LT閾値重視）</option>
            <option value="speed" ${state.planOptions.focus === "speed" ? "selected" : ""}>スピード（VO2max＆接地反発）</option>
            <option value="recovery" ${state.planOptions.focus === "recovery" ? "selected" : ""}>疲労抜き（有酸素ベース重視）</option>
          </select>
          <select id="planDaysSelect" style="width:auto;">
            ${[3, 4, 5, 6]
              .map((d) => `<option value="${d}" ${(state.planOptions.weekly_days || profile.weekly_days || 4) == d ? "selected" : ""}>週${d}日</option>`)
              .join("")}
          </select>
          <button id="btnRegenPlan" class="btn-primary">プラン再生成</button>
        </div>
      </div>

      <div class="plan-grid">
        ${(plan?.days || [])
          .map(
            (d) => `
          <div class="plan-day ${d.type === "休養" ? "rest" : ""}">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:15px;">${escapeHtml(d.day)}曜日</strong>
              <span class="${badgeClassForType(d.type)}">${escapeHtml(d.type)}</span>
            </div>
            <div style="font-weight:700;color:var(--cyan-deep);font-size:13.5px;">${escapeHtml(d.title)}</div>
            <div style="font-size:12px;color:var(--text-dim);">ペース: ${escapeHtml(d.target_pace)}<br>心拍: ${escapeHtml(d.target_hr_bpm)}</div>
            <div class="plan-focus-box">
              <strong>意識:</strong> ${escapeHtml(d.form_focus)}
            </div>
            <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(d.reason)}</div>
          </div>`
          )
          .join("")}
      </div>
    </div>
  `;
}

export function renderSyncView(state) {
  const gs = state.garminStatus || {};
  const isDemo = state.dashboard?.is_demo_mode;
  const userCount = state.dashboard?.user_activity_count || 0;
  const subtab = state.syncSubtab || (state.isStaticMode ? "csv" : "connect");

  return `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <div>
        <h3 class="card-title">Garminデータ連携 &amp; データソース切替</h3>
        <div class="card-sub">現在の表示モード: <strong>${isDemo ? "デモデータ (20件)" : `あなたのデータ (${userCount}件)`}</strong>${state.isStaticMode ? " ・ GitHub Pages スタンドアロンモード（ブラウザ保存）" : ""}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="btnExportJson" class="btn-secondary">JSON書き出し</button>
        <button id="btnSwitchDemo" class="btn-secondary" ${isDemo ? "disabled" : ""}>デモデータ表示</button>
        <button id="btnSwitchUser" class="btn-primary" ${!isDemo || userCount === 0 ? "disabled" : ""}>同期済みデータ表示 (${userCount}件)</button>
      </div>
    </div>

    <div class="subtabs">
      <button class="subtab-btn ${subtab === "connect" ? "active" : ""}" data-sync-tab="connect">1. Garmin Connect API 同期</button>
      <button class="subtab-btn ${subtab === "health" ? "active" : ""}" data-sync-tab="health">2. 公式 Garmin Health API / JSON</button>
      <button class="subtab-btn ${subtab === "csv" ? "active" : ""}" data-sync-tab="csv">3. CSVインポート &amp; 手動登録</button>
    </div>

    ${
      subtab === "connect"
        ? state.isStaticMode
          ? `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">GitHub Pages（静的ブラウザ版）でのGarminデータ取り込み</h3>
          <span class="badge badge-cyan">ブラウザ完結モード</span>
        </div>
        <div class="info-callout">
          GitHub Pages上ではセキュリティ（CORS）の仕様上、Garmin Connectへの直接パスワードログインは行えません。以下のいずれかの方法であなたのGarminデータをスマホ／PCから取り込めます：
        </div>
        <ul style="margin:0 0 14px;padding-left:20px;line-height:1.8;">
          <li><strong>方法1（一番カンタン）:</strong> Garmin Connect Webで書き出したCSVを<strong>「3. CSVインポート &amp; 手動登録」</strong>タブから読み込む</li>
          <li><strong>方法2（PCで同期→スマホへ転送）:</strong> PCローカル版でGarmin同期後、上の<strong>「JSON書き出し」</strong>で保存したファイルをスマホの<strong>「2. JSON貼り付け」</strong>で取り込む</li>
          <li><strong>方法3:</strong> <strong>「3. 手動登録」</strong>から日々の心拍・ピッチ・接地時間・上下動比を入力して蓄積する</li>
        </ul>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button class="btn-primary" data-sync-tab="csv">CSVインポート &amp; 手動登録へ →</button>
          <button class="btn-secondary" data-sync-tab="health">JSON貼り付けへ →</button>
        </div>
      </div>`
          : `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Garmin Connect アカウント連携</h3>
              <div class="card-sub">ライブラリ: ${gs.library_installed ? `garminconnect ${escapeHtml(gs.library_version || "")} インストール済み` : "未インストール"}</div>
            </div>
            <span class="badge ${gs.authenticated ? "badge-emerald" : "badge-amber"}">${gs.authenticated ? `接続中: ${escapeHtml(gs.display_name || "Garmin")}` : "未ログイン"}</span>
          </div>

          <div class="info-callout">
            ログインにはGarmin公式SSOのOAuthセッション（<code>garminconnect</code>）を使用します。パスワードは一切保存せず、セッション有効化時にのみ使用します（MFA 2段階認証対応）。
          </div>

          ${
            !gs.authenticated
              ? `
            <form id="garminLoginForm">
              <label class="field-block">
                <span>Garmin Connect メールアドレス</span>
                <input type="email" name="email" placeholder="runner@example.com" required />
              </label>
              <label class="field-block">
                <span>パスワード</span>
                <input type="password" name="password" required />
              </label>
              <label class="inline-check">
                <input type="checkbox" name="remember" checked />
                <span>OAuthトークンのみローカル保存（次回パスワード不要）</span>
              </label>
              <button type="submit" class="btn-primary">Garmin Connect にログイン</button>
            </form>

            ${
              state.mfaSessionId
                ? `
              <form id="garminMfaForm" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
                <label class="field-block">
                  <span>2段階認証（MFA）コード</span>
                  <input type="text" name="code" placeholder="メールまたはアプリの6桁コード" required />
                </label>
                <button type="submit" class="btn-primary">MFA認証を完了</button>
              </form>`
                : ""
            }
          `
              : `
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <button id="btnGarminLogout" class="btn-danger">ログアウト &amp; トークン削除</button>
            </div>
          `
          }
          <div id="garminAuthMsg" class="muted" style="margin-top:10px;font-size:12.5px;"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">ランニングデータ（ラップ・ダイナミクス含む）同期</h3>
              <div class="card-sub">心拍・ペース・ピッチ・歩幅・上下動比・接地時間・1kmスプリットを一括取得</div>
            </div>
          </div>
          <form id="garminSyncForm">
            <label class="field-block">
              <span>取得件数（直近アクティビティ）</span>
              <select name="limit">
                <option value="10">直近 10件</option>
                <option value="20" selected>直近 20件</option>
                <option value="35">直近 35件</option>
                <option value="50">直近 50件</option>
              </select>
            </label>
            <label class="inline-check">
              <input type="checkbox" name="running_only" checked />
              <span>ランニング系アクティビティのみ取得（トレイル・トラック・トレッドミル含む）</span>
            </label>
            <button type="submit" class="btn-primary" ${!gs.authenticated ? "disabled" : ""}>今すぐGarminから同期して分析</button>
          </form>
          <div id="garminSyncMsg" class="muted" style="margin-top:12px;font-size:12.5px;"></div>
        </div>
      </div>`
        : subtab === "health"
          ? `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">公式 Garmin Health API / Wellness JSON 取得</h3>
          </div>
          <div class="info-callout">
            法人・開発者向けの公式 Garmin Health API（または独自プロキシサーバー）のエンドポイントURLとBearerトークンを指定してActivity Summary/Details JSONを直接取得できます。
          </div>
          <form id="healthApiForm">
            <label class="field-block">
              <span>APIエンドポイント URL</span>
              <input type="url" name="endpoint_url" placeholder="https://apis.garmin.com/wellness-api/rest/activities..." required />
            </label>
            <label class="field-block">
              <span>Bearer トークン</span>
              <input type="password" name="bearer_token" placeholder="OAuth2 Access Token" />
            </label>
            <button type="submit" class="btn-primary">Health APIから取得</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Garmin JSON 貼り付けインポート</h3>
          </div>
          <form id="jsonPasteForm">
            <label class="field-block">
              <span>Garmin Activity Summary / Details JSON</span>
              <textarea name="json_text" rows="7" placeholder='[{"activityName":"Morning Run","distance":10000,"duration":3000,"averageHR":150,...}]'></textarea>
            </label>
            <button type="submit" class="btn-primary">JSONを解析して取り込む</button>
          </form>
        </div>
      </div>`
          : `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Garmin Connect CSV インポート（日本語・英語両対応）</h3>
          </div>
          <div id="csvDropzone" class="dropzone">
            <div style="font-weight:700;margin-bottom:4px;">Activities.csv をクリックまたはドロップ</div>
            <div class="muted" style="font-size:12px;">Garmin Connect Webの「アクティビティ」一覧右上の「CSVエクスポート」に対応</div>
            <input id="csvFileInput" type="file" accept=".csv,text/csv" hidden />
          </div>
          <div id="csvStatusMsg" class="muted" style="margin-top:10px;font-size:12.5px;"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">練習データ 手動登録</h3>
          </div>
          <form id="manualForm" class="form-grid">
            <label class="full-span">
              <span>練習名</span>
              <input type="text" name="name" value="ポイント練習ラン" required />
            </label>
            <label>
              <span>日時</span>
              <input type="datetime-local" name="start_time" required />
            </label>
            <label>
              <span>距離 (km)</span>
              <input type="number" step="0.01" name="distance_km" value="10.0" required />
            </label>
            <label>
              <span>タイム (例 48:30 または 1:25:00)</span>
              <input type="text" name="duration_str" value="48:30" required />
            </label>
            <label>
              <span>平均心拍 (bpm)</span>
              <input type="number" name="avg_hr" value="156" />
            </label>
            <label>
              <span>平均ピッチ (spm)</span>
              <input type="number" step="0.1" name="cadence_spm" value="178" />
            </label>
            <label>
              <span>平均歩幅 (m)</span>
              <input type="number" step="0.01" name="stride_length_m" value="1.15" />
            </label>
            <label>
              <span>上下動比 (%)</span>
              <input type="number" step="0.1" name="vertical_ratio_pct" value="8.4" />
            </label>
            <label>
              <span>接地時間 (ms)</span>
              <input type="number" name="gct_ms" value="238" />
            </label>
            <div class="full-span">
              <button type="submit" class="btn-primary">手動データを登録して分析</button>
            </div>
          </form>
        </div>
      </div>`
    }
  `;
}
