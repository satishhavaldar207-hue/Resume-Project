import json
import tempfile
import unittest
from pathlib import Path

from app import create_app


class ResumeAppTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.app = create_app({
            "TESTING": True,
            "SECRET_KEY": "test-key",
            "DATABASE": str(Path(self.temp_dir.name) / "test.sqlite"),
        })
        self.client = self.app.test_client()
        self.client.get("/")
        with self.client.session_transaction() as browser_session:
            self.csrf = browser_session["csrf_token"]

    def tearDown(self):
        self.temp_dir.cleanup()

    def post_json(self, path, body, client=None):
        return (client or self.client).post(
            path,
            data=json.dumps(body),
            content_type="application/json",
            headers={"X-CSRFToken": self.csrf},
        )

    def register(self, client=None, name="Taylor Example", email="taylor@example.com"):
        response = self.post_json(
            "/api/register",
            {"name": name, "email": email, "password": "secure-pass-123"},
            client,
        )
        self.assertEqual(response.status_code, 201)
        if client is None:
            self.csrf = response.get_json()["csrf_token"]
        return response

    def test_registration_validation_and_authenticated_resume_crud(self):
        invalid = self.post_json(
            "/api/register",
            {"name": "Taylor", "email": "not-an-email", "password": "short"},
        )
        self.assertEqual(invalid.status_code, 400)
        self.register()

        payload = {
            "title": "Product designer",
            "template": "technical",
            "data": {
                "name": "Taylor Example",
                "skills": "Research, Figma",
                "education": [{"school": "State University", "degree": "Design"}],
                "projects": [{"name": "Prototype"}],
            },
        }
        created = self.post_json("/api/resumes", payload)
        self.assertEqual(created.status_code, 201)
        resume = created.get_json()["resume"]
        self.assertEqual(resume["template"], "technical")
        self.assertEqual(len(resume["data"]["education"]), 1)

        updated_payload = {
            **payload,
            "title": "Updated title",
            "published": True,
            "data": {**payload["data"], "summary": "A concise professional summary."},
        }
        updated = self.client.put(
            f"/api/resumes/{resume['id']}",
            json=updated_payload,
            headers={"X-CSRFToken": self.csrf},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.get_json()["resume"]["title"], "Updated title")
        public_page = self.client.get(f"/p/{resume['id']}")
        self.assertEqual(public_page.status_code, 200)
        self.assertIn(b"A concise professional summary.", public_page.data)

        deleted = self.client.delete(
            f"/api/resumes/{resume['id']}",
            headers={"X-CSRFToken": self.csrf},
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get(f"/p/{resume['id']}").status_code, 404)

    def test_resume_access_is_scoped_to_account(self):
        self.register()
        created = self.post_json("/api/resumes", {"title": "Private"})
        resume_id = created.get_json()["resume"]["id"]
        other_client = self.app.test_client()
        other_client.get("/")
        with other_client.session_transaction() as browser_session:
            other_csrf = browser_session["csrf_token"]
        other = other_client.post(
            "/api/register",
            json={"name": "Another User", "email": "another@example.com", "password": "secure-pass-123"},
            headers={"X-CSRFToken": other_csrf},
        )
        self.assertEqual(other.status_code, 201)
        response = other_client.get(f"/api/resumes/{resume_id}")
        self.assertEqual(response.status_code, 404)

    def test_local_assistant_and_csrf_protection(self):
        unauthorized = self.post_json("/api/assistant", {"text": "Draft"})
        self.assertEqual(unauthorized.status_code, 401)
        self.register()
        missing_csrf = self.client.post("/api/assistant", json={"text": "Draft"})
        self.assertEqual(missing_csrf.status_code, 400)
        response = self.post_json(
            "/api/assistant",
            {"task": "rewrite", "text": "built a helpful reporting dashboard"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["source"], "local writing assistant")
        self.assertIn("Built a helpful reporting dashboard.", response.get_json()["suggestion"])


if __name__ == "__main__":
    unittest.main()
