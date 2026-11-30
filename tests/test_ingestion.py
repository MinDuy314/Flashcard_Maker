import base64
import io
import json
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import fitz
import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import DocExtract
import api_server
from youtube_transcript_api._errors import TranscriptsDisabled, VideoUnavailable


def test_markitdown_extracts_real_docx():
    sample_docx = ROOT_DIR / "SampleResult" / "Trial_1" / "sample_english_flashcard_test.docx"
    assert sample_docx.exists()
    result = DocExtract.extract_document_with_metadata(sample_docx)
    assert result["extractor"] == "markitdown"
    assert result["sourceType"] == "docx"
    assert len(result["text"].strip()) > 50
    assert len(result["segments"]) >= 1


def test_pdf_extraction_with_page_markers(tmp_path):
    pdf_path = tmp_path / "sample_notes.pdf"
    doc = fitz.open()
    page1 = doc.new_page()
    page1.insert_text((72, 72), "Page One: Spaced Repetition improves long-term retention.")
    page2 = doc.new_page()
    page2.insert_text((72, 72), "Page Two: Retrieval Practice strengthens memory recall.")
    doc.save(str(pdf_path))
    doc.close()

    result = DocExtract.extract_document_with_metadata(pdf_path, original_filename="lecture.pdf")
    assert result["originalFilename"] == "lecture.pdf"
    assert result["sourceType"] == "pdf"
    assert "Spaced Repetition" in result["text"]
    assert "Retrieval Practice" in result["text"]


def test_markdown_extraction_preserves_headings(tmp_path):
    md_file = tmp_path / "notes.md"
    md_file.write_text("# Thermodynamics\nFirst law conserves energy.\n## Entropy\nMeasure of disorder.\n", encoding="utf-8")
    result = DocExtract.extract_document_with_metadata(md_file)
    assert result["sourceType"] == "md"
    headings = [s.get("sectionHeading") for s in result["segments"]]
    assert "Thermodynamics" in headings
    assert "Entropy" in headings


def test_youtube_url_validation():
    assert DocExtract.extract_youtube_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert DocExtract.extract_youtube_video_id("https://youtu.be/dQw4w9WgXcQ?t=42") == "dQw4w9WgXcQ"
    assert DocExtract.extract_youtube_video_id("https://www.youtube.com/shorts/abcDEF12345") == "abcDEF12345"
    assert DocExtract.extract_youtube_video_id("https://example.com/watch?v=dQw4w9WgXcQ") is None
    assert DocExtract.extract_youtube_video_id("not-a-url") is None


def test_youtube_transcript_timestamps_and_error_handling():
    with pytest.raises(DocExtract.YouTubeIngestionError) as exc_info:
        DocExtract.extract_youtube_transcript("https://invalid.example.com/video")
    assert exc_info.value.code == "INVALID_YOUTUBE_URL"

    fake_transcript = SimpleNamespace(
        language_code="en",
        is_generated=False,
        fetch=lambda: [
            SimpleNamespace(text="Welcome to active recall.", start=12.4, duration=3.0),
            SimpleNamespace(text="Let us review FSRS.", start=65.2, duration=4.1),
        ],
    )

    with patch.object(DocExtract, "YouTubeTranscriptApi") as mock_api_cls:
        mock_api_cls.return_value.list.return_value = [fake_transcript]
        res = DocExtract.extract_youtube_transcript("https://youtu.be/dQw4w9WgXcQ")
        assert res["videoId"] == "dQw4w9WgXcQ"
        assert res["segments"][0]["startSec"] == 12.4
        assert res["segments"][0]["label"] == "[00:12]"
        assert res["segments"][1]["label"] == "[01:05]"
        assert "[00:12] Welcome to active recall." in res["text"]

    # Missing / disabled captions
    with patch.object(DocExtract, "YouTubeTranscriptApi") as mock_api_cls:
        mock_api_cls.return_value.list.side_effect = TranscriptsDisabled("dQw4w9WgXcQ")
        with pytest.raises(DocExtract.YouTubeIngestionError) as disabled_err:
            DocExtract.extract_youtube_transcript("https://youtu.be/dQw4w9WgXcQ")
        assert disabled_err.value.code == "NO_CAPTIONS_AVAILABLE"

    # Private / unavailable video
    with patch.object(DocExtract, "YouTubeTranscriptApi") as mock_api_cls:
        mock_api_cls.return_value.list.side_effect = VideoUnavailable("dQw4w9WgXcQ")
        with pytest.raises(DocExtract.YouTubeIngestionError) as unavail_err:
            DocExtract.extract_youtube_transcript("https://youtu.be/dQw4w9WgXcQ")
        assert unavail_err.value.code == "VIDEO_UNAVAILABLE"


def test_api_server_ingest_security_and_temp_cleanup_on_failure(monkeypatch):
    monkeypatch.setenv("BACKEND_API_SECRET", "unit-test-secret")
    server = ThreadingHTTPServer(("127.0.0.1", 0), api_server.FlashcardAPIHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        # 1. Missing bearer token -> 401
        req_unauth = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/ingest/file",
            data=json.dumps({"filename": "a.txt", "contentBase64": "aGVsbG8="}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(req_unauth)
        assert err.value.code == 401

        # 2. Valid docx upload -> 200 and temp file cleaned up
        sample_docx = ROOT_DIR / "SampleResult" / "Trial_1" / "sample_english_flashcard_test.docx"
        b64 = base64.b64encode(sample_docx.read_bytes()).decode("ascii")
        before_files = set(os.listdir(tempfile.gettempdir()))
        req_ok = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/ingest/file",
            data=json.dumps({"filename": "..\\..\\sample.docx", "contentBase64": b64}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer unit-test-secret",
            },
            method="POST",
        )
        with urllib.request.urlopen(req_ok) as resp:
            assert resp.status == 200
            payload = json.loads(resp.read().decode("utf-8"))
            assert payload["extractor"] == "markitdown"
            assert payload["originalFilename"] == "sample.docx"
        after_files = set(os.listdir(tempfile.gettempdir()))
        assert [f for f in (after_files - before_files) if f.endswith(".docx")] == []

        # 3. Disguised ELF binary renamed to .txt -> 400
        elf_b64 = base64.b64encode(b"\x7fELF\x02\x01\x01\x00").decode("ascii")
        req_elf = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/ingest/file",
            data=json.dumps({"filename": "evil.txt", "contentBase64": elf_b64}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer unit-test-secret",
            },
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as elf_err:
            urllib.request.urlopen(req_elf)
        assert elf_err.value.code == 400

        # 4. Non-OOXML ZIP renamed to .docx -> 400
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("not_word.txt", "fake")
        fake_docx_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        req_fake_docx = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/ingest/file",
            data=json.dumps({"filename": "fake.docx", "contentBase64": fake_docx_b64}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer unit-test-secret",
            },
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as docx_err:
            urllib.request.urlopen(req_fake_docx)
        assert docx_err.value.code == 400

        # 5. Temp file MUST still be deleted when extraction raises an exception mid-flight
        before_fail = set(os.listdir(tempfile.gettempdir()))
        with patch.object(api_server, "extract_document_with_metadata", side_effect=RuntimeError("Boom")):
            req_boom = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/ingest/file",
                data=json.dumps({"filename": "boom.docx", "contentBase64": b64}).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer unit-test-secret",
                },
                method="POST",
            )
            with pytest.raises(urllib.error.HTTPError) as boom_err:
                urllib.request.urlopen(req_boom)
            assert boom_err.value.code == 500
        after_fail = set(os.listdir(tempfile.gettempdir()))
        assert [f for f in (after_fail - before_fail) if f.endswith(".docx")] == []
    finally:
        server.shutdown()
        server.server_close()
