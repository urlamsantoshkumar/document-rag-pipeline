"""Verify hosted-workspace access without a real cloud account or credentials."""
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from test_webapp import FakeProvider
from webapp.app import Settings, create_app


class AccessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        folder = Path(self.temp.name)
        self.settings = Settings(folder, f"sqlite:///{(folder / 'test.db').as_posix()}",
                                 public_mode=True, public_origin="https://workspace.example",
                                 access_user="owner", access_password="test-only-password-123456")

    def tearDown(self):
        self.temp.cleanup()

    def test_private_pages_and_api_require_authentication(self):
        with TestClient(create_app(self.settings, FakeProvider())) as client:
            for path in ["/", "/api/documents", "/api/conversations", "/docs", "/openapi.json"]:
                result = client.get(path)
                self.assertEqual(result.status_code, 401, path)
                self.assertIn("Basic", result.headers["www-authenticate"])
            self.assertEqual(client.post("/api/conversations", json={}).status_code, 401)
            self.assertEqual(client.get("/api/health").status_code, 200)

    def test_valid_login_and_origin_are_required_for_writes(self):
        with TestClient(create_app(self.settings, FakeProvider())) as client:
            client.auth = (self.settings.access_user, self.settings.access_password)
            result = client.get("/api/documents")
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.headers["cache-control"], "no-store")
            for origin in ["https://unrelated.example", "http://localhost:5173"]:
                self.assertEqual(client.post("/api/conversations", json={}, headers={"Origin": origin}).status_code, 403)
            self.assertEqual(client.post("/api/conversations", json={}, headers={"Origin": self.settings.public_origin}).status_code, 201)

    def test_wrong_and_malformed_credentials_are_rejected(self):
        with TestClient(create_app(self.settings, FakeProvider())) as client:
            self.assertEqual(client.get("/api/documents", auth=("owner", "wrong")).status_code, 401)
            for value in ["Basic ?", "Basic /w==", "Bearer example", "Basic"]:
                self.assertEqual(client.get("/api/documents", headers={"Authorization": value}).status_code, 401)

    def test_public_mode_fails_closed_without_secure_configuration(self):
        for changes in [{"access_user": "", "access_password": ""}, {"access_password": "short"},
                        {"public_origin": "http://workspace.example"}, {"public_origin": ""},
                        {"public_origin": "https://workspace.example/path"}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                create_app(replace(self.settings, **changes), FakeProvider())


if __name__ == "__main__":
    unittest.main()
