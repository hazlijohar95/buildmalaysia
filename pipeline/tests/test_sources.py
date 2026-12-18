import hashlib
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

import pytest

from pipeline import sources
from pipeline.sources import DOWNLOAD_ATTEMPTS, SOURCES, SourceError, ensure_pdf

SOURCE = SOURCES[2025]


def test_download_with_wrong_hash_is_refused_and_not_kept(tmp_path: Path) -> None:
    served = tmp_path / "served.pdf"
    served.write_bytes(b"not the statement")
    source = replace(SOURCE, url=served.as_uri())
    raw_dir = tmp_path / "raw"
    with pytest.raises(SourceError, match="expected 5dd1673c"):
        ensure_pdf(source, raw_dir)
    assert list(raw_dir.rglob("*")) == [raw_dir / "janm"]


def test_download_with_right_hash_is_kept(tmp_path: Path) -> None:
    served = tmp_path / "served.pdf"
    served.write_bytes(b"stand-in document")
    source = replace(SOURCE, url=served.as_uri(), sha256=hashlib.sha256(b"stand-in document").hexdigest())
    path = ensure_pdf(source, tmp_path / "raw")
    assert path == tmp_path / "raw" / "janm" / "2025.pdf"
    assert path.read_bytes() == b"stand-in document"


def test_existing_file_with_wrong_hash_is_refused(tmp_path: Path) -> None:
    existing = tmp_path / "janm" / "2025.pdf"
    existing.parent.mkdir()
    existing.write_bytes(b"tampered")
    with pytest.raises(SourceError, match="refusing to continue"):
        ensure_pdf(SOURCE, tmp_path)
    assert existing.read_bytes() == b"tampered"


DROPPED = urllib.error.URLError(ConnectionResetError("Remote end closed connection without response"))
TIMED_OUT = urllib.error.URLError(TimeoutError("timed out"))


def _flaky(served: Path, failures: int, monkeypatch: pytest.MonkeyPatch, error: Exception = DROPPED) -> list[str]:
    """Make urlopen raise `error` `failures` times before serving `served`; returns the URLs it was asked for."""
    real = urllib.request.urlopen
    asked: list[str] = []

    def urlopen(request: urllib.request.Request, **kwargs: object) -> object:
        asked.append(request.full_url)
        if len(asked) <= failures:
            raise error
        return real(served.as_uri())

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(sources, "RETRY_PAUSE_SECONDS", 0)
    monkeypatch.setattr(sources, "_unreachable", {})
    return asked


def test_a_dropped_connection_is_retried(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    served = tmp_path / "served.pdf"
    served.write_bytes(b"stand-in document")
    asked = _flaky(served, DOWNLOAD_ATTEMPTS - 1, monkeypatch)
    source = replace(SOURCE, sha256=hashlib.sha256(b"stand-in document").hexdigest())
    path = ensure_pdf(source, tmp_path / "raw")
    assert path.read_bytes() == b"stand-in document"
    assert asked == [SOURCE.url] * DOWNLOAD_ATTEMPTS


def test_a_source_still_down_after_every_attempt_names_its_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    asked = _flaky(tmp_path / "never-served.pdf", DOWNLOAD_ATTEMPTS, monkeypatch)
    raw_dir = tmp_path / "raw"
    with pytest.raises(SourceError, match=f"could not download {SOURCE.url} after {DOWNLOAD_ATTEMPTS} attempts"):
        ensure_pdf(SOURCE, raw_dir)
    assert len(asked) == DOWNLOAD_ATTEMPTS
    assert list(raw_dir.rglob("*.part")) == []


def test_a_timeout_is_not_retried_and_not_waited_for_twice(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Melaka's, Perak's and Terengganu's servers do not answer some networks at all; each wait is DOWNLOAD_TIMEOUT.
    asked = _flaky(tmp_path / "never-served.pdf", DOWNLOAD_ATTEMPTS, monkeypatch, TIMED_OUT)
    for _ in range(2):
        with pytest.raises(SourceError, match="after 1 attempt: "):
            ensure_pdf(SOURCE, tmp_path / "raw")
    assert asked == [SOURCE.url]
