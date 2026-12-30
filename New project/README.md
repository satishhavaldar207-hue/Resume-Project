# Resume Studio

A responsive Flask application for building, saving, printing, and publishing professional resumes and portfolios. It includes a live editor, eight resume styles, account authentication, and CareerCopilot writing assistance.

## Run locally

1. Use Python 3.9 or later.
2. Create and activate a virtual environment:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

3. Install dependencies:

   ```powershell
   pip install -r requirements.txt
   ```

4. Set a stable secret key in your environment. For example, in PowerShell:

   ```powershell
   $env:SECRET_KEY = "replace-this-with-a-long-random-value"
   ```

5. Start the server:

   ```powershell
   python app.py
   ```

6. Visit <http://127.0.0.1:5000>.

The SQLite database is created on first run. Set `DATABASE_PATH` to choose a different database file. Set `PORT` to change the default port. Set `FLASK_DEBUG=1` only for local development.

## CareerCopilot AI

The helper is usable without external credentials through a local writing assistant. For model-generated responses, set `OPENAI_API_KEY`; the app then uses an OpenAI-compatible chat-completions API. `OPENAI_BASE_URL` and `OPENAI_MODEL` can point to a compatible provider/model. The submitted resume text is sent to that provider when this option is enabled. Never put API credentials in frontend files or commit them to source control.

## Using the app

- Register or sign in, then create a resume from the dashboard.
- Edit profile details and add multiple education, experience, internship, and project records. Changes save automatically to SQLite.
- Choose any of the eight templates, adjust the accent color, typeface, and text size, and review the live preview.
- Export with **Export PDF** and choose “Save as PDF” in the browser's print dialog. The stylesheet formats the printout for A4.
- Publish a portfolio from the editor. Published pages are available at `/p/<resume-id>`; unpublishing makes the page unavailable.
- The AI helper offers summary, objective, rewrite, skill, project, and job-specific writing prompts. Review suggestions before applying them.

## Security and deployment notes

Passwords are stored as Werkzeug password hashes; authenticated resume queries are scoped to the signed-in user, and state-changing API requests require a session CSRF token. Use HTTPS, a strong persistent `SECRET_KEY`, and a production WSGI server for deployment. Set `COOKIE_SECURE=1` when serving over HTTPS. Configure an email delivery provider before offering password-reset emails; this starter intentionally does not expose a fake reset flow. Public portfolios contain only resumes the owner explicitly publishes.
