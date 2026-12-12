/** Dual-mode API client: Python backend when available, seamless localEngine on GitHub Pages */
import { localEngine } from "./local_engine.js";

let _backendReadyPromise = null;
let _staticMode = false;

async function detectBackend() {
  if (_backendReadyPromise) return _backendReadyPromise;
  _backendReadyPromise = (async () => {
    if (window.location.hostname.endsWith("github.io") || window.location.protocol === "file:") {
      _staticMode = true;
      return false;
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      const res = await fetch("./api/health", { signal: ctrl.signal, cache: "no-store" });
      clearTimeout(timer);
      _staticMode = !res.ok;
      return res.ok;
    } catch {
      _staticMode = true;
      return false;
    }
  })();
  return _backendReadyPromise;
}

async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  if (!res.ok) {
    const errMsg = data.message || data.error || `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data;
}

async function call(serverFn, localFn) {
  const hasBackend = await detectBackend();
  return hasBackend ? serverFn() : localFn();
}

export const api = {
  isStaticMode: () => _staticMode,
  detectBackend,

  getNetworkInfo: () => call(() => requestJson("./api/network-info"), () => localEngine.getNetworkInfo()),
  getDashboard: () => call(() => requestJson("./api/dashboard"), () => localEngine.getDashboard()),
  getActivities: () => call(() => requestJson("./api/activities"), () => localEngine.getActivities()),
  deleteActivity: (id) =>
    call(
      () => requestJson(`./api/activities/${encodeURIComponent(id)}`, { method: "DELETE" }),
      () => localEngine.deleteActivity(id)
    ),
  addManualActivity: (payload) =>
    call(
      () => requestJson("./api/activities/manual", { method: "POST", body: JSON.stringify(payload) }),
      () => localEngine.addManualActivity(payload)
    ),
  importCsv: (csvText) =>
    call(
      () => requestJson("./api/activities/import/csv", { method: "POST", body: JSON.stringify({ csv_text: csvText }) }),
      () => localEngine.importCsv(csvText)
    ),
  importJson: (jsonPayload) =>
    call(
      () => requestJson("./api/activities/import/json", { method: "POST", body: JSON.stringify({ json_payload: jsonPayload }) }),
      () => localEngine.importJson(jsonPayload)
    ),
  setDataMode: (mode) =>
    call(
      () => requestJson("./api/data/mode", { method: "POST", body: JSON.stringify({ mode }) }),
      () => localEngine.setDataMode(mode)
    ),

  getGarminStatus: () => call(() => requestJson("./api/garmin/status"), () => localEngine.getGarminStatus()),
  garminLogin: (payload) =>
    call(
      () => requestJson("./api/garmin/login", { method: "POST", body: JSON.stringify(payload) }),
      async () => {
        throw new Error("GitHub Pages版ではGarmin Connect直接ログインは利用できません。CSVまたはJSONインポートをご利用ください。");
      }
    ),
  garminMfa: (payload) =>
    call(
      () => requestJson("./api/garmin/mfa", { method: "POST", body: JSON.stringify(payload) }),
      async () => {
        throw new Error("GitHub Pages版では利用できません。");
      }
    ),
  garminLogout: () => call(() => requestJson("./api/garmin/logout", { method: "POST", body: "{}" }), async () => ({ status: "ok" })),
  garminSync: (payload) =>
    call(
      () => requestJson("./api/garmin/sync", { method: "POST", body: JSON.stringify(payload) }),
      async () => {
        throw new Error("GitHub Pages版では利用できません。");
      }
    ),
  garminHealthPull: (payload) =>
    call(
      () => requestJson("./api/garmin/health-api/pull", { method: "POST", body: JSON.stringify(payload) }),
      async () => {
        throw new Error("GitHub Pages版ではブラウザCORS制限のためHealth API直接取得はできません。JSON貼り付けをご利用ください。");
      }
    ),

  getProfile: () => call(() => requestJson("./api/profile"), () => localEngine.getProfile()),
  saveProfile: (payload) =>
    call(
      () => requestJson("./api/profile", { method: "PUT", body: JSON.stringify(payload) }),
      () => localEngine.saveProfile(payload)
    ),
  getSettings: () => call(() => requestJson("./api/settings"), () => localEngine.getSettings()),
  saveSettings: (payload) =>
    call(
      () => requestJson("./api/settings", { method: "PUT", body: JSON.stringify(payload) }),
      () => localEngine.saveSettings(payload)
    ),
  testLlm: (payload) =>
    call(
      () => requestJson("./api/settings/test-llm", { method: "POST", body: JSON.stringify(payload) }),
      () => localEngine.testLlm(payload)
    ),

  getCoachReport: () => call(() => requestJson("./api/coach/report"), () => localEngine.getCoachReport()),
  generateWeeklyPlan: (options = {}) =>
    call(
      () => requestJson("./api/coach/plan", { method: "POST", body: JSON.stringify(options) }),
      () => localEngine.generateWeeklyPlan(options)
    ),
  getChatHistory: () => call(() => requestJson("./api/coach/chat"), () => localEngine.getChatHistory()),
  sendChat: (message) =>
    call(
      () => requestJson("./api/coach/chat", { method: "POST", body: JSON.stringify({ message }) }),
      () => localEngine.sendChat(message)
    ),
  clearChat: () => call(() => requestJson("./api/coach/chat", { method: "DELETE" }), () => localEngine.clearChat()),

  exportBackupJson: async () => {
    const res = await api.getActivities();
    const blob = new Blob([JSON.stringify(res.activities || [], null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `garmin-runlab-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  },
};
