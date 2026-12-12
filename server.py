"""Local ThreadingHTTPServer backend & static SPA host for Garmin Run Lab AI."""

from __future__ import annotations

import argparse
import io
import json
import mimetypes
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

try:
    import segno
except ImportError:
    segno = None  # type: ignore[assignment]

from backend import ai_coach, analyzer, garmin_client, storage
from backend.models import Activity

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "docs"


def _is_virtual_subnet(ip: str) -> bool:
    """Deprioritize WSL/Hyper-V/Docker 172.16-31.x.x virtual adapters."""
    parts = ip.split(".")
    if len(parts) != 4:
        return True
    try:
        first, second = int(parts[0]), int(parts[1])
    except ValueError:
        return True
    return first == 172 and 16 <= second <= 31


def _read_public_tunnel_url() -> str | None:
    """Read active HTTPS tunnel URL from data/tunnel_url.txt if present."""
    tunnel_file = storage.DATA_DIR / "tunnel_url.txt"
    if not tunnel_file.is_file():
        return None
    try:
        text = tunnel_file.read_text(encoding="utf-8").strip()
    except OSError:
        return None
    if text.startswith("https://"):
        return text
    return None


def get_lan_urls(port: int) -> dict[str, Any]:
    """Detect local PC, Wi-Fi LAN, and active HTTPS tunnel URLs for smartphone access."""
    candidates: list[str] = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(0.3)
            s.connect(("8.8.8.8", 80))
            probe_ip = s.getsockname()[0]
            if probe_ip and not probe_ip.startswith("127."):
                candidates.append(probe_ip)
    except OSError:
        pass

    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip and not ip.startswith("127.") and not ip.startswith("169.254.") and ip not in candidates:
                candidates.append(ip)
    except OSError:
        pass

    # Prefer 192.168.* / 10.* over virtual 172.16-31.* subnets
    candidates.sort(key=lambda ip: (1 if _is_virtual_subnet(ip) else 0, 0 if ip.startswith("192.168.") else 1))
    lan_urls = [f"http://{ip}:{port}" for ip in candidates]
    local_url = f"http://127.0.0.1:{port}"
    primary_lan_url = lan_urls[0] if lan_urls else local_url
    public_url = _read_public_tunnel_url()
    return {
        "local_url": local_url,
        "primary_lan_url": primary_lan_url,
        "lan_urls": lan_urls,
        "public_url": public_url,
        "recommended_url": public_url or primary_lan_url,
        "port": port,
        "qr_available": segno is not None,
    }


def _analyze_current() -> tuple[Any, list[Activity], bool, dict[str, Any]]:
    profile = storage.get_profile()
    activities, is_demo = storage.get_active_activities()
    analysis = analyzer.analyze_portfolio(activities, profile, is_demo_mode=is_demo)
    return profile, activities, is_demo, analysis


class RunLabHandler(BaseHTTPRequestHandler):
    server_version = "GarminRunLabAI/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console logs clean and readable
        sys.stderr.write(f"[RunLab] {self.address_string()} - {format % args}\n")

    def _send_bytes(self, code: int, body: bytes, content_type: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(code, body, "application/json; charset=utf-8")

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(min(length, 15 * 1024 * 1024))
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {"data": data}
        except Exception:
            return {}

    def _serve_static(self, raw_path: str) -> None:
        rel = raw_path.lstrip("/") or "index.html"
        target = (STATIC_DIR / rel).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            target = STATIC_DIR / "index.html"
        if not target.is_file():
            self._send_json(404, {"error": "Static asset not found"})
            return

        mime, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".js":
            mime = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            mime = "text/html; charset=utf-8"
        elif target.name == "manifest.json" or target.suffix == ".webmanifest":
            mime = "application/manifest+json; charset=utf-8"
        elif target.suffix == ".png":
            mime = "image/png"
        elif mime and mime.startswith("text/"):
            mime = f"{mime}; charset=utf-8"
        elif not mime:
            mime = "application/octet-stream"

        self._send_bytes(200, target.read_bytes(), mime)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            if path == "/api/health":
                self._send_json(200, {"status": "ok", "service": "Garmin Run Lab AI"})
                return

            if path == "/api/network-info":
                port = self.server.server_address[1]
                self._send_json(200, get_lan_urls(port))
                return

            if path == "/api/mobile/qr.svg":
                if segno is None:
                    self._send_json(404, {"error": "QR generator (segno) not installed"})
                    return
                port = self.server.server_address[1]
                info = get_lan_urls(port)
                qr = segno.make(info["recommended_url"])
                buf = io.BytesIO()
                qr.save(buf, kind="svg", scale=6, border=2, dark="#0f172a", light="#ffffff")
                self._send_bytes(200, buf.getvalue(), "image/svg+xml; charset=utf-8")
                return

            if path == "/api/dashboard":
                profile, _, is_demo, analysis = _analyze_current()
                report = ai_coach.generate_coaching_report(profile, analysis)
                self._send_json(
                    200,
                    {
                        "profile": profile.to_dict(),
                        "analysis": analysis,
                        "quick_report": {
                            "headline": report["headline"],
                            "executive_summary": report["executive_summary"],
                            "top_issue": report["priority_issues"][0] if report["priority_issues"] else None,
                            "target_paces": report["target_paces"],
                        },
                        "is_demo_mode": is_demo,
                        "user_activity_count": len(storage.get_user_activities()),
                    },
                )
                return

            if path == "/api/activities":
                _, _, _, analysis = _analyze_current()
                self._send_json(200, {"activities": analysis["activities"], "is_demo_mode": analysis["is_demo_mode"]})
                return

            if path.startswith("/api/activities/"):
                act_id = path.split("/api/activities/", 1)[1].strip("/")
                _, _, _, analysis = _analyze_current()
                match = next((a for a in analysis["activities"] if a["id"] == act_id), None)
                if match is None:
                    self._send_json(404, {"error": "Activity not found"})
                    return
                self._send_json(200, {"activity": match})
                return

            if path == "/api/garmin/status":
                self._send_json(200, garmin_client.get_status())
                return

            if path == "/api/profile":
                self._send_json(200, {"profile": storage.get_profile().to_dict()})
                return

            if path == "/api/settings":
                self._send_json(200, {"settings": storage.get_settings().to_public_dict()})
                return

            if path == "/api/coach/report":
                profile, _, _, analysis = _analyze_current()
                report = ai_coach.generate_coaching_report(profile, analysis)
                self._send_json(200, {"report": report})
                return

            if path == "/api/coach/chat":
                self._send_json(200, {"history": storage.get_chat_history()})
                return

            if path.startswith("/api/"):
                self._send_json(404, {"error": f"Unknown API endpoint: {path}"})
                return

            self._serve_static(path)
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        body = self._read_json_body()

        try:
            if path == "/api/garmin/login":
                res = garmin_client.login(
                    email=str(body.get("email") or ""),
                    password=str(body.get("password") or ""),
                    remember=bool(body.get("remember", True)),
                    is_cn=bool(body.get("is_cn", False)),
                )
                code = 200 if res.get("status") != "error" else 400
                self._send_json(code, res)
                return

            if path == "/api/garmin/mfa":
                res = garmin_client.submit_mfa(
                    mfa_session_id=str(body.get("mfa_session_id") or ""),
                    code=str(body.get("code") or ""),
                )
                code = 200 if res.get("status") != "error" else 400
                self._send_json(code, res)
                return

            if path == "/api/garmin/logout":
                self._send_json(200, garmin_client.logout())
                return

            if path == "/api/garmin/sync":
                limit = int(body.get("limit") or 20)
                running_only = bool(body.get("running_only", True))
                res = garmin_client.sync_activities(limit=limit, running_only=running_only)
                code = 200 if res.get("status") == "ok" else 400
                self._send_json(code, res)
                return

            if path == "/api/garmin/health-api/pull":
                res = garmin_client.fetch_health_api(
                    endpoint_url=str(body.get("endpoint_url") or ""),
                    bearer_token=str(body.get("bearer_token") or ""),
                )
                code = 200 if res.get("status") == "ok" else 400
                self._send_json(code, res)
                return

            if path == "/api/activities/import/csv":
                csv_text = str(body.get("csv_text") or "")
                parsed_acts = garmin_client.parse_garmin_csv(csv_text)
                if not parsed_acts:
                    self._send_json(400, {"status": "error", "message": "CSVから有効なランニングデータを読み取れませんでした。"})
                    return
                added, updated = storage.upsert_user_activities(parsed_acts, switch_to_user_mode=True)
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "imported": len(parsed_acts),
                        "added": added,
                        "updated": updated,
                        "message": f"CSVから {len(parsed_acts)}件を取り込みました（新規 {added}件 / 更新 {updated}件）。",
                    },
                )
                return

            if path == "/api/activities/import/json":
                raw_json = body.get("json_payload") if "json_payload" in body else body
                try:
                    parsed_acts = garmin_client.parse_garmin_json(raw_json, source="garmin_health_api")
                except Exception as exc:
                    self._send_json(400, {"status": "error", "message": f"JSON解析エラー: {exc}"})
                    return
                if not parsed_acts:
                    self._send_json(400, {"status": "error", "message": "JSONから有効なランニングデータが見つかりませんでした。"})
                    return
                added, updated = storage.upsert_user_activities(parsed_acts, switch_to_user_mode=True)
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "imported": len(parsed_acts),
                        "added": added,
                        "updated": updated,
                        "message": f"JSONから {len(parsed_acts)}件を取り込みました（新規 {added}件 / 更新 {updated}件）。",
                    },
                )
                return

            if path == "/api/activities/manual":
                act = Activity.from_dict({**body, "source": "manual"})
                if act.distance_km <= 0 or act.duration_sec <= 0:
                    self._send_json(400, {"status": "error", "message": "距離(km)とタイムを入力してください。"})
                    return
                added, updated = storage.upsert_user_activities([act], switch_to_user_mode=True)
                self._send_json(200, {"status": "ok", "added": added, "updated": updated, "activity": act.to_dict()})
                return

            if path == "/api/data/mode":
                mode = str(body.get("mode") or "demo")
                use_demo = mode == "demo"
                if not use_demo and not storage.get_user_activities():
                    self._send_json(400, {"status": "error", "message": "ユーザーデータがありません。先にGarmin同期またはデータ登録を行ってください。"})
                    return
                storage.set_use_demo(use_demo)
                self._send_json(200, {"status": "ok", "is_demo_mode": use_demo})
                return

            if path == "/api/settings/test-llm":
                settings = storage.get_settings()
                # Allow testing unsaved input from modal
                if body.get("provider"):
                    settings = storage.AISettings.from_dict(
                        {
                            **settings.to_dict(),
                            "provider": body.get("provider"),
                            "gemini_api_key": body.get("gemini_api_key") or settings.gemini_api_key,
                            "gemini_model": body.get("gemini_model") or settings.gemini_model,
                            "openai_api_key": body.get("openai_api_key") or settings.openai_api_key,
                            "openai_model": body.get("openai_model") or settings.openai_model,
                        }
                    )
                res = ai_coach.test_llm_connection(settings)
                self._send_json(200 if res.get("status") == "ok" else 400, res)
                return

            if path == "/api/coach/plan":
                profile, _, _, analysis = _analyze_current()
                plan = ai_coach.generate_weekly_plan(profile, analysis, options=body)
                self._send_json(200, {"plan": plan})
                return

            if path == "/api/coach/chat":
                msg = str(body.get("message") or "").strip()
                if not msg:
                    self._send_json(400, {"error": "メッセージを入力してください。"})
                    return
                profile, _, _, analysis = _analyze_current()
                settings = storage.get_settings()
                history = storage.get_chat_history()
                res = ai_coach.chat_with_coach(msg, history, profile, analysis, settings)
                updated_history = storage.append_chat_messages(
                    [
                        {"role": "user", "content": msg},
                        {"role": "assistant", "content": res["reply"], "engine": res["engine"]},
                    ]
                )
                self._send_json(200, {**res, "history": updated_history})
                return

            self._send_json(404, {"error": f"Unknown POST endpoint: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        body = self._read_json_body()

        try:
            if path == "/api/profile":
                profile = storage.save_profile(body)
                self._send_json(200, {"status": "ok", "profile": profile.to_dict()})
                return
            if path == "/api/settings":
                settings = storage.save_settings(body)
                self._send_json(200, {"status": "ok", "settings": settings.to_public_dict()})
                return
            self._send_json(404, {"error": f"Unknown PUT endpoint: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        try:
            if path.startswith("/api/activities/"):
                act_id = path.split("/api/activities/", 1)[1].strip("/")
                ok = storage.delete_activity(act_id)
                if not ok:
                    self._send_json(404, {"error": "削除対象が見つかりません（デモデータは削除不可）"})
                    return
                self._send_json(200, {"status": "ok"})
                return
            if path == "/api/coach/chat":
                storage.clear_chat_history()
                self._send_json(200, {"status": "ok", "history": []})
                return
            self._send_json(404, {"error": f"Unknown DELETE endpoint: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def run_server(host: str = "0.0.0.0", port: int = 8765) -> None:
    storage.ensure_data_dir()
    server = ThreadingHTTPServer((host, port), RunLabHandler)
    info = get_lan_urls(port)
    print(f"Garmin Run Lab AI listening on {host}:{port}", flush=True)
    print(f"  PC URL     : {info['local_url']}", flush=True)
    print(f"  Mobile URL : {info['primary_lan_url']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Garmin Run Lab AI Server")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    run_server(host=args.host, port=args.port)
