import json
import os
import re
import secrets
import sqlite3
import urllib.error
import urllib.request
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, g, jsonify, render_template, request, session
from werkzeug.security import check_password_hash, generate_password_hash


BASE_DIR = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("DATABASE_PATH", BASE_DIR / "resume_creator.db"))
TEMPLATES = {
    "modern": "Modern Professional",
    "classic": "Classic Corporate",
    "minimal": "Minimalist",
    "creative": "Creative Designer",
    "student": "Student Resume",
    "fresher": "Fresher Resume",
    "technical": "Technical Resume",
    "executive": "Executive Resume",
}


def create_app(test_config=None):
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY", secrets.token_hex(32)),
        DATABASE=str(DATABASE),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1",
    )
    if test_config:
        app.config.update(test_config)

    def db():
        if "db" not in g:
            g.db = sqlite3.connect(app.config["DATABASE"])
            g.db.row_factory = sqlite3.Row
            g.db.execute("PRAGMA foreign_keys = ON")
        return g.db

    @app.teardown_appcontext
    def close_db(_error=None):
        connection = g.pop("db", None)
        if connection is not None:
            connection.close()

    def initialize_db():
        Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(app.config["DATABASE"])
        try:
            connection.execute("PRAGMA foreign_keys = ON")
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS resumes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    data TEXT NOT NULL,
                    template TEXT NOT NULL DEFAULT 'modern',
                    published INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );
                """
            )
            connection.commit()
        finally:
            connection.close()

    with app.app_context():
        initialize_db()

    @app.before_request
    def establish_csrf():
        if "csrf_token" not in session:
            session["csrf_token"] = secrets.token_urlsafe(32)
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            supplied = request.headers.get("X-CSRFToken")
            if not supplied or not secrets.compare_digest(
                supplied, session.get("csrf_token", "")
            ):
                return jsonify(error="Your session token expired. Refresh and try again."), 400

    def current_user():
        user_id = session.get("user_id")
        if user_id is None:
            return None
        return db().execute(
            "SELECT id, name, email FROM users WHERE id = ?", (user_id,)
        ).fetchone()

    def login_required(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            user = current_user()
            if user is None:
                return jsonify(error="Please sign in to continue."), 401
            g.user = user
            return view(*args, **kwargs)

        return wrapped

    def resume_to_dict(row):
        return {
            "id": row["id"],
            "title": row["title"],
            "data": json.loads(row["data"]),
            "template": row["template"],
            "published": bool(row["published"]),
            "updated_at": row["updated_at"],
        }

    def valid_resume_data(data):
        if not isinstance(data, dict):
            return False
        for key in ("education", "experience", "internships", "projects",
                    "achievements", "certifications", "languages"):
            if key in data and not isinstance(data[key], list):
                return False
        return True

    @app.get("/")
    def home():
        return render_template("index.html", csrf_token=session["csrf_token"])

    @app.get("/api/me")
    def me():
        user = current_user()
        return jsonify(
            user=dict(user) if user else None,
            csrf_token=session["csrf_token"],
            ai_configured=bool(os.environ.get("OPENAI_API_KEY")),
        )

    @app.post("/api/register")
    def register():
        payload = request.get_json(silent=True) or {}
        name = str(payload.get("name", "")).strip()
        email = str(payload.get("email", "")).strip().lower()
        password = str(payload.get("password", ""))
        if not name or len(name) > 80:
            return jsonify(error="Enter your name (up to 80 characters)."), 400
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            return jsonify(error="Enter a valid email address."), 400
        if len(password) < 8:
            return jsonify(error="Use a password with at least 8 characters."), 400
        try:
            cursor = db().execute(
                "INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                (name, email, generate_password_hash(password), datetime.now(timezone.utc).isoformat()),
            )
            db().commit()
        except sqlite3.IntegrityError:
            return jsonify(error="An account with that email already exists."), 409
        session.clear()
        session["user_id"] = cursor.lastrowid
        session["csrf_token"] = secrets.token_urlsafe(32)
        return jsonify(
            user={"id": cursor.lastrowid, "name": name, "email": email},
            csrf_token=session["csrf_token"],
        ), 201

    @app.post("/api/login")
    def login():
        payload = request.get_json(silent=True) or {}
        email = str(payload.get("email", "")).strip().lower()
        password = str(payload.get("password", ""))
        user = db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if user is None or not check_password_hash(user["password_hash"], password):
            return jsonify(error="Email or password is incorrect."), 401
        session.clear()
        session["user_id"] = user["id"]
        session["csrf_token"] = secrets.token_urlsafe(32)
        return jsonify(
            user={"id": user["id"], "name": user["name"], "email": user["email"]},
            csrf_token=session["csrf_token"],
        )

    @app.post("/api/logout")
    @login_required
    def logout():
        session.clear()
        return jsonify(ok=True)

    @app.get("/api/resumes")
    @login_required
    def list_resumes():
        rows = db().execute(
            "SELECT * FROM resumes WHERE user_id = ? ORDER BY updated_at DESC",
            (g.user["id"],),
        ).fetchall()
        return jsonify(resumes=[resume_to_dict(row) for row in rows])

    @app.post("/api/resumes")
    @login_required
    def create_resume():
        payload = request.get_json(silent=True) or {}
        title = str(payload.get("title", "My resume")).strip()[:100] or "My resume"
        data = payload.get("data") or {}
        template = payload.get("template", "modern")
        if not valid_resume_data(data) or template not in TEMPLATES:
            return jsonify(error="Please check the resume information and template."), 400
        now = datetime.now(timezone.utc).isoformat()
        cursor = db().execute(
            "INSERT INTO resumes (user_id, title, data, template, updated_at) VALUES (?, ?, ?, ?, ?)",
            (g.user["id"], title, json.dumps(data), template, now),
        )
        db().commit()
        row = db().execute("SELECT * FROM resumes WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return jsonify(resume=resume_to_dict(row)), 201

    @app.route("/api/resumes/<int:resume_id>", methods=["GET", "PUT", "DELETE"])
    @login_required
    def resume_detail(resume_id):
        row = db().execute(
            "SELECT * FROM resumes WHERE id = ? AND user_id = ?",
            (resume_id, g.user["id"]),
        ).fetchone()
        if row is None:
            return jsonify(error="Resume not found."), 404
        if request.method == "GET":
            return jsonify(resume=resume_to_dict(row))
        if request.method == "DELETE":
            db().execute("DELETE FROM resumes WHERE id = ?", (resume_id,))
            db().commit()
            return jsonify(ok=True)
        payload = request.get_json(silent=True) or {}
        data = payload.get("data", json.loads(row["data"]))
        template = payload.get("template", row["template"])
        title = str(payload.get("title", row["title"])).strip()[:100] or row["title"]
        if not valid_resume_data(data) or template not in TEMPLATES:
            return jsonify(error="Please check the resume information and template."), 400
        db().execute(
            "UPDATE resumes SET title = ?, data = ?, template = ?, published = ?, updated_at = ? WHERE id = ?",
            (
                title,
                json.dumps(data),
                template,
                int(bool(payload.get("published", row["published"]))),
                datetime.now(timezone.utc).isoformat(),
                resume_id,
            ),
        )
        db().commit()
        updated = db().execute("SELECT * FROM resumes WHERE id = ?", (resume_id,)).fetchone()
        return jsonify(resume=resume_to_dict(updated))

    @app.post("/api/assistant")
    @login_required
    def assistant():
        payload = request.get_json(silent=True) or {}
        prompt = str(payload.get("text", "")).strip()
        task = str(payload.get("task", "summary")).strip()
        if not prompt or len(prompt) > 5000:
            return jsonify(error="Enter content (up to 5,000 characters) for the AI helper."), 400
        system_prompt = (
            "You are CareerCopilot, a practical resume and career-writing assistant. "
            "Improve only the supplied information; never invent employers, credentials, "
            "metrics, dates, or skills. Return concise, polished, truthful content."
        )
        if os.environ.get("OPENAI_API_KEY"):
            api_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            body = json.dumps({
                "model": os.environ.get("OPENAI_MODEL", "gpt-4o-mini"),
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": "Task: " + task + "\n\nUser content:\n" + prompt},
                ],
                "temperature": 0.6,
            }).encode("utf-8")
            req = urllib.request.Request(
                api_url + "/chat/completions",
                data=body,
                headers={
                    "Authorization": "Bearer " + os.environ["OPENAI_API_KEY"],
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=30) as response:
                    result = json.loads(response.read().decode("utf-8"))
                suggestion = result["choices"][0]["message"]["content"].strip()
            except (urllib.error.URLError, TimeoutError, KeyError, IndexError, ValueError) as error:
                app.logger.exception("Configured AI provider request failed")
                return jsonify(error="The configured AI provider could not complete the request. Please try again."), 502
            return jsonify(suggestion=suggestion, source="configured AI")
        # Useful offline editing guidance when no provider credentials are configured.
        cleaned = re.sub(r"\s+", " ", prompt).strip()
        if task == "summary":
            suggestion = cleaned.rstrip(".") + ". Focus on the strengths and experience described, and tailor this summary to the role you want."
        elif task == "objective":
            suggestion = "Seeking to contribute " + cleaned.rstrip(".") + " while building meaningful impact and continuing to grow professionally."
        elif task == "rewrite":
            suggestion = cleaned[0].upper() + cleaned[1:].rstrip(".") + "."
        elif task == "skills":
            suggestion = "Based on your notes, consider highlighting " + cleaned.rstrip(".") + ". Add only skills you can confidently demonstrate."
        else:
            suggestion = cleaned[0].upper() + cleaned[1:].rstrip(".") + "."
        return jsonify(suggestion=suggestion, source="local writing assistant")

    @app.get("/p/<int:resume_id>")
    def portfolio(resume_id):
        row = db().execute(
            """SELECT resumes.*, users.name AS owner_name FROM resumes
               JOIN users ON users.id = resumes.user_id
               WHERE resumes.id = ? AND resumes.published = 1""",
            (resume_id,),
        ).fetchone()
        if row is None:
            return render_template("not_found.html"), 404
        return render_template(
            "portfolio.html",
            resume=resume_to_dict(row),
            owner_name=row["owner_name"],
        )

    return app


app = create_app()


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1", port=int(os.environ.get("PORT", "5000")))
