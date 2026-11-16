"""Cloud API contract tests with an HTTP mock; never calls a paid or live API."""
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import httpx

from webapp.app import Provider, Settings, friendly_error


class CloudTests(unittest.TestCase):
    def setUp(self):
        self.settings = Settings(Path("unused"), "sqlite://", provider="cloudflare",
                                 api_key="test-only-token", cloudflare_account_id="a" * 32,
                                 chat_model="@cf/meta/llama-3.3-70b-instruct-fp8-fast",
                                 embedding_model="@cf/baai/bge-m3")
        self.provider = Provider(self.settings)

    def client(self, handler):
        return httpx.Client(headers={"Authorization": f"Bearer {self.settings.api_key}"},
                      base_url=f"https://api.cloudflare.com/client/v4/accounts/{'a' * 32}/ai/v1",
                      transport=httpx.MockTransport(handler))

    def test_cloud_client_targets_cloudflare_only(self):
        with self.provider.client() as client:
            self.assertEqual(client.base_url.host, "api.cloudflare.com")
            self.assertEqual(client.headers["authorization"], "Bearer test-only-token")
        self.settings.cloudflare_account_id = "../../wrong"
        with self.assertRaises(ValueError):
            self.provider.client()

    def test_embedding_order_and_request_format(self):
        def handler(request):
            self.assertTrue(request.url.path.endswith("/embeddings"))
            body = json.loads(request.content)
            self.assertEqual(body["model"], "@cf/baai/bge-m3")
            self.assertEqual(body["encoding_format"], "float")
            return httpx.Response(200, json={"object": "list", "data": [
                {"object": "embedding", "index": 1, "embedding": [0.0, 1.0]},
                {"object": "embedding", "index": 0, "embedding": [1.0, 0.0]}],
                "model": body["model"], "usage": {"prompt_tokens": 2, "total_tokens": 2}})
        with patch.object(self.provider, "client", side_effect=lambda: self.client(handler)):
            self.assertEqual(self.provider.embed(["alpha", "beta"]), [[1, 0], [0, 1]])

    def test_llama_answer_uses_sources_and_bounds_output(self):
        def handler(request):
            body = json.loads(request.content)
            self.assertEqual(body["max_tokens"], 768)
            self.assertEqual(body["model"], self.settings.chat_model)
            self.assertIn("[1] alpha.txt", body["messages"][1]["content"])
            return httpx.Response(200, json={"id": "test", "object": "chat.completion", "created": 0,
                "model": body["model"], "choices": [{"index": 0, "message": {"role": "assistant", "content": "Alpha [1]"}, "finish_reason": "stop"}]})
        with patch.object(self.provider, "client", side_effect=lambda: self.client(handler)):
            self.assertEqual(self.provider.answer("Explain", [{"name": "alpha.txt", "position": 0, "text": "Alpha"}], []), "Alpha [1]")

    def test_quota_failure_has_actionable_error_and_no_token(self):
        with patch.object(self.provider, "client", side_effect=lambda: self.client(
                lambda request: httpx.Response(429, json={"error": {"message": "quota", "type": "rate_limit"}}))):
            with self.assertRaises(httpx.HTTPStatusError) as caught:
                self.provider.embed(["alpha"])
        message = friendly_error(caught.exception, "cloudflare")
        self.assertIn("daily free quota", message)
        self.assertNotIn(self.settings.api_key, message)

    def test_hosted_configuration_and_secret_free_status(self):
        with patch.dict(os.environ, {"RAG_PROVIDER": "cloudflare", "LUMEN_PUBLIC_MODE": "true",
                "DATABASE_URL": "postgresql://user:example@database/db?sslmode=require",
                "RENDER_EXTERNAL_URL": "https://example.onrender.com", "CLOUDFLARE_API_TOKEN": "test-only-token"}, clear=True):
            settings = Settings.from_env()
            self.assertTrue(settings.persist_uploads)
            self.assertEqual(settings.max_documents, 10)
            self.assertEqual(settings.public_origin, "https://example.onrender.com")
            self.assertEqual(settings.provider, "cloudflare")
        self.assertNotIn(self.settings.api_key, json.dumps(self.provider.status()))


if __name__ == "__main__":
    unittest.main()
