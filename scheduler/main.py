import asyncio
import json
import os
import re
import secrets
import sqlite3
import smtplib
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Literal


import psycopg
from fastapi import FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from psycopg.rows import dict_row
from pydantic import BaseModel, EmailStr, Field


MUSIC_DB_PATH = Path(os.getenv("SCHEDULER_DB", "/data/scheduler.sqlite3"))
BOOKING_DATABASE_URL = os.getenv("BOOKING_DATABASE_URL", "").strip()
MUSIC_DIR = Path(os.getenv("MUSIC_DIR", "/data/music"))
BASE_URL = os.getenv("PUBLIC_BASE_URL", "https://teams.solucionesunifix.cl").rstrip("/")
MUSIC_ACTIVE_TTL_SECONDS = max(60, int(os.getenv("MUSIC_ACTIVE_TTL_SECONDS", "14400")))
INTERNAL_TO = os.getenv("SCHEDULE_INTERNAL_TO", "soporte@unifix.cl")
INTERNAL_CC = os.getenv("SCHEDULE_INTERNAL_CC", "daniel.jeldres@unifix.cl")
SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", SMTP_USER or "soporte@unifix.cl")
SMTP_TLS = os.getenv("SMTP_TLS", "true").lower() in {"1", "true", "yes", "on"}
BOOKING_TOKEN_TTL_HOURS = max(1, int(os.getenv("BOOKING_TOKEN_TTL_HOURS", "12")))

BUSINESS_DAYS = {0, 1, 2, 3, 4}
SLOTS = ["09:00", "10:00", "11:00", "12:00", "15:00", "16:00", "17:00"]
RUT_PATTERN = re.compile(r"^[0-9]{1,2}\.?[0-9]{3}\.?[0-9]{3}-?[0-9kK]$")
PHONE_PATTERN = re.compile(r"^[+0-9][0-9\s()+-]{7,20}$")
ROOM_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
MAX_TRACK_BYTES = int(os.getenv("MAX_TRACK_BYTES", str(80 * 1024 * 1024)))

JWT_APP_ID = os.getenv("JWT_APP_ID", "xscale-teams-v1").strip()
JWT_APP_SECRET = os.getenv("JWT_APP_SECRET", "").strip()


class IntakeRequest(BaseModel):
    first_name: str = Field(min_length=2, max_length=60)
    last_name: str = Field(min_length=2, max_length=60)
    rut: str = Field(min_length=7, max_length=16)
    email: EmailStr
    phone: str = Field(min_length=8, max_length=24)
    reason: str = Field(min_length=5, max_length=1000)


class BookingRequest(BaseModel):
    day: date
    slot: str
    booking_token: str = Field(min_length=24, max_length=120)


class MusicControlRequest(BaseModel):
    room: str = Field(min_length=1, max_length=100)
    action: Literal["play", "pause", "stop", "next", "prev", "volume"]
    track_id: str | None = None
    volume: int | None = Field(default=None, ge=0, le=100)


@contextmanager
def music_db():
    MUSIC_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(MUSIC_DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


@contextmanager
def booking_db():
    if not BOOKING_DATABASE_URL:
        raise RuntimeError("BOOKING_DATABASE_URL is not configured")
    conn = psycopg.connect(BOOKING_DATABASE_URL, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_music_db() -> None:
    MUSIC_DIR.mkdir(parents=True, exist_ok=True)
    with music_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS music_tracks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                room TEXT NOT NULL,
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                content_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_music_tracks_room ON music_tracks(room, id)")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS music_state (
                room TEXT PRIMARY KEY,
                track_id INTEGER,
                status TEXT NOT NULL,
                volume INTEGER NOT NULL,
                revision INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )


def init_booking_db() -> None:
    with booking_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS booking_requests (
                id BIGSERIAL PRIMARY KEY,
                booking_token TEXT NOT NULL UNIQUE,
                first_name TEXT NOT NULL,
                last_name TEXT NOT NULL,
                rut TEXT NOT NULL,
                email TEXT NOT NULL,
                phone TEXT NOT NULL,
                reason TEXT NOT NULL,
                requested_day DATE,
                requested_slot TEXT,
                room_name TEXT,
                meeting_url TEXT,
                status TEXT NOT NULL DEFAULT 'intake_completed',
                mail_status TEXT NOT NULL DEFAULT 'pending',
                source_ip TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                booked_at TIMESTAMPTZ
            )
            """
        )
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_requests_unique_slot
            ON booking_requests(requested_day, requested_slot)
            WHERE requested_day IS NOT NULL AND requested_slot IS NOT NULL
            """
        )
        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_booking_requests_email_created
            ON booking_requests(email, created_at DESC)
            """
        )


def valid_day(day: date) -> bool:
    today = datetime.now(timezone.utc).date()
    return day >= today and day <= today + timedelta(days=45) and day.weekday() in BUSINESS_DAYS


def make_room_name(day: date, slot: str) -> str:
    return f"Agenda-XScale-{day.isoformat()}-{slot.replace(':', '')}"


def send_mail(to_addr: str, subject: str, text_body: str, html_body: str, cc: str | None = None) -> str:
    if not SMTP_HOST or not SMTP_USER or not SMTP_PASSWORD:
        return "not_configured"

    msg = EmailMessage()
    msg["From"] = SMTP_FROM
    msg["To"] = to_addr
    if cc:
        msg["Cc"] = cc
    msg["Subject"] = subject
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    recipients = [to_addr]
    if cc:
        recipients.extend([item.strip() for item in cc.split(",") if item.strip()])

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as smtp:
            if SMTP_TLS:
                smtp.starttls()
            smtp.login(SMTP_USER, SMTP_PASSWORD)
            smtp.send_message(msg, to_addrs=recipients)
        return "sent"
    except Exception as exc:
        print(f"mail_error={type(exc).__name__}", flush=True)
        return "failed"


def validate_intake(payload: IntakeRequest) -> None:
    if not RUT_PATTERN.match(payload.rut.strip()):
        raise HTTPException(status_code=400, detail="invalid_rut")
    if not PHONE_PATTERN.match(payload.phone.strip()):
        raise HTTPException(status_code=400, detail="invalid_phone")


def validate_booking(payload: BookingRequest) -> None:
    if payload.slot not in SLOTS:
        raise HTTPException(status_code=400, detail="invalid_slot")
    if not valid_day(payload.day):
        raise HTTPException(status_code=400, detail="invalid_day")


def clean_room(room: str) -> str:
    value = room.strip()
    if not ROOM_PATTERN.match(value):
        raise HTTPException(status_code=400, detail="invalid_room")
    return value


def now_utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def booking_deadline() -> datetime:
    return datetime.now(timezone.utc) - timedelta(hours=BOOKING_TOKEN_TTL_HOURS)


def require_booking_token(token: str) -> dict:
    candidate = token.strip()
    if not candidate:
        raise HTTPException(status_code=401, detail="missing_booking_token")

    with booking_db() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM booking_requests
            WHERE booking_token = %s
              AND created_at >= %s
            """,
            (candidate, booking_deadline()),
        ).fetchone()

    if not row:
        raise HTTPException(status_code=401, detail="invalid_booking_token")
    return row


def booking_summary_html(row: dict) -> str:
    meeting_url = row["meeting_url"] or ""
    requested_day = row["requested_day"].isoformat() if row["requested_day"] else ""
    requested_slot = row["requested_slot"] or ""
    full_name = f'{row["first_name"]} {row["last_name"]}'.strip()
    return f"""
    <html>
      <body style="margin:0;padding:0;background:#f3f6fb;font-family:Arial,sans-serif;color:#10233c;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;">
          <tr>
            <td align="center">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #d7e2ef;">
                <tr>
                  <td style="padding:28px 32px;background:linear-gradient(135deg,#0a1a31,#0fd2c7);color:#ffffff;">
                    <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;opacity:0.85;">XScale Teams</div>
                    <h1 style="margin:10px 0 8px;font-size:28px;line-height:1.15;">Tu reunión quedó confirmada</h1>
                    <p style="margin:0;font-size:15px;line-height:1.6;opacity:0.92;">Hola {full_name}, ya reservamos tu bloque y el anfitrión te esperará en la sala indicada.</p>
                  </td>
                </tr>
                <tr>
                  <td style="padding:28px 32px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                      <tr><td style="padding:8px 0;color:#6b7d93;width:180px;">Fecha</td><td style="padding:8px 0;font-weight:700;">{requested_day}</td></tr>
                      <tr><td style="padding:8px 0;color:#6b7d93;">Hora</td><td style="padding:8px 0;font-weight:700;">{requested_slot}</td></tr>
                      <tr><td style="padding:8px 0;color:#6b7d93;">Motivo</td><td style="padding:8px 0;font-weight:700;">{row["reason"]}</td></tr>
                      <tr><td style="padding:8px 0;color:#6b7d93;">Correo</td><td style="padding:8px 0;font-weight:700;">{row["email"]}</td></tr>
                      <tr><td style="padding:8px 0;color:#6b7d93;">Teléfono</td><td style="padding:8px 0;font-weight:700;">{row["phone"]}</td></tr>
                    </table>
                    <div style="margin:28px 0 12px;">
                      <a href="{meeting_url}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:#0fd2c7;color:#07213d;text-decoration:none;font-weight:800;">Ingresar a la sala Jitsi</a>
                    </div>
                    <p style="margin:0;font-size:14px;line-height:1.7;color:#4d6078;">Si necesitas reprogramar, responde este correo indicando el nuevo horario solicitado. También puedes abrir directamente este enlace: <a href="{meeting_url}" style="color:#0a6981;">{meeting_url}</a></p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
    """.strip()


def booking_summary_text(row: dict) -> str:
    full_name = f'{row["first_name"]} {row["last_name"]}'.strip()
    requested_day = row["requested_day"].isoformat() if row["requested_day"] else ""
    return (
        f"Hola {full_name},\n\n"
        f"Tu reunión fue agendada para el {requested_day} a las {row['requested_slot']}.\n"
        f"Motivo: {row['reason']}\n"
        f"Enlace de acceso: {row['meeting_url']}\n\n"
        "Si necesitas reprogramar, responde este correo indicando el nuevo horario solicitado.\n"
    )


def internal_summary_text(row: dict) -> str:
    full_name = f'{row["first_name"]} {row["last_name"]}'.strip()
    requested_day = row["requested_day"].isoformat() if row["requested_day"] else ""
    return (
        "Nueva reunión agendada desde XScale Teams.\n\n"
        f"Fecha: {requested_day} {row['requested_slot']}\n"
        f"Nombre: {full_name}\n"
        f"RUT: {row['rut']}\n"
        f"Correo: {row['email']}\n"
        f"Teléfono: {row['phone']}\n"
        f"Motivo: {row['reason']}\n"
        f"Enlace: {row['meeting_url']}\n"
        f"IP origen: {row['source_ip'] or 'unknown'}\n"
    )


def internal_summary_html(row: dict) -> str:
    full_name = f'{row["first_name"]} {row["last_name"]}'.strip()
    requested_day = row["requested_day"].isoformat() if row["requested_day"] else ""
    return f"""
    <html>
      <body style="font-family:Arial,sans-serif;background:#f5f7fb;color:#12233b;padding:24px;">
        <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #d9e2ee;border-radius:16px;padding:24px;">
          <h2 style="margin-top:0;">Nueva reunión agendada</h2>
          <p style="margin-bottom:18px;color:#5b6d82;">Se registró una nueva solicitud desde XScale Teams.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr><td style="padding:8px 0;color:#5b6d82;width:170px;">Fecha</td><td style="padding:8px 0;font-weight:700;">{requested_day} {row["requested_slot"]}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">Solicitante</td><td style="padding:8px 0;font-weight:700;">{full_name}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">RUT</td><td style="padding:8px 0;font-weight:700;">{row["rut"]}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">Correo</td><td style="padding:8px 0;font-weight:700;">{row["email"]}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">Teléfono</td><td style="padding:8px 0;font-weight:700;">{row["phone"]}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">Motivo</td><td style="padding:8px 0;font-weight:700;">{row["reason"]}</td></tr>
            <tr><td style="padding:8px 0;color:#5b6d82;">Sala</td><td style="padding:8px 0;"><a href="{row["meeting_url"]}">{row["meeting_url"]}</a></td></tr>
          </table>
        </div>
      </body>
    </html>
    """.strip()


def ensure_music_state(conn: sqlite3.Connection, room: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM music_state WHERE room = ?", (room,)).fetchone()
    if row:
        return row
    conn.execute(
        "INSERT OR IGNORE INTO music_state(room, track_id, status, volume, revision, updated_at) VALUES (?, NULL, 'stopped', 20, 1, ?)",
        (room, now_utc()),
    )
    return conn.execute("SELECT * FROM music_state WHERE room = ?", (room,)).fetchone()


def music_state_payload(conn: sqlite3.Connection, room: str) -> dict:
    state = ensure_music_state(conn, room)
    track = None
    if state["track_id"]:
        track_row = conn.execute(
            "SELECT id, original_name, size_bytes FROM music_tracks WHERE id = ? AND room = ?",
            (state["track_id"], room),
        ).fetchone()
        if track_row:
            track = {
                "id": track_row["id"],
                "name": track_row["original_name"],
                "size_bytes": track_row["size_bytes"],
                "url": f"/scheduler-api/music/track/{track_row['id']}",
            }
    return {
        "room": room,
        "track_id": state["track_id"],
        "track": track,
        "status": state["status"],
        "volume": state["volume"],
        "revision": state["revision"],
        "updated_at": state["updated_at"],
    }


app = FastAPI(title="XScale Meeting Scheduler", version="2.0.0")

from fastapi.middleware.cors import CORSMiddleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://teams.solucionesunifix.cl"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_music_db()
    init_booking_db()


@app.get("/health")
def health() -> dict:
    pg_ok = False
    try:
        with booking_db() as conn:
            conn.execute("SELECT 1")
        pg_ok = True
    except Exception:
        pg_ok = False
    return {"ok": pg_ok, "service": "xscale-scheduler", "booking_db": pg_ok}


@app.post("/intake", status_code=201)
def intake(payload: IntakeRequest, request: Request) -> dict:
    validate_intake(payload)
    token = secrets.token_urlsafe(32)
    with booking_db() as conn:
        conn.execute(
            """
            INSERT INTO booking_requests(
                booking_token, first_name, last_name, rut, email, phone, reason, status, source_ip
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'intake_completed', %s)
            """,
            (
                token,
                payload.first_name.strip(),
                payload.last_name.strip(),
                payload.rut.strip(),
                str(payload.email).strip().lower(),
                payload.phone.strip(),
                payload.reason.strip(),
                request.client.host if request.client else None,
            ),
        )
    return {
        "ok": True,
        "booking_token": token,
        "expires_in_hours": BOOKING_TOKEN_TTL_HOURS,
        "contact": {
            "first_name": payload.first_name.strip(),
            "last_name": payload.last_name.strip(),
            "email": str(payload.email).strip().lower(),
        },
    }


@app.get("/availability")
def availability(days: int = 14, booking_token: str = "") -> dict:
    require_booking_token(booking_token)
    days = min(max(days, 1), 45)
    today = datetime.now(timezone.utc).date()
    end = today + timedelta(days=days - 1)
    with booking_db() as conn:
        rows = conn.execute(
            """
            SELECT requested_day, requested_slot
            FROM booking_requests
            WHERE requested_day BETWEEN %s AND %s
              AND requested_slot IS NOT NULL
              AND status = 'booked'
            """,
            (today, end),
        ).fetchall()
    occupied = {(row["requested_day"].isoformat(), row["requested_slot"]) for row in rows}
    calendar = []
    for offset in range(days):
        current = today + timedelta(days=offset)
        if current.weekday() not in BUSINESS_DAYS:
            continue
        calendar.append(
            {
                "day": current.isoformat(),
                "slots": [
                    {"time": slot, "available": (current.isoformat(), slot) not in occupied}
                    for slot in SLOTS
                ],
            }
        )
    return {"days": calendar}


@app.post("/book", status_code=201)
def book(payload: BookingRequest) -> dict:
    validate_booking(payload)
    row = require_booking_token(payload.booking_token)
    if row["status"] == "booked":
        raise HTTPException(status_code=409, detail="booking_already_confirmed")

    room_name = make_room_name(payload.day, payload.slot)
    meeting_url = f"{BASE_URL}/{room_name}"

    try:
        with booking_db() as conn:
            updated = conn.execute(
                """
                UPDATE booking_requests
                SET requested_day = %s,
                    requested_slot = %s,
                    room_name = %s,
                    meeting_url = %s,
                    status = 'booked',
                    booked_at = NOW()
                WHERE booking_token = %s
                  AND created_at >= %s
                  AND status <> 'booked'
                RETURNING *
                """,
                (
                    payload.day,
                    payload.slot,
                    room_name,
                    meeting_url,
                    payload.booking_token.strip(),
                    booking_deadline(),
                ),
            ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail="slot_unavailable")

    if not updated:
        raise HTTPException(status_code=401, detail="invalid_booking_token")

    user_status = send_mail(
        updated["email"],
        "Confirmación de reunión XScale Teams",
        booking_summary_text(updated),
        booking_summary_html(updated),
    )
    internal_status = send_mail(
        INTERNAL_TO,
        "Nueva reunión agendada XScale Teams",
        internal_summary_text(updated),
        internal_summary_html(updated),
        cc=INTERNAL_CC,
    )
    mail_status = "sent" if user_status == "sent" and internal_status == "sent" else f"user:{user_status};internal:{internal_status}"

    with booking_db() as conn:
        conn.execute(
            "UPDATE booking_requests SET mail_status = %s WHERE id = %s",
            (mail_status, updated["id"]),
        )

    return {
        "ok": True,
        "meeting_url": meeting_url,
        "mail_status": mail_status,
        "booked_for": {"day": payload.day.isoformat(), "slot": payload.slot},
    }


@app.get("/session")
def booking_session(x_booking_token: str | None = Header(default=None)) -> dict:
    row = require_booking_token(x_booking_token or "")
    return {
        "ok": True,
        "booking": {
            "first_name": row["first_name"],
            "last_name": row["last_name"],
            "email": row["email"],
            "status": row["status"],
        },
    }



import httpx
import base64
from fastapi.responses import RedirectResponse
from urllib.parse import urlencode

SPOTIFY_CLIENT_ID = os.getenv("SPOTIFY_CLIENT_ID", "f8f90f56a42f4ee0bef1569a65bc5b27").strip()
SPOTIFY_CLIENT_SECRET = os.getenv("SPOTIFY_CLIENT_SECRET", "53406d437488463d9bcca27331f91f25").strip()
SPOTIFY_REDIRECT_URI = f"{BASE_URL}/scheduler-api/auth/spotify/callback"

@app.get("/auth/spotify/login")
def spotify_login():
    scope = "streaming user-read-playback-state user-modify-playback-state user-read-currently-playing"
    params = {
        "response_type": "code",
        "client_id": SPOTIFY_CLIENT_ID,
        "scope": scope,
        "redirect_uri": SPOTIFY_REDIRECT_URI
    }
    return RedirectResponse(f"https://accounts.spotify.com/authorize?{urlencode(params)}")

@app.get("/auth/spotify/callback")
def spotify_callback(code: str):
    try:
        auth_str = base64.b64encode(f"{SPOTIFY_CLIENT_ID}:{SPOTIFY_CLIENT_SECRET}".encode()).decode()
        resp = httpx.post("https://accounts.spotify.com/api/token", data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": SPOTIFY_REDIRECT_URI
        }, headers={
            "Authorization": f"Basic {auth_str}",
            "Content-Type": "application/x-www-form-urlencoded"
        })
        
        if resp.status_code == 200:
            data = resp.json()
            # Ensure tables exist just in case
            with music_db() as conn:
                conn.execute("CREATE TABLE IF NOT EXISTS spotify_auth (id INTEGER PRIMARY KEY, access_token TEXT, refresh_token TEXT, expires_at DATETIME)")
                conn.execute("CREATE TABLE IF NOT EXISTS spotify_devices (room TEXT PRIMARY KEY, device_id TEXT, updated_at DATETIME)")
                
                expires_at = (datetime.now(timezone.utc) + timedelta(seconds=data['expires_in'])).isoformat(timespec='seconds').replace('+00:00', 'Z')
                conn.execute("DELETE FROM spotify_auth")
                conn.execute("INSERT INTO spotify_auth (id, access_token, refresh_token, expires_at) VALUES (1, ?, ?, ?)", 
                             (data['access_token'], data['refresh_token'], expires_at))
            return {"ok": True, "msg": "Spotify authenticated successfully."}
        else:
            print(f"Spotify Token Exchange Error: {resp.status_code} - {resp.text}")
            return {"ok": False, "error": "token_exchange_failed", "details": resp.text}
    except Exception as e:
        import traceback
        traceback.print_exc()
        return {"ok": False, "error": "internal_callback_error", "details": str(e)}

def get_spotify_token():
    try:
        with music_db() as conn:
            # Ensure table exists to prevent OperationalError
            conn.execute("CREATE TABLE IF NOT EXISTS spotify_auth (id INTEGER PRIMARY KEY, access_token TEXT, refresh_token TEXT, expires_at DATETIME)")
            
            row = conn.execute("SELECT access_token, refresh_token, expires_at FROM spotify_auth WHERE id = 1").fetchone()
            if not row:
                return None
            
            # row['expires_at'] is a string, convert to datetime for comparison
            # The replace('Z', '+00:00') is for older python compatibility if needed, 
            # but fromisoformat should handle Z in 3.11+
            expires_at = datetime.fromisoformat(row['expires_at'].replace('Z', '+00:00'))
            
            if datetime.now(timezone.utc) > expires_at - timedelta(minutes=5):
                print("Spotify token expiring soon, refreshing...")
                auth_str = base64.b64encode(f"{SPOTIFY_CLIENT_ID}:{SPOTIFY_CLIENT_SECRET}".encode()).decode()
                resp = httpx.post("https://accounts.spotify.com/api/token", data={
                    "grant_type": "refresh_token",
                    "refresh_token": row['refresh_token']
                }, headers={
                    "Authorization": f"Basic {auth_str}",
                    "Content-Type": "application/x-www-form-urlencoded"
                })
                if resp.status_code == 200:
                    data = resp.json()
                    new_access = data['access_token']
                    new_refresh = data.get('refresh_token', row['refresh_token'])
                    new_expires = (datetime.now(timezone.utc) + timedelta(seconds=data['expires_in'])).isoformat(timespec='seconds').replace('+00:00', 'Z')
                    conn.execute("UPDATE spotify_auth SET access_token = ?, refresh_token = ?, expires_at = ? WHERE id = 1", 
                                 (new_access, new_refresh, new_expires))
                    return new_access
                else:
                    print(f"Spotify Token Refresh Failed: {resp.status_code} - {resp.text}")
            return row['access_token']
    except Exception as e:
        print(f"get_spotify_token Unexpected Error: {e}")
        return None

@app.get("/music/spotify/token")
def spotify_token():
    token = get_spotify_token()
    if not token:
        raise HTTPException(status_code=401, detail="spotify_not_authenticated")
    return {"access_token": token}

@app.get("/music/spotify/search")
def spotify_search(q: str):
    try:
        token = get_spotify_token()
        if not token:
            return {"error": "spotify_not_authenticated"}

        resp = httpx.get(f"https://api.spotify.com/v1/search?q={q}&type=track&limit=10", headers={
            "Authorization": f"Bearer {token}"
        })

        if resp.status_code != 200:
            print(f"Spotify Search API Error: {resp.status_code} - {resp.text}")
            return {"error": "spotify_api_error", "details": resp.text}

        return resp.json()
    except Exception as e:
        print(f"Spotify Search Unexpected Error: {e}")
        return {"error": "internal_error", "details": str(e)}

class SpotifyDeviceRequest(BaseModel):
    room: str
    device_id: str

@app.post("/music/spotify/device")
def spotify_device(req: SpotifyDeviceRequest):
    room = clean_room(req.room)
    pending_track_id = None
    pending_status = None
    with music_db() as conn:
        conn.execute("INSERT OR REPLACE INTO spotify_devices (room, device_id, updated_at) VALUES (?, ?, ?)",
                     (room, req.device_id, now_utc()))
        state = conn.execute("SELECT track_id, status, volume FROM music_state WHERE room = ?", (room,)).fetchone()
        if state:
            pending_track_id = state["track_id"]
            pending_status = state["status"]

    # Do not keep SQLite open while calling Spotify.
    if pending_track_id and pending_status == "playing":
        token = get_spotify_token()
        if token:
            track_id = str(pending_track_id)
            track_uri = track_id if track_id.startswith("spotify:") else f"spotify:track:{track_id}"
            headers = {"Authorization": f"Bearer {token}"}
            try:
                resp = httpx.put(
                    f"https://api.spotify.com/v1/me/player/play?device_id={req.device_id}",
                    json={"uris": [track_uri]},
                    headers=headers,
                    timeout=10,
                )
                if resp.status_code == 204:
                    print(f"Auto-played pending track {track_uri} for room {room}")
                else:
                    print(f"Auto-play failed: {resp.status_code} - {resp.text}")
            except Exception as e:
                print(f"Auto-play failed for room {room}: {e}")
    return {"ok": True}

@app.get("/music/active")
def music_active() -> dict:
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=MUSIC_ACTIVE_TTL_SECONDS)
    with music_db() as conn:
        rows = conn.execute(
            """
            SELECT room, track_id, status, volume, revision, updated_at
            FROM music_state
            WHERE status != 'stopped'
            ORDER BY updated_at DESC
            """
        ).fetchall()
        rows = [
            row for row in rows
            if parse_utc(row["updated_at"]) >= cutoff
        ]
        states = [music_state_payload(conn, row["room"]) for row in rows]
    return {"states": states}

@app.get("/music/events")
async def music_events(room: str):
    room = clean_room(room)
    async def event_stream():
        last_revision = None
        while True:
            with music_db() as conn:
                payload = music_state_payload(conn, room)
            if payload["revision"] != last_revision:
                last_revision = payload["revision"]
                yield f"data: {json.dumps(payload)}\n\n"
            await asyncio.sleep(2)
    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"}
    )

@app.get("/music/state")
def music_state(room: str) -> dict:
    room = clean_room(room)
    with music_db() as conn:
        return music_state_payload(conn, room)


def ensure_active_device(token, preferred_id=None):
    headers = {"Authorization": f"Bearer {token}"}
    last_error = None
    for attempt in range(1, 6):
        try:
            import time
            if attempt > 1:
                print(f"ensure_active_device retry {attempt}/5 after {attempt*2}s...")
                time.sleep(attempt * 2)
            
            resp = httpx.get("https://api.spotify.com/v1/me/player/devices", headers=headers, timeout=10)
            if resp.status_code != 200:
                print(f"Spotify Devices API Error: {resp.status_code} - {resp.text}")
                raise RuntimeError(f"spotify_devices_api_error: status={resp.status_code}")
            
            devices = resp.json().get("devices", [])
            print(f"Spotify devices response (attempt {attempt}): {len(devices)} devices, preferred_id={preferred_id}")
            for d in devices:
                print(f"  device: id={d.get('id')}, name={d.get('name')}, active={d.get('is_active')}")
            
            if not devices:
                print("No Spotify devices found for this account.")
                raise RuntimeError("no_spotify_devices_available")
            
            target = None
            if preferred_id:
                target = next((d for d in devices if d.get("id") == preferred_id), None)
                if not target:
                    print(f"Preferred device {preferred_id} not found in device list. Available: {[d.get('id') for d in devices]}")
                    last_error = f"bot_device_not_found_in_spotify_list attempt {attempt}"
                    continue

            if not target:
                target = next((d for d in devices if d.get("is_active")), None)
            if not target:
                target = devices[0]

            if target.get("is_active"):
                print(f"Using active Spotify device: {target.get('name')} ({target.get('id')})")
                return target["id"]

            target_id = target["id"]
            print(f"Transferring Spotify playback to device: {target.get('name')} ({target_id})")
            resp = httpx.put(
                "https://api.spotify.com/v1/me/player",
                json={"device_ids": [target_id], "play": False},
                headers=headers,
                timeout=10,
            )
            print(f"Transfer result: {resp.status_code}")
            if resp.status_code == 204:
                return target_id
            print(f"Transfer failed: {resp.status_code} - {resp.text}")
            raise RuntimeError(f"playback_transfer_failed: {resp.status_code}")
        except RuntimeError as e:
            last_error = str(e)
            if "no_spotify_devices_available" in str(e) or "playback_transfer_failed" in str(e):
                break
            continue
        except Exception as e:
            print(f"ensure_active_device error: {e}")
            last_error = f"ensure_active_device_failed: {e}"
            continue
    
    raise RuntimeError(last_error or "ensure_active_device_exhausted")

@app.post("/music/control")

def music_control(payload: MusicControlRequest) -> dict:
    room = clean_room(payload.room)
    token = get_spotify_token()
    if not token:
        raise HTTPException(status_code=401, detail="spotify_not_authenticated")

    with music_db() as conn:
        state = ensure_music_state(conn, room)
        row = conn.execute("SELECT device_id FROM spotify_devices WHERE room = ?", (room,)).fetchone()
        stored_device_id = row['device_id'] if row else None
        status = state["status"]
        volume = state["volume"]
        track_id = str(state["track_id"]) if state["track_id"] is not None else None

    # Do not keep SQLite open while Spotify may block, retry, or timeout.
    device_id = None
    try:
        if stored_device_id:
            device_id = ensure_active_device(token, stored_device_id)
    except Exception as e:
        print(f"Spotify device not available yet (bot may not have joined): {e}")

    headers = {"Authorization": f"Bearer {token}"}

    try:
        if payload.action not in ("play", "pause", "stop", "next", "prev", "volume"):
            raise HTTPException(status_code=400, detail=f"invalid_action:{payload.action}")
        if payload.action == "volume":
            volume = 20 if payload.volume is None else payload.volume
            if device_id:
                resp = httpx.put(
                    f"https://api.spotify.com/v1/me/player/volume?volume_percent={volume}&device_id={device_id}",
                    headers=headers,
                    timeout=10,
                )
                if resp.status_code == 404:
                    print("Spotify Error: 404 No Active Device for volume command")
        elif payload.action == "stop" or payload.action == "pause":
            status = "stopped" if payload.action == "stop" else "paused"
            if device_id:
                resp = httpx.put(
                    f"https://api.spotify.com/v1/me/player/pause?device_id={device_id}",
                    headers=headers,
                    timeout=10,
                )
                if resp.status_code not in (204, 404):
                    print(f"Spotify Pause Error: {resp.status_code} - {resp.text}")
        elif payload.action == "play":
            status = "playing"
            if payload.track_id is not None:
                track_id = payload.track_id
            if device_id and track_id:
                track_uri = str(track_id) if str(track_id).startswith("spotify:") else f"spotify:track:{str(track_id)}"
                print(f"Executing Spotify Play for track {track_uri} on device {device_id}")
                resp = httpx.put(
                    f"https://api.spotify.com/v1/me/player/play?device_id={device_id}",
                    json={"uris": [track_uri]},
                    headers=headers,
                    timeout=10,
                )
                if resp.status_code != 204:
                    print(f"Spotify Play Error: {resp.status_code} - {resp.text}")
            elif track_id:
                print(f"No device available for playing track {track_id}, enqueued until bot joins")
        elif payload.action == "next":
            if device_id:
                httpx.post(f"https://api.spotify.com/v1/me/player/next?device_id={device_id}", headers=headers, timeout=10)
            status = "playing"
        elif payload.action == "prev":
            if device_id:
                httpx.post(f"https://api.spotify.com/v1/me/player/previous?device_id={device_id}", headers=headers, timeout=10)
            status = "playing"
    except HTTPException:
        raise
    except Exception as e:
        print(f"Spotify Control Logic Error: {e}")
        raise HTTPException(status_code=503, detail=f"control_error:{e}")

    with music_db() as conn:
        ensure_music_state(conn, room)
        conn.execute("UPDATE music_state SET track_id = ?, status = ?, volume = ?, revision = revision + 1, updated_at = ? WHERE room = ?", 
                     (track_id, status, volume, now_utc(), room))
        return {"ok": True, "state": music_state_payload(conn, room)}
