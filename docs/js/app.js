/** Main SPA controller for Garmin Run Lab AI */
import { api } from "./api.js";
import {
  renderBiomechanicsView,
  renderCoachView,
  renderDashboardView,
  renderSyncView,
  renderWorkoutDetailView,
} from "./components.js";

const state = {
  activeTab: "dashboard",
  syncSubtab: null,
  isStaticMode: false,
  dashboard: null,
  selectedActivityId: null,
  splitMetrics: ["pace", "hr", "gct"],
  coachReport: null,
  weeklyPlan: null,
  planOptions: { focus: "balanced", weekly_days: 4 },
  chatHistory: [],
  garminStatus: null,
  settings: null,
  mfaSessionId: null,
};

function showToast(msg, duration = 3200) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.hidden = true;
  }, duration);
}

function setupTooltipDelegation() {
  const tipEl = document.getElementById("chartTooltip");
  const showAt = (target, clientX, clientY) => {
    tipEl.innerHTML = target.getAttribute("data-tip") || "";
    tipEl.hidden = false;
    const x = Math.max(10, Math.min(window.innerWidth - 250, clientX + 12));
    const y = Math.max(10, Math.min(window.innerHeight - 120, clientY + 12));
    tipEl.style.left = `${x}px`;
    tipEl.style.top = `${y}px`;
  };
  document.addEventListener("mousemove", (e) => {
    const target = e.target.closest?.("[data-tip]");
    if (!target) {
      tipEl.hidden = true;
      return;
    }
    showAt(target, e.clientX, e.clientY);
  });
  document.addEventListener("click", (e) => {
    const target = e.target.closest?.("[data-tip]");
    if (!target) {
      tipEl.hidden = true;
      return;
    }
    showAt(target, e.clientX, e.clientY);
  });
}

function updateTopbarBadge() {
  const pill = document.getElementById("modeBadge");
  const txt = document.getElementById("modeBadgeText");
  const isDemo = state.dashboard?.is_demo_mode ?? true;
  pill.className = `status-pill ${isDemo ? "demo" : "live"}`;
  txt.textContent = isDemo ? "デモデータ表示中" : "Garmin実データ表示中";
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  document.querySelectorAll(".tab-view").forEach((view) => {
    view.classList.toggle("active", view.id === `tab-${tab}`);
  });
  renderActiveTab();
}

function renderActiveTab() {
  if (!state.dashboard) return;
  if (state.activeTab === "dashboard") {
    const el = document.getElementById("tab-dashboard");
    el.innerHTML = renderDashboardView(state);
    bindDashboardEvents(el);
  } else if (state.activeTab === "workout") {
    const el = document.getElementById("tab-workout");
    el.innerHTML = renderWorkoutDetailView(state);
    bindWorkoutEvents(el);
  } else if (state.activeTab === "biomechanics") {
    const el = document.getElementById("tab-biomechanics");
    el.innerHTML = renderBiomechanicsView(state);
  } else if (state.activeTab === "coach") {
    const el = document.getElementById("tab-coach");
    el.innerHTML = renderCoachView(state);
    bindCoachEvents(el);
  } else if (state.activeTab === "sync") {
    const el = document.getElementById("tab-sync");
    el.innerHTML = renderSyncView(state);
    bindSyncEvents(el);
  }
}

function bindDashboardEvents(root) {
  root.querySelectorAll(".activity-row").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedActivityId = row.dataset.actId;
      switchTab("workout");
    });
  });
  root.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.nav));
  });
}

function bindWorkoutEvents(root) {
  const sel = root.querySelector("#workoutSelector");
  if (sel) {
    sel.addEventListener("change", () => {
      state.selectedActivityId = sel.value;
      renderActiveTab();
    });
  }
  root.querySelectorAll("[data-split-metric]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.splitMetric;
      if (state.splitMetrics.includes(m)) {
        if (state.splitMetrics.length > 1) {
          state.splitMetrics = state.splitMetrics.filter((x) => x !== m);
        }
      } else {
        state.splitMetrics = [...state.splitMetrics, m];
      }
      renderActiveTab();
    });
  });
  const askBtn = root.querySelector("#btnAskAboutWorkout");
  if (askBtn) {
    askBtn.addEventListener("click", async () => {
      const acts = state.dashboard?.analysis?.activities || [];
      const current = acts.find((x) => x.id === state.selectedActivityId) || acts[0];
      switchTab("coach");
      if (current) {
        await sendCoachMessage(`直近の「${current.name}」（${current.distance_km}km / ${current.pace_formatted}/km）の質とフォーム改善点を詳しく教えてください`);
      }
    });
  }
  const delBtn = root.querySelector("#btnDeleteWorkout");
  if (delBtn) {
    delBtn.addEventListener("click", async () => {
      try {
        await api.deleteActivity(delBtn.dataset.id);
        showToast("ワークアウトを削除しました");
        await refreshAll();
      } catch (err) {
        showToast(err.message);
      }
    });
  }
}

async function sendCoachMessage(message) {
  if (!message.trim()) return;
  state.chatHistory = [...state.chatHistory, { role: "user", content: message }];
  renderActiveTab();
  const msgBox = document.getElementById("chatMessages");
  if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

  try {
    const res = await api.sendChat(message);
    state.chatHistory = res.history || state.chatHistory;
    renderActiveTab();
    const box2 = document.getElementById("chatMessages");
    if (box2) box2.scrollTop = box2.scrollHeight;
  } catch (err) {
    showToast(`AI応答エラー: ${err.message}`);
  }
}

function bindCoachEvents(root) {
  const form = root.querySelector("#chatForm");
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = root.querySelector("#chatInput");
      const msg = input.value.trim();
      if (!msg) return;
      input.value = "";
      await sendCoachMessage(msg);
    });
  }
  root.querySelectorAll("[data-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => sendCoachMessage(btn.dataset.prompt));
  });
  const clearBtn = root.querySelector("#btnClearChat");
  if (clearBtn) {
    clearBtn.addEventListener("click", async () => {
      await api.clearChat();
      state.chatHistory = [];
      renderActiveTab();
    });
  }
  const regenBtn = root.querySelector("#btnRegenPlan");
  if (regenBtn) {
    regenBtn.addEventListener("click", async () => {
      const focus = root.querySelector("#planFocusSelect").value;
      const weekly_days = Number(root.querySelector("#planDaysSelect").value);
      state.planOptions = { focus, weekly_days };
      const res = await api.generateWeeklyPlan(state.planOptions);
      state.weeklyPlan = res.plan;
      showToast("週間トレーニングプランを再生成しました");
      renderActiveTab();
    });
  }
}

function bindSyncEvents(root) {
  root.querySelectorAll("[data-sync-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.syncSubtab = btn.dataset.syncTab;
      renderActiveTab();
    });
  });

  const btnExport = root.querySelector("#btnExportJson");
  if (btnExport) {
    btnExport.addEventListener("click", async () => {
      await api.exportBackupJson();
      showToast("ランニングデータをJSONで書き出しました");
    });
  }

  const btnDemo = root.querySelector("#btnSwitchDemo");
  if (btnDemo) {
    btnDemo.addEventListener("click", async () => {
      await api.setDataMode("demo");
      await refreshAll();
      showToast("デモデータに切り替えました");
    });
  }
  const btnUser = root.querySelector("#btnSwitchUser");
  if (btnUser) {
    btnUser.addEventListener("click", async () => {
      await api.setDataMode("user");
      await refreshAll();
      showToast("同期済みデータに切り替えました");
    });
  }

  const loginForm = root.querySelector("#garminLoginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(loginForm);
      const msgEl = root.querySelector("#garminAuthMsg");
      msgEl.textContent = "Garmin SSOにログイン中...";
      try {
        const res = await api.garminLogin({
          email: fd.get("email"),
          password: fd.get("password"),
          remember: fd.get("remember") === "on",
        });
        if (res.status === "mfa_required") {
          state.mfaSessionId = res.mfa_session_id;
          showToast("2段階認証コードを入力してください");
        } else {
          state.mfaSessionId = null;
          showToast(res.message);
        }
        state.garminStatus = await api.getGarminStatus();
        renderActiveTab();
      } catch (err) {
        msgEl.textContent = err.message;
        showToast(err.message);
      }
    });
  }

  const mfaForm = root.querySelector("#garminMfaForm");
  if (mfaForm) {
    mfaForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = new FormData(mfaForm).get("code");
      try {
        const res = await api.garminMfa({ mfa_session_id: state.mfaSessionId, code });
        state.mfaSessionId = null;
        state.garminStatus = await api.getGarminStatus();
        showToast(res.message);
        renderActiveTab();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  const logoutBtn = root.querySelector("#btnGarminLogout");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      await api.garminLogout();
      state.garminStatus = await api.getGarminStatus();
      showToast("Garminセッションを解除しました");
      renderActiveTab();
    });
  }

  const syncForm = root.querySelector("#garminSyncForm");
  if (syncForm) {
    syncForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(syncForm);
      const msgEl = root.querySelector("#garminSyncMsg");
      msgEl.textContent = "ランニングデータとラップ詳細を同期中...";
      try {
        const res = await api.garminSync({
          limit: Number(fd.get("limit") || 20),
          running_only: fd.get("running_only") === "on",
        });
        showToast(res.message);
        await refreshAll();
        switchTab("dashboard");
      } catch (err) {
        msgEl.textContent = err.message;
        showToast(err.message);
      }
    });
  }

  const healthForm = root.querySelector("#healthApiForm");
  if (healthForm) {
    healthForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(healthForm);
      try {
        const res = await api.garminHealthPull({
          endpoint_url: fd.get("endpoint_url"),
          bearer_token: fd.get("bearer_token"),
        });
        showToast(res.message);
        await refreshAll();
        switchTab("dashboard");
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  const jsonForm = root.querySelector("#jsonPasteForm");
  if (jsonForm) {
    jsonForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const txt = new FormData(jsonForm).get("json_text");
      try {
        const parsed = JSON.parse(String(txt));
        const res = await api.importJson(parsed);
        showToast(res.message);
        await refreshAll();
        switchTab("dashboard");
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  const dropzone = root.querySelector("#csvDropzone");
  const fileInput = root.querySelector("#csvFileInput");
  if (dropzone && fileInput) {
    const handleFile = async (file) => {
      const text = await file.text();
      try {
        const res = await api.importCsv(text);
        showToast(res.message);
        await refreshAll();
        switchTab("dashboard");
      } catch (err) {
        root.querySelector("#csvStatusMsg").textContent = err.message;
        showToast(err.message);
      }
    };
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("dragover", (e) => e.preventDefault());
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      if (e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files?.[0]) handleFile(fileInput.files[0]);
    });
  }

  const manualForm = root.querySelector("#manualForm");
  if (manualForm) {
    const dtInput = manualForm.querySelector('input[name="start_time"]');
    if (dtInput && !dtInput.value) {
      const now = new Date();
      now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
      dtInput.value = now.toISOString().slice(0, 16);
    }
    manualForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(manualForm);
      const durParts = String(fd.get("duration_str") || "45:00")
        .split(":")
        .map(Number);
      let durSec = 2700;
      if (durParts.length === 2) durSec = durParts[0] * 60 + durParts[1];
      if (durParts.length === 3) durSec = durParts[0] * 3600 + durParts[1] * 60 + durParts[2];

      try {
        await api.addManualActivity({
          name: fd.get("name"),
          start_time: fd.get("start_time"),
          distance_km: Number(fd.get("distance_km")),
          duration_sec: durSec,
          avg_hr: Number(fd.get("avg_hr")) || null,
          cadence_spm: Number(fd.get("cadence_spm")) || null,
          stride_length_m: Number(fd.get("stride_length_m")) || null,
          vertical_ratio_pct: Number(fd.get("vertical_ratio_pct")) || null,
          gct_ms: Number(fd.get("gct_ms")) || null,
        });
        showToast("手動ワークアウトを登録しました");
        await refreshAll();
        switchTab("dashboard");
      } catch (err) {
        showToast(err.message);
      }
    });
  }
}

function setupModals() {
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close).hidden = true;
    });
  });

  // Profile Modal
  document.getElementById("btnOpenProfile").addEventListener("click", () => {
    const p = state.dashboard?.profile || {};
    const form = document.getElementById("profileForm");
    ["name", "age", "max_hr", "resting_hr", "lthr", "goal_race", "goal_time", "weekly_days"].forEach((k) => {
      if (form.elements[k] && p[k] != null) form.elements[k].value = p[k];
    });
    document.getElementById("profileModal").hidden = false;
  });

  document.getElementById("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api.saveProfile({
      name: fd.get("name"),
      age: Number(fd.get("age")),
      max_hr: Number(fd.get("max_hr")),
      resting_hr: Number(fd.get("resting_hr")),
      lthr: Number(fd.get("lthr")),
      goal_race: fd.get("goal_race"),
      goal_time: fd.get("goal_time"),
      weekly_days: Number(fd.get("weekly_days")),
    });
    document.getElementById("profileModal").hidden = true;
    showToast("プロフィールを保存し再分析しました");
    await refreshAll();
  });

  // AI Settings Modal
  const toggleProviderFields = () => {
    const prov = document.getElementById("aiProviderSelect").value;
    document.getElementById("geminiFields").style.display = prov === "gemini" ? "block" : "none";
    document.getElementById("openaiFields").style.display = prov === "openai" ? "block" : "none";
  };
  document.getElementById("aiProviderSelect").addEventListener("change", toggleProviderFields);

  document.getElementById("btnOpenAiSettings").addEventListener("click", async () => {
    const res = await api.getSettings();
    state.settings = res.settings;
    const s = res.settings;
    const form = document.getElementById("aiForm");
    form.elements.provider.value = s.provider || "builtin";
    form.elements.gemini_model.value = s.gemini_model || "gemini-2.5-flash";
    form.elements.openai_model.value = s.openai_model || "gpt-4o-mini";
    form.elements.gemini_api_key.value = "";
    form.elements.openai_api_key.value = "";
    document.getElementById("geminiKeyHint").textContent = s.has_gemini_key ? `(設定済み: ${s.gemini_api_key_masked})` : "(未設定)";
    document.getElementById("openaiKeyHint").textContent = s.has_openai_key ? `(設定済み: ${s.openai_api_key_masked})` : "(未設定)";
    document.getElementById("aiTestResult").hidden = true;
    toggleProviderFields();
    document.getElementById("aiModal").hidden = false;
  });

  document.getElementById("btnTestLlm").addEventListener("click", async () => {
    const fd = new FormData(document.getElementById("aiForm"));
    const out = document.getElementById("aiTestResult");
    out.hidden = false;
    out.className = "test-result";
    out.textContent = "接続テスト中...";
    try {
      const res = await api.testLlm({
        provider: fd.get("provider"),
        gemini_api_key: fd.get("gemini_api_key"),
        gemini_model: fd.get("gemini_model"),
        openai_api_key: fd.get("openai_api_key"),
        openai_model: fd.get("openai_model"),
      });
      out.className = "test-result ok";
      out.textContent = res.message;
    } catch (err) {
      out.className = "test-result err";
      out.textContent = err.message;
    }
  });

  document.getElementById("aiForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const res = await api.saveSettings({
      provider: fd.get("provider"),
      gemini_api_key: fd.get("gemini_api_key"),
      gemini_model: fd.get("gemini_model"),
      openai_api_key: fd.get("openai_api_key"),
      openai_model: fd.get("openai_model"),
    });
    state.settings = res.settings;
    document.getElementById("aiModal").hidden = true;
    showToast("AIエンジン設定を保存しました");
    renderActiveTab();
  });

  // Mobile / Android QR Modal
  document.getElementById("btnOpenMobile").addEventListener("click", async () => {
    document.getElementById("mobileModal").hidden = false;
    try {
      const info = await api.getNetworkInfo();
      const targetUrl = info.recommended_url || info.public_url || info.primary_lan_url || info.local_url;
      document.getElementById("mobileUrlInput").value = targetUrl;
      const qrBox = document.getElementById("mobileQrBox");
      const qrImg = document.getElementById("mobileQrImg");
      if (info.qr_available) {
        if (qrBox) qrBox.style.display = "grid";
        if (qrImg) qrImg.src = `./api/mobile/qr.svg?t=${Date.now()}`;
      } else if (qrBox) {
        qrBox.style.display = "none";
      }
      const statusEl = document.getElementById("mobileModeStatus");
      if (statusEl) {
        if (state.isStaticMode) {
          statusEl.innerHTML = "<strong>GitHub Pages / 公開URLモード</strong><br>そのままAndroidのChromeで開いて「アプリをインストール」からホーム画面に追加できます。";
        } else if (info.public_url) {
          statusEl.innerHTML = "<strong>HTTPSトンネル接続中（4G/5G・Wi-Fi対応）</strong><br>ファイアウォール設定不要です。QRコードを読み取るか下のURLをAndroidのChromeで開いてください。";
        } else {
          statusEl.innerHTML = "<strong>ローカルWi-Fi接続モード</strong><br>PCと同じWi-Fiに接続してQRコードを読み取るか、URLをChromeで開いてください。";
        }
      }
    } catch (err) {
      showToast(`URL取得エラー: ${err.message}`);
    }
  });

  document.getElementById("btnCopyMobileUrl").addEventListener("click", async () => {
    const input = document.getElementById("mobileUrlInput");
    try {
      await navigator.clipboard.writeText(input.value);
      showToast("スマホ用URLをコピーしました");
    } catch {
      input.select();
      document.execCommand("copy");
      showToast("スマホ用URLをコピーしました");
    }
  });
}

async function refreshAll() {
  await api.detectBackend();
  state.isStaticMode = api.isStaticMode();

  const [dash, rep, plan, chat, gStatus, settingsRes] = await Promise.all([
    api.getDashboard(),
    api.getCoachReport(),
    api.generateWeeklyPlan(state.planOptions),
    api.getChatHistory(),
    api.getGarminStatus(),
    api.getSettings(),
  ]);
  state.dashboard = dash;
  state.coachReport = rep.report;
  state.weeklyPlan = plan.plan;
  state.chatHistory = chat.history || [];
  state.garminStatus = gStatus;
  state.settings = settingsRes.settings;

  const acts = dash.analysis?.activities || [];
  if (acts.length && !acts.some((a) => a.id === state.selectedActivityId)) {
    state.selectedActivityId = acts[0].id;
  }

  document.getElementById("loadingBanner").hidden = true;
  updateTopbarBadge();
  renderActiveTab();
}

async function init() {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  setupTooltipDelegation();
  setupModals();

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("modeBadge").addEventListener("click", () => switchTab("sync"));

  try {
    await refreshAll();
  } catch (err) {
    document.getElementById("loadingBanner").textContent = `読み込みエラー: ${err.message}`;
  }
}

init();
