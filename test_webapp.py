"""Integration tests for persistent storage and API flows (no model requests)."""
import tempfile
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from webapp.app import Settings, create_app
from webapp.database import Chunk, UploadContent


class FakeProvider:
    failure = False

    def embed(self, texts):
        if self.failure:
            raise ConnectionError("offline")
        return [[1.0, 0.1] if "alpha" in text.lower() else [0.1, 1.0] for text in texts]

    def answer(self, question, sources, history):
        if self.failure:
            raise ConnectionError("offline")
        return f"The evidence says: {sources[0]['text']} [1]"

    def status(self):
        return {"online": not self.failure, "detail": "Test model"}


class WebTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        folder = Path(self.temp.name)
        self.settings = Settings(folder, f"sqlite:///{(folder / 'test.db').as_posix()}")
        self.provider = FakeProvider()
        self.app = create_app(self.settings, self.provider)
        self.client_context = TestClient(self.app)
        self.client = self.client_context.__enter__()

    def tearDown(self):
        self.client_context.__exit__(None, None, None)
        self.temp.cleanup()

    def upload(self, name="alpha.txt", content=b"Alpha particles are helium nuclei."):
        response = self.client.post("/api/documents", files={"file": (name, content, "text/plain")})
        self.assertEqual(response.status_code, 202, response.text)
        doc_id = response.json()["id"]
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            doc = next(d for d in self.client.get("/api/documents").json() if d["id"] == doc_id)
            if doc["status"] in {"ready", "failed"}:
                return doc
            time.sleep(.02)
        self.fail("Indexing did not finish")

    def test_upload_index_chat_and_history(self):
        doc = self.upload()
        self.assertEqual(doc["status"], "ready")
        self.assertGreater(doc["chunks"], 0)
        c = self.client.post("/api/conversations", json={"document_ids": [doc["id"]]}).json()
        answer = self.client.post(f"/api/conversations/{c['id']}/messages", json={"question": "What are alpha particles?"})
        self.assertEqual(answer.status_code, 200, answer.text)
        self.assertEqual(answer.json()["messages"][1]["sources"][0]["document_id"], doc["id"])
        saved = self.client.get(f"/api/conversations/{c['id']}").json()
        self.assertEqual(len(saved["messages"]), 2)
        self.assertEqual(saved["title"], "What are alpha particles?")

    def test_document_scope_prevents_cross_document_retrieval(self):
        a = self.upload()
        b = self.upload("beta.txt", b"Beta particles are electrons.")
        c = self.client.post("/api/conversations", json={"document_ids": [b["id"]]}).json()
        result = self.client.post(f"/api/conversations/{c['id']}/messages", json={"question": "Explain alpha"}).json()
        self.assertEqual({s["document_id"] for s in result["messages"][1]["sources"]}, {b["id"]})
        self.assertNotEqual(a["id"], b["id"])

    def test_duplicate_files_rejected_without_orphans(self):
        self.upload()
        response = self.client.post("/api/documents", files={"file": ("renamed.txt", b"Alpha particles are helium nuclei.")})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(len(list((self.settings.data_dir / "uploads").iterdir())), 1)

    def test_cloud_upload_survives_missing_local_disk_and_cascades_on_delete(self):
        self.settings.persist_uploads = True
        doc = self.upload()
        path = self.settings.data_dir / "uploads" / f"{doc['id']}.txt"
        path.unlink()  # Model a free host discarding its local disk.
        self.assertEqual(self.client.post(f"/api/documents/{doc['id']}/retry").status_code, 202)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            state = self.client.get("/api/documents").json()[0]
            if state["status"] in {"ready", "failed"}:
                break
            time.sleep(.02)
        self.assertEqual(state["status"], "ready", state)
        self.assertEqual(path.read_bytes(), b"Alpha particles are helium nuclei.")
        self.assertEqual(self.client.delete(f"/api/documents/{doc['id']}").status_code, 200)
        with self.app.state.Session() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(UploadContent)), 0)

    def test_hosted_upload_limits_reject_files_without_orphans(self):
        self.settings.max_documents = 1
        self.upload()
        self.assertEqual(self.client.post("/api/documents", files={"file": ("beta.txt", b"beta")}).status_code, 409)
        self.settings.max_documents = 2
        self.settings.max_total_upload_bytes = 1
        self.assertEqual(self.client.post("/api/documents", files={"file": ("beta.txt", b"beta")}).status_code, 409)
        self.assertEqual(len(list((self.settings.data_dir / "uploads").iterdir())), 1)

    def test_overview_keeps_abstract_when_references_score_higher(self):
        text = "Beta research investigates electron transport. " + "beta " * 600 + "alpha references " * 1500
        doc = self.upload("paper.txt", text.encode())
        c = self.client.post("/api/conversations", json={"document_ids": [doc["id"]]}).json()
        result = self.client.post(f"/api/conversations/{c['id']}/messages", json={"question": "Summarize the main findings with alpha references."})
        self.assertEqual(result.status_code, 200, result.text)
        sources = result.json()["messages"][1]["sources"]
        self.assertIn("Beta research investigates electron transport.", sources[0]["text"])
        self.assertEqual(sources[0]["position"], 0)
        self.assertEqual(len({s["position"] for s in sources}), len(sources))

    def test_filename_cannot_escape_upload_directory(self):
        doc = self.upload("../../escaped.txt")
        self.assertEqual(doc["name"], "escaped.txt")
        self.assertFalse((self.settings.data_dir / "escaped.txt").exists())
        self.assertTrue((self.settings.data_dir / "uploads" / f"{doc['id']}.txt").is_file())

    def test_invalid_and_oversized_uploads(self):
        self.assertEqual(self.client.post("/api/documents", files={"file": ("bad.exe", b"binary")}).status_code, 415)
        self.assertEqual(self.client.post("/api/documents", files={"file": ("empty.txt", b"")}).status_code, 422)
        self.settings.max_upload_bytes = 5
        self.assertEqual(self.client.post("/api/documents", files={"file": ("large.txt", b"too many bytes")}).status_code, 413)
        self.assertEqual(len(list((self.settings.data_dir / "uploads").iterdir())), 0)

    def test_bad_document_is_retryable(self):
        self.provider.failure = True
        doc = self.upload()
        self.assertEqual(doc["status"], "failed")
        self.assertIn("Ollama", doc["error"])
        self.provider.failure = False
        self.assertEqual(self.client.post(f"/api/documents/{doc['id']}/retry").status_code, 202)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if self.client.get("/api/documents").json()[0]["status"] == "ready":
                break
            time.sleep(.02)
        self.assertEqual(self.client.get("/api/documents").json()[0]["status"], "ready")

    def test_delete_cascades_to_chunks_and_file(self):
        doc = self.upload()
        self.assertEqual(self.client.delete(f"/api/documents/{doc['id']}").status_code, 200)
        self.assertEqual(self.client.get("/api/documents").json(), [])
        with self.app.state.Session() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(Chunk)), 0)
        self.assertEqual(len(list((self.settings.data_dir / "uploads").iterdir())), 0)

    def test_no_documents_does_not_create_partial_messages(self):
        c = self.client.post("/api/conversations", json={}).json()
        result = self.client.post(f"/api/conversations/{c['id']}/messages", json={"question": "Hello"})
        self.assertEqual(result.status_code, 409)
        self.assertEqual(self.client.get(f"/api/conversations/{c['id']}").json()["messages"], [])

    def test_provider_failure_leaves_chat_retryable(self):
        self.upload()
        c = self.client.post("/api/conversations", json={}).json()
        self.provider.failure = True
        url = f"/api/conversations/{c['id']}/messages"
        self.assertEqual(self.client.post(url, json={"question": "Explain alpha"}).status_code, 502)
        self.provider.failure = False
        self.assertEqual(self.client.post(url, json={"question": "Explain alpha"}).status_code, 200)
        self.assertEqual(len(self.client.get(f"/api/conversations/{c['id']}").json()["messages"]), 2)

    def test_cross_origin_browser_writes_blocked(self):
        response = self.client.post("/api/conversations", json={}, headers={"Origin": "https://unrelated.example"})
        self.assertEqual(response.status_code, 403)

    def test_persistence_and_sensitive_configuration(self):
        doc = self.upload()
        c = self.client.post("/api/conversations", json={}).json()
        self.client.post(f"/api/conversations/{c['id']}/messages", json={"question": "Explain alpha"})
        self.client_context.__exit__(None, None, None)
        self.app = create_app(self.settings, self.provider)
        self.client_context = TestClient(self.app)
        self.client = self.client_context.__enter__()
        self.assertEqual(self.client.get("/api/documents").json()[0]["id"], doc["id"])
        self.assertEqual(len(self.client.get(f"/api/conversations/{c['id']}").json()["messages"]), 2)
        self.assertNotIn("api_key", self.client.get("/api/status").json())
        self.assertEqual(self.client.delete(f"/api/conversations/{c['id']}").status_code, 200)
        self.assertEqual(self.client.get(f"/api/conversations/{c['id']}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
