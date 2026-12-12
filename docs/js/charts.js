/** Pure SVG interactive chart renderers for Garmin Run Lab AI (Bright Light Theme) */

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatPace(sec) {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "--:--";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function renderQualityRingSvg(score, size = 132) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 50;
  const cx = 64;
  const cy = 64;
  const circ = 2 * Math.PI * r;
  const dash = (s / 100) * circ;
  const color = s >= 85 ? "#7c3aed" : s >= 75 ? "#0ea5e9" : s >= 65 ? "#10b981" : "#f59e0b";

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 128 128" aria-label="練習クオリティスコア ${Math.round(s)}">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="11" />
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="11"
        stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
        transform="rotate(-90 ${cx} ${cy})" />
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#0f172a" font-size="28" font-weight="800">${Math.round(s)}</text>
      <text x="${cx}" y="${cy + 18}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="700">/ 100 点</text>
    </svg>
  `;
}

export function renderTrendDualSvg(trends) {
  if (!trends || trends.length === 0) {
    return `<div class="muted" style="padding:24px;text-align:center;">トレンドを表示するデータがありません</div>`;
  }
  const w = 660;
  const h = 235;
  const padL = 38;
  const padR = 42;
  const padT = 22;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const n = trends.length;
  const stepX = plotW / Math.max(1, n);
  const barW = Math.min(22, Math.max(8, stepX * 0.52));

  const efs = trends.map((t) => t.ef).filter((v) => v != null);
  const minEf = efs.length ? Math.min(...efs) * 0.92 : 1.0;
  const maxEf = efs.length ? Math.max(...efs) * 1.06 : 2.0;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    const qVal = Math.round(100 - i * 25);
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e2e8f0" />`;
    grid += `<text x="${padL - 7}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10" font-weight="600">${qVal}</text>`;
  }

  let bars = "";
  const efPts = [];
  let labels = "";

  trends.forEach((t, idx) => {
    const cx = padL + idx * stepX + stepX / 2;
    const q = Math.max(0, Math.min(100, t.quality_score || 0));
    const bh = (q / 100) * plotH;
    const by = padT + plotH - bh;
    const tip = escapeHtml(
      `<strong>${t.name}</strong><br>${t.date} ・ ${t.distance_km}km (${t.pace_formatted}/km)<br>クオリティ: ${q.toFixed(0)}点` +
        (t.ef ? `<br>有酸素効率(EF): ${t.ef.toFixed(3)}` : "")
    );
    bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="5"
      fill="rgba(14,165,233,0.22)" stroke="#0284c7" stroke-width="1" class="svg-hover" data-tip="${tip}" />`;

    if (t.ef != null && maxEf > minEf) {
      const ey = padT + plotH - ((t.ef - minEf) / (maxEf - minEf)) * plotH;
      efPts.push({ cx, ey, tip });
    }
    if (n <= 10 || idx % 2 === 0 || idx === n - 1) {
      labels += `<text x="${cx.toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="#64748b" font-size="10" font-weight="600">${escapeHtml(t.short_date)}</text>`;
    }
  });

  let linePath = "";
  let dots = "";
  if (efPts.length > 0) {
    linePath = efPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.ey.toFixed(1)}`).join(" ");
    dots = efPts
      .map(
        (p) =>
          `<circle cx="${p.cx.toFixed(1)}" cy="${p.ey.toFixed(1)}" r="4.3" fill="#10b981" stroke="#ffffff" stroke-width="1.8" class="svg-hover" data-tip="${p.tip}" />`
      )
      .join("");
  }

  return `
    <svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      ${grid}
      ${bars}
      ${linePath ? `<path d="${linePath}" fill="none" stroke="#10b981" stroke-width="2.6" stroke-linejoin="round" />` : ""}
      ${dots}
      ${labels}
      <text x="${padL}" y="12" fill="#0284c7" font-size="10.5" font-weight="700">■ クオリティスコア (0-100)</text>
      <text x="${w - padR}" y="12" text-anchor="end" fill="#059669" font-size="10.5" font-weight="700">● 有酸素効率 EF</text>
    </svg>
  `;
}

export function renderRadarSvg(radarScores) {
  if (!radarScores || radarScores.length < 3) return "";
  const size = 280;
  const cx = 140;
  const cy = 140;
  const rMax = 84;
  const n = radarScores.length;

  const angleAt = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const ptAt = (i, ratio) => {
    const a = angleAt(i);
    return [cx + Math.cos(a) * rMax * ratio, cy + Math.sin(a) * rMax * ratio];
  };

  let rings = "";
  [0.25, 0.5, 0.75, 1.0].forEach((ratio) => {
    const pts = Array.from({ length: n }, (_, i) => ptAt(i, ratio).map((v) => v.toFixed(1)).join(",")).join(" ");
    rings += `<polygon points="${pts}" fill="none" stroke="#e2e8f0" stroke-width="1.2" />`;
  });

  let spokes = "";
  let labels = "";
  const polyPts = [];

  radarScores.forEach((item, i) => {
    const [ox, oy] = ptAt(i, 1.0);
    spokes += `<line x1="${cx}" y1="${cy}" x2="${ox.toFixed(1)}" y2="${oy.toFixed(1)}" stroke="#e2e8f0" stroke-width="1.1" />`;

    const ratio = Math.max(0.08, Math.min(1.0, (item.score || 0) / 100));
    const [px, py] = ptAt(i, ratio);
    polyPts.push(`${px.toFixed(1)},${py.toFixed(1)}`);

    const [lx, ly] = ptAt(i, 1.24);
    const anchor = Math.abs(lx - cx) < 12 ? "middle" : lx > cx ? "start" : "end";
    labels += `<text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}" fill="#1e293b" font-size="10.5" font-weight="700">${escapeHtml(item.axis)}</text>`;
    labels += `<text x="${lx.toFixed(1)}" y="${(ly + 16).toFixed(1)}" text-anchor="${anchor}" fill="#0284c7" font-size="10.5" font-weight="800">${Math.round(item.score)}</text>`;
  });

  return `
    <svg viewBox="0 0 ${size} ${size}" class="svg-chart" style="max-width:290px;margin:0 auto;">
      ${rings}
      ${spokes}
      <polygon points="${polyPts.join(" ")}" fill="rgba(14,165,233,0.20)" stroke="#0ea5e9" stroke-width="2.4" />
      ${radarScores
        .map((item, i) => {
          const [px, py] = ptAt(i, Math.max(0.08, Math.min(1.0, (item.score || 0) / 100)));
          const tip = escapeHtml(`${item.axis}: <strong>${item.score} / 100</strong>`);
          return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="#0ea5e9" stroke="#ffffff" stroke-width="1.6" class="svg-hover" data-tip="${tip}" />`;
        })
        .join("")}
      ${labels}
    </svg>
  `;
}

export function renderSplitsChartSvg(splits, activeMetrics = ["pace", "hr", "gct"]) {
  if (!splits || splits.length === 0) {
    return `<div class="muted" style="padding:24px;text-align:center;">このアクティビティにはラップ(1kmスプリット)データがありません</div>`;
  }
  const w = 720;
  const h = 250;
  const padL = 44;
  const padR = 44;
  const padT = 22;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const n = splits.length;
  const stepX = plotW / Math.max(1, n);
  const barW = Math.min(26, Math.max(8, stepX * 0.48));

  const paces = splits.map((s) => s.pace_sec_per_km).filter((v) => v != null);
  const minP = paces.length ? Math.min(...paces) - 18 : 200;
  const maxP = paces.length ? Math.max(...paces) + 18 : 420;

  const hrs = splits.map((s) => s.avg_hr).filter((v) => v != null);
  const minH = hrs.length ? Math.min(...hrs) - 10 : 110;
  const maxH = hrs.length ? Math.max(...hrs) + 8 : 195;

  const gcts = splits.map((s) => s.gct_ms).filter((v) => v != null);
  const minG = gcts.length ? Math.min(...gcts) - 10 : 200;
  const maxG = gcts.length ? Math.max(...gcts) + 10 : 280;

  const vrs = splits.map((s) => s.vertical_ratio_pct).filter((v) => v != null);
  const minV = vrs.length ? Math.min(...vrs) - 0.8 : 6.5;
  const maxV = vrs.length ? Math.max(...vrs) + 0.8 : 10.5;

  const cads = splits.map((s) => s.cadence_spm).filter((v) => v != null);
  const minC = cads.length ? Math.min(...cads) - 6 : 160;
  const maxC = cads.length ? Math.max(...cads) + 6 : 195;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e2e8f0" />`;
  }
  if (paces.length) {
    grid += `<text x="${padL - 6}" y="${padT + 8}" text-anchor="end" fill="#0284c7" font-size="10" font-weight="700">${formatPace(minP)}</text>`;
    grid += `<text x="${padL - 6}" y="${padT + plotH}" text-anchor="end" fill="#0284c7" font-size="10" font-weight="700">${formatPace(maxP)}</text>`;
  }
  if (hrs.length && activeMetrics.includes("hr")) {
    grid += `<text x="${w - padR + 6}" y="${padT + 8}" text-anchor="start" fill="#e11d48" font-size="10" font-weight="700">${Math.round(maxH)}bpm</text>`;
    grid += `<text x="${w - padR + 6}" y="${padT + plotH}" text-anchor="start" fill="#e11d48" font-size="10" font-weight="700">${Math.round(minH)}bpm</text>`;
  }

  let paceBars = "";
  let xLabels = "";
  const hrPts = [];
  const gctPts = [];
  const vrPts = [];
  const cadPts = [];

  splits.forEach((s, idx) => {
    const cx = padL + idx * stepX + stepX / 2;
    const tip = escapeHtml(
      `<strong>Lap ${s.lap_index} (${s.distance_km}km)</strong><br>` +
        `ペース: ${formatPace(s.pace_sec_per_km)}/km ・ 心拍: ${s.avg_hr ?? "--"}bpm<br>` +
        `ピッチ: ${s.cadence_spm ?? "--"}spm ・ 歩幅: ${s.stride_length_m ?? "--"}m<br>` +
        `接地: ${s.gct_ms ?? "--"}ms ・ 上下動比: ${s.vertical_ratio_pct ?? "--"}%`
    );

    if (activeMetrics.includes("pace") && s.pace_sec_per_km != null && maxP > minP) {
      const ratio = 1 - (s.pace_sec_per_km - minP) / (maxP - minP);
      const bh = Math.max(8, ratio * plotH);
      const by = padT + plotH - bh;
      paceBars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4"
        fill="rgba(14,165,233,0.22)" stroke="#0284c7" class="svg-hover" data-tip="${tip}" />`;
    }

    if (activeMetrics.includes("hr") && s.avg_hr != null && maxH > minH) {
      const y = padT + plotH - ((s.avg_hr - minH) / (maxH - minH)) * plotH;
      hrPts.push({ cx, y, tip });
    }
    if (activeMetrics.includes("gct") && s.gct_ms != null && maxG > minG) {
      const y = padT + plotH - ((s.gct_ms - minG) / (maxG - minG)) * plotH;
      gctPts.push({ cx, y, tip });
    }
    if (activeMetrics.includes("vr") && s.vertical_ratio_pct != null && maxV > minV) {
      const y = padT + plotH - ((s.vertical_ratio_pct - minV) / (maxV - minV)) * plotH;
      vrPts.push({ cx, y, tip });
    }
    if (activeMetrics.includes("cadence") && s.cadence_spm != null && maxC > minC) {
      const y = padT + plotH - ((s.cadence_spm - minC) / (maxC - minC)) * plotH;
      cadPts.push({ cx, y, tip });
    }

    if (n <= 12 || idx % 2 === 0 || idx === n - 1) {
      xLabels += `<text x="${cx.toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="#64748b" font-size="10" font-weight="600">${s.lap_index}km</text>`;
    }
  });

  const drawSeries = (pts, color) => {
    if (!pts.length) return "";
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const dots = pts
      .map((p) => `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="${color}" stroke="#ffffff" stroke-width="1.5" class="svg-hover" data-tip="${p.tip}" />`)
      .join("");
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" />${dots}`;
  };

  return `
    <svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      ${grid}
      ${paceBars}
      ${drawSeries(hrPts, "#f43f5e")}
      ${drawSeries(gctPts, "#f59e0b")}
      ${drawSeries(vrPts, "#8b5cf6")}
      ${drawSeries(cadPts, "#10b981")}
      ${xLabels}
    </svg>
  `;
}

export function renderBiomechTrendSvg(trends) {
  if (!trends || !trends.length) return "";
  const w = 640;
  const h = 210;
  const padL = 42;
  const padR = 42;
  const padT = 22;
  const padB = 32;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const n = trends.length;

  const gcts = trends.map((t) => t.gct_ms).filter((v) => v != null);
  const vrs = trends.map((t) => t.vertical_ratio_pct).filter((v) => v != null);
  const minG = gcts.length ? Math.min(...gcts) - 10 : 200;
  const maxG = gcts.length ? Math.max(...gcts) + 10 : 280;
  const minV = vrs.length ? Math.min(...vrs) - 0.6 : 6.5;
  const maxV = vrs.length ? Math.max(...vrs) + 0.6 : 10.5;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e2e8f0" />`;
  }

  const gPts = [];
  const vPts = [];
  let labels = "";
  trends.forEach((t, idx) => {
    const cx = padL + (plotW * (idx + 0.5)) / Math.max(1, n);
    const tip = escapeHtml(
      `<strong>${t.name}</strong><br>${t.date} ・ ${t.pace_formatted}/km<br>接地時間: ${t.gct_ms ?? "--"}ms / 上下動比: ${t.vertical_ratio_pct ?? "--"}%`
    );
    if (t.gct_ms != null && maxG > minG) {
      const y = padT + plotH - ((t.gct_ms - minG) / (maxG - minG)) * plotH;
      gPts.push({ cx, y, tip });
    }
    if (t.vertical_ratio_pct != null && maxV > minV) {
      const y = padT + plotH - ((t.vertical_ratio_pct - minV) / (maxV - minV)) * plotH;
      vPts.push({ cx, y, tip });
    }
    if (n <= 10 || idx % 3 === 0 || idx === n - 1) {
      labels += `<text x="${cx.toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="#64748b" font-size="10" font-weight="600">${escapeHtml(t.short_date)}</text>`;
    }
  });

  const pathOf = (pts) => (pts.length ? pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.y.toFixed(1)}`).join(" ") : "");

  return `
    <svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      ${grid}
      ${gPts.length ? `<path d="${pathOf(gPts)}" fill="none" stroke="#f59e0b" stroke-width="2.5" />` : ""}
      ${vPts.length ? `<path d="${pathOf(vPts)}" fill="none" stroke="#8b5cf6" stroke-width="2.5" />` : ""}
      ${gPts.map((p) => `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#f59e0b" stroke="#ffffff" stroke-width="1.5" class="svg-hover" data-tip="${p.tip}" />`).join("")}
      ${vPts.map((p) => `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#8b5cf6" stroke="#ffffff" stroke-width="1.5" class="svg-hover" data-tip="${p.tip}" />`).join("")}
      ${labels}
      <text x="${padL}" y="12" fill="#d97706" font-size="10.5" font-weight="700">● 接地時間 (ms) [${Math.round(minG)}-${Math.round(maxG)}]</text>
      <text x="${w - padR}" y="12" text-anchor="end" fill="#7c3aed" font-size="10.5" font-weight="700">● 上下動比 (%) [${minV.toFixed(1)}-${maxV.toFixed(1)}]</text>
    </svg>
  `;
}

export function renderSpeedMechanicsScatterSvg(points) {
  if (!points || !points.length) return "";
  const w = 580;
  const h = 210;
  const padL = 44;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const paces = points.map((p) => p.pace_sec);
  const cads = points.map((p) => p.cadence_spm);
  const minP = Math.min(...paces) - 10;
  const maxP = Math.max(...paces) + 10;
  const minC = Math.min(...cads) - 4;
  const maxC = Math.max(...cads) + 4;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    const cVal = Math.round(maxC - ((maxC - minC) * i) / 4);
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e2e8f0" />`;
    grid += `<text x="${padL - 7}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10" font-weight="600">${cVal}</text>`;
  }

  const dots = points
    .map((p) => {
      const x = padL + ((maxP - p.pace_sec) / Math.max(1, maxP - minP)) * plotW;
      const y = padT + plotH - ((p.cadence_spm - minC) / Math.max(1, maxC - minC)) * plotH;
      const tip = escapeHtml(
        `<strong>${p.name}</strong><br>ペース: ${p.pace_formatted}/km<br>ピッチ: ${p.cadence_spm}spm ・ 歩幅: ${p.stride_length_m ?? "--"}m`
      );
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="rgba(14,165,233,0.85)" stroke="#ffffff" stroke-width="1.8" class="svg-hover" data-tip="${tip}" />`;
    })
    .join("");

  return `
    <svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      ${grid}
      ${dots}
      <text x="${padL}" y="${h - 10}" fill="#64748b" font-size="10" font-weight="600">遅い (${formatPace(maxP)}/km)</text>
      <text x="${w - padR}" y="${h - 10}" text-anchor="end" fill="#0284c7" font-size="10" font-weight="700">速い (${formatPace(minP)}/km) →</text>
      <text x="${padL}" y="12" fill="#334155" font-size="10.5" font-weight="700">縦軸: ピッチ (spm) × 横軸: スピード</text>
    </svg>
  `;
}
