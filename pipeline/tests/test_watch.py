from pathlib import Path

from pipeline.sources import BUDGET_SOURCES, SOURCES
from pipeline.watch import Probe, next_documents, registered_sources, watch

LATEST = SOURCES[max(SOURCES)]


def serving(pdfs: dict[str, int], silent: frozenset[str] = frozenset()):
    """A probe that finds a PDF of the given size at each URL in `pdfs`, no answer at `silent`, and 404 elsewhere."""

    def probe(url: str, intermediate: str | None = None) -> Probe:
        if url in silent:
            return Probe(url, False, None, None, "timed out")
        if url in pdfs:
            return Probe(url, True, 206, pdfs[url])
        return Probe(url, False, 404, None)

    return probe


def every_source_as_pinned(raw_dir: Path) -> dict[str, int]:
    """Local copies of the latest statement and budget book, and every registered URL serving a PDF of that size."""
    sizes = {}
    for source, _ in registered_sources():
        sizes[source.url] = 1000
    for source in (LATEST, BUDGET_SOURCES[max(BUDGET_SOURCES)]):
        path = raw_dir / source.raw_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x" * 1000)
    return sizes


def test_nothing_to_report_when_every_source_is_as_pinned(tmp_path: Path) -> None:
    report = watch(tmp_path, serving(every_source_as_pinned(tmp_path)))
    assert not report.findings()
    assert report.markdown() == ""


def test_the_next_statement_is_found_under_either_spelling(tmp_path: Path) -> None:
    year = max(SOURCES) + 1
    title, capitals = next_documents()[f"JANM financial statement for {year}"]
    assert title.endswith(f"/{year}_Penyata_Kewangan_Kerajaan_Persekutuan.pdf")
    report = watch(tmp_path, serving(every_source_as_pinned(tmp_path) | {capitals: 5000}))
    assert [(d, p.url) for d, p in report.new] == [(f"JANM financial statement for {year}", capitals)]
    assert "Register it in `sources.py`" in report.markdown()


def test_a_pinned_source_served_at_another_size_is_reported_replaced(tmp_path: Path) -> None:
    sizes = every_source_as_pinned(tmp_path) | {LATEST.url: 1234}
    report = watch(tmp_path, serving(sizes))
    assert report.replaced == [(LATEST.raw_path, 1000, 1234)]


def test_a_source_no_longer_served_is_gone_but_an_unanswered_one_is_not_a_finding(tmp_path: Path) -> None:
    sizes = every_source_as_pinned(tmp_path)
    budget = BUDGET_SOURCES[max(BUDGET_SOURCES)]
    del sizes[budget.url]
    report = watch(tmp_path, serving(sizes, silent=frozenset({LATEST.url})))
    assert [(path, p.status) for path, p in report.gone] == [(budget.raw_path, 404)]
    assert [path for path, _ in report.unanswered] == [LATEST.raw_path]
    only_silent = watch(tmp_path, serving(every_source_as_pinned(tmp_path), silent=frozenset({LATEST.url})))
    assert not only_silent.findings()
    assert "not a finding by itself" in only_silent.markdown()
