"""Offline regression tests. Run: python -m unittest -v"""

import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx
import pymupdf
from docx import Document
from openai import AuthenticationError, RateLimitError

import RAG_Pipeline as rag


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.note = self.folder / "notes.txt"
        self.note.write_text("Vortex electrons carry orbital angular momentum.", encoding="utf-8-sig")
        self.stdout = io.StringIO()
        self.stderr = io.StringIO()
        streams = contextlib.ExitStack()
        self.addCleanup(streams.close)
        streams.enter_context(contextlib.redirect_stdout(self.stdout))
        streams.enter_context(contextlib.redirect_stderr(self.stderr))

    def test_split_overlap_and_invalid_sizes(self):
        self.assertEqual(rag.split_text("a b c d e f", 3, 1), ["a b c", "c d e", "e f"])
        for size, overlap in [(0, 0), (3, 3), (3, -1), (-1, 0)]:
            with self.subTest(size=size, overlap=overlap), self.assertRaises(ValueError):
                rag.split_text("a b", size, overlap)

    def test_supported_formats(self):
        docx_path = self.folder / "notes.docx"
        doc = Document()
        doc.add_paragraph("Paragraph text")
        doc.add_table(rows=1, cols=1).cell(0, 0).text = "Table text"
        doc.save(docx_path)
        self.assertIn("Table text", rag.read_document(docx_path))
        pdf_path = self.folder / "notes.pdf"
        with pymupdf.open() as pdf:
            pdf.new_page().insert_text((72, 72), "Readable PDF text")
            pdf.save(pdf_path)
        self.assertEqual(rag.read_document(pdf_path), "Readable PDF text")
        self.assertTrue(rag.read_document(self.note).startswith("Vortex"))
        md = self.folder / "notes.md"
        md.write_text("# Heading", encoding="utf-8")
        self.assertEqual(rag.read_document(md), "# Heading")

    def test_empty_and_missing_documents(self):
        empty = self.folder / "empty.txt"
        empty.touch()
        with self.assertRaisesRegex(ValueError, "No readable text"):
            rag.read_document(empty)
        with self.assertRaises(FileNotFoundError):
            rag.find_documents(self.folder / "missing")

    def test_pdf_without_text_is_rejected(self):
        path = self.folder / "blank.pdf"
        with pymupdf.open() as pdf:
            pdf.new_page()
            pdf.save(path)
        with self.assertRaisesRegex(ValueError, "OCR"):
            rag.read_document(path)

    def test_recursive_discovery(self):
        nested = self.folder / "nested"
        nested.mkdir()
        (nested / "extra.MD").write_text("notes", encoding="utf-8")
        (nested / "ignored.png").touch()
        self.assertEqual(len(rag.find_documents(self.folder)), 2)

    def test_offline_check_needs_no_key_or_service(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": ""}), patch.object(rag, "OpenAI") as client:
            self.assertEqual(rag.main([str(self.note), "--provider", "openai", "--check"]), 0)
            client.assert_not_called()

    def test_paths_and_env_are_relative_to_script(self):
        self.assertEqual(rag.build_parser().parse_args([]).path, rag.PROJECT_DIR / "documents")
        with patch.object(rag, "load_dotenv") as load:
            rag.main([str(self.note), "--check"])
            load.assert_called_once_with(rag.PROJECT_DIR / ".env")

    def test_missing_key_has_actionable_message(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            self.assertEqual(rag.run_cli([str(self.note), "--provider", "openai"]), 1)
        self.assertIn("OPENAI_API_KEY is missing", self.stderr.getvalue())

    def test_invalid_options_fail_before_requests(self):
        for options in [["--overlap", "500"], ["--top-k", "0"], ["--question", " "], ["--summarize-only", "--skip-summary"]]:
            with self.subTest(options=options):
                self.assertEqual(rag.run_cli([str(self.note), *options]), 1)

    def test_cosine_ranking_is_not_biased_by_vector_magnitude(self):
        client = Mock()
        client.embeddings.create.return_value.data = [SimpleNamespace(embedding=[1.0, 0.0])]
        chunks = [
            rag.EmbeddedChunk(rag.DocumentChunk("irrelevant", "A"), [5.0, 100.0]),
            rag.EmbeddedChunk(rag.DocumentChunk("relevant", "B"), [1.0, 0.0]),
        ]
        self.assertEqual(rag.retrieve(client, "embed", "question", chunks, 1)[0].chunk.source, "relevant")
        for vector in [[], [0.0, 0.0], [1.0], [float("nan"), 0.0]]:
            with self.subTest(vector=vector), self.assertRaises(ValueError):
                rag.cosine_similarity([1.0, 0.0], vector)

    def test_openai_embedding_response_order(self):
        client = Mock()
        client.embeddings.create.return_value.data = [
            SimpleNamespace(index=1, embedding=[0.0, 1.0]),
            SimpleNamespace(index=0, embedding=[1.0, 0.0]),
        ]
        chunks = [rag.DocumentChunk("a", "first"), rag.DocumentChunk("b", "second")]
        self.assertEqual(rag.embed_chunks(client, "embed", chunks)[0].vector, [1.0, 0.0])
        client.embeddings.create.return_value.data = []
        with self.assertRaises(RuntimeError):
            rag.embed_chunks(client, "embed", chunks)

    def test_summarize_only_skips_embeddings(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}), patch.object(rag, "OpenAI"), patch.object(rag, "summarize_document", return_value="Summary"), patch.object(rag, "embed_chunks") as embed:
            self.assertEqual(rag.main([str(self.note), "--provider", "openai", "--summarize-only"]), 0)
            embed.assert_not_called()

    def test_empty_chat_response(self):
        client = Mock()
        client.chat.completions.create.return_value.choices = [SimpleNamespace(message=SimpleNamespace(content="  "))]
        with self.assertRaises(RuntimeError):
            rag.chat(client, "model", "system", "question")

    def test_multistage_summary_preserves_all_sections(self):
        text = " ".join(f"word{index}" for index in range(3500))
        responses = [f"fact{index}" for index in range(5)] + ["group one", "group two", "final summary"]
        with patch.object(rag, "chat", side_effect=responses) as chat:
            self.assertEqual(rag.summarize_document(Mock(), "model", text), "final summary")
        merge_prompts = [call.args[3] for call in chat.call_args_list[5:]]
        for index in range(5):
            self.assertTrue(any(f"fact{index}" in prompt for prompt in merge_prompts))
        self.assertIn("group one", merge_prompts[-1])
        self.assertIn("group two", merge_prompts[-1])

    def test_retrieved_sources_are_shown_even_if_model_omits_citations(self):
        match = rag.EmbeddedChunk(rag.DocumentChunk("folder/report.pdf", "evidence"), [1.0])
        with patch.object(rag, "retrieve", return_value=[match, match]), patch.object(rag, "chat", return_value="Answer"):
            answer = rag.answer_question(Mock(), "chat", "embed", "Question", [match], 2)
        self.assertEqual(answer, "Answer\n\nRetrieved sources: folder/report.pdf")

    def test_provider_failures_have_no_traceback(self):
        request = httpx.Request("POST", "https://api.openai.com/v1/chat/completions")
        errors = [
            (ConnectionError("offline"), "Start Ollama"),
            (AuthenticationError("invalid", response=httpx.Response(401, request=request), body=None), "rejected the API key"),
            (RateLimitError("quota", response=httpx.Response(429, request=request), body=None), "billing/credits"),
        ]
        for error, expected in errors:
            with self.subTest(error=type(error)), patch.object(rag, "main", side_effect=error):
                self.stderr.truncate(0)
                self.stderr.seek(0)
                self.assertEqual(rag.run_cli([]), 1)
                self.assertIn(expected, self.stderr.getvalue())
                self.assertNotIn("Traceback", self.stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
