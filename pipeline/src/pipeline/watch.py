"""Watching the publishers: whether each registered source is still served as pinned, and whether the next
year's statement or budget book has appeared.

Nothing is downloaded. Each URL is asked for its first bytes (an HTTP Range request), which is enough to tell a
PDF from the HTML page a missing file returns, and the response's Content-Range gives the file's full size. A
pinned source whose size differs from the local copy has been replaced: its hash can no longer match.

The next documents are found by the names their publishers have used so far, so a renamed file is missed. A miss
means the watcher says nothing; it never reports a document that is not there.
"""

import re
import ssl
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import certifi

from pipeline.sources import BUDGET_SOURCES, CERTS_DIR, SOURCES, Fetchable
from pipeline.state_sources import STATE_SOURCES

USER_AGENT = "buildmalaysia-pipeline"
TIMEOUT = 60
ATTEMPTS = 4  # MOF drops some connections before it answers
RETRY_PAUSE_SECONDS = 5  # doubled after each failed attempt

JANM_BASE = "https://www.anm.gov.my/images/JANM/Webmaster/BPOPA/Penyata-Kewangan"
MOF_BASE = "https://belanjawan.mof.gov.my/pdf"


@dataclass(frozen=True)
class Probe:
    url: str
    is_pdf: bool
    status: int | None  # None when the server did not answer
    size: int | None  # the full file size, from Content-Range
    error: str | None = None


def probe(url: str, intermediate: str | None = None) -> Probe:
    """The first bytes of `url`, and the file's full size."""
    context = ssl.create_default_context(cafile=certifi.where())
    if intermediate is not None:
        context.load_verify_locations(cafile=CERTS_DIR / intermediate)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Range": "bytes=0-7"})
    for attempt in range(ATTEMPTS):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT, context=context) as response:
                head = response.read(8)
                total = re.fullmatch(r"bytes \d+-\d+/(\d+)", response.headers.get("Content-Range", ""))
                size = int(total.group(1)) if total else None
                return Probe(url, head.startswith(b"%PDF"), response.status, size)
        except urllib.error.HTTPError as error:
            return Probe(url, False, error.code, None)
        except (urllib.error.URLError, OSError) as error:
            # As for downloads: a dropped connection is retried, a timeout is not.
            timed_out = isinstance(error, TimeoutError) or isinstance(getattr(error, "reason", None), TimeoutError)
            if timed_out or attempt == ATTEMPTS - 1:
                return Probe(url, False, None, None, str(error))
            time.sleep(RETRY_PAUSE_SECONDS * 2**attempt)
    raise AssertionError("unreachable")


def next_documents() -> dict[str, list[str]]:
    """The statement and budget book after the latest registered, each with the URLs it would most likely have."""
    year = max(SOURCES) + 1
    budget = max(BUDGET_SOURCES) + 1
    return {
        # JANM has printed the name in capitals (2020-2022) and in title case (2023-2025).
        f"JANM financial statement for {year}": [
            f"{JANM_BASE}/{year}_Penyata_Kewangan_Kerajaan_Persekutuan.pdf",
            f"{JANM_BASE}/{year}_PENYATA_KEWANGAN_KERAJAAN_PERSEKUTUAN.pdf",
        ],
        f"MOF budget book for {budget}": [
            f"{MOF_BASE}/belanjawan{budget}/perbelanjaan/Anggaran_Perbelanjaan_Persekutuan_{budget}.pdf",
        ],
    }


@dataclass(frozen=True)
class Report:
    new: list[tuple[str, Probe]]  # (document, where it was found)
    replaced: list[tuple[str, int, int]]  # (raw path, local size, published size)
    gone: list[tuple[str, Probe]]  # served, but not as a PDF
    unanswered: list[tuple[str, Probe]]  # no answer: says nothing about the file

    def findings(self) -> bool:
        return bool(self.new or self.replaced or self.gone)

    def markdown(self) -> str:
        lines: list[str] = []
        for document, p in self.new:
            lines.append(f"- **New:** the {document} is published at {p.url}. Register it in `sources.py`.")
        for path, local, published in self.replaced:
            lines.append(
                f"- **Replaced:** `{path}` is now {published:,} bytes; the pinned copy is {local:,}. Its hash no"
                " longer matches: download it, compare, and re-pin or keep the old copy."
            )
        for path, p in self.gone:
            lines.append(f"- **Gone:** `{path}` returns HTTP {p.status} without a PDF at {p.url}.")
        for path, p in self.unanswered:
            lines.append(f"- No answer for `{path}` ({p.error}); not a finding by itself.")
        return "\n".join(lines) + "\n" if lines else ""


def registered_sources() -> list[tuple[Fetchable, str | None]]:
    return [
        *((s, None) for s in SOURCES.values()),
        *((s, None) for s in BUDGET_SOURCES.values()),
        *((s, s.intermediate) for s in STATE_SOURCES.values()),
    ]


def watch(raw_dir: Path, probe=probe) -> Report:
    report = Report([], [], [], [])
    for document, urls in next_documents().items():
        found = next((p for p in map(probe, urls) if p.is_pdf), None)
        if found:
            report.new.append((document, found))
    for source, intermediate in registered_sources():
        p = probe(source.url, intermediate)
        local = raw_dir / source.raw_path
        if p.status is None:
            report.unanswered.append((source.raw_path, p))
        elif not p.is_pdf:
            report.gone.append((source.raw_path, p))
        elif p.size is not None and local.exists() and local.stat().st_size != p.size:
            report.replaced.append((source.raw_path, local.stat().st_size, p.size))
    return report
