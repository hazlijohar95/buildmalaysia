"""How budget-book projects are linked to the audited statements' projects (budget_project_link)."""

import os
from collections.abc import Iterator

import psycopg
import pytest

from pipeline.__main__ import ingest_budget
from pipeline.load import load_year
from pipeline.sources import BUDGET_SOURCES, DEFAULT_RAW_DIR, SOURCES, retrieved_at
from pipeline.year import parse_year

pytestmark = pytest.mark.integration

DATABASE_URL = os.environ.get("PIPELINE_DATABASE_URL", "postgresql:///buildmalaysia_pipeline")


@pytest.fixture(scope="module")
def conn() -> Iterator[psycopg.Connection]:
    """Every statement and budget book loaded. Statements already loaded are kept; every book is reloaded in full,
    since test_budget.py loads some without their Lampiran F."""
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn:
        statements = {row[0] for row in conn.execute("select document_id from development_statement")}
        for source in SOURCES.values():
            if source.id in statements:
                continue
            parsed = parse_year(source, DEFAULT_RAW_DIR)
            load_year(
                conn, source, parsed.operating, parsed.development, parsed.revenue, parsed.pages,
                retrieved_at(parsed.pdf), parsed.covid, parsed.operating_ocr_engine,
            )  # fmt: skip
        for year in sorted(BUDGET_SOURCES):
            assert ingest_budget(year, DATABASE_URL, DEFAULT_RAW_DIR) == 0
        yield conn


def links(conn: psycopg.Connection, vote: str, code: str) -> list[tuple[str, int, int]]:
    """(kind, budget year, statement year) for every book row at this vote and code."""
    return conn.execute(
        "select kind, budget_year, fiscal_year from budget_project_link where (vote_code, code) = (%s, %s)"
        " order by kind, budget_year",
        (vote, code),
    ).fetchall()


def test_how_many_of_each_books_rows_link(conn: psycopg.Connection) -> None:
    counts = conn.execute(
        "select kind, budget_year, budget_year - fiscal_year, count(*) from budget_project_link group by 1, 2, 3"
    ).fetchall()
    assert sorted(counts) == [
        # Lampiran F: 54, 84 and 32 projects dropped.
        ("dropped", 2025, 1, 49),
        ("dropped", 2026, 1, 72),
        ("dropped", 2026, 2, 3),
        ("dropped", 2027, 2, 28),  # no FY2026 statement yet, so to FY2025
        # The project tables: 683, 640 and 645 projects.
        ("estimate", 2025, 0, 666),
        ("estimate", 2025, 1, 5),
        ("estimate", 2026, 1, 605),
        ("estimate", 2026, 2, 4),
        ("estimate", 2027, 2, 567),
    ]


def test_every_link_joins_one_code_in_one_vote_under_one_name(conn: psycopg.Connection) -> None:
    bad = conn.execute(
        """
        with book as (
          select 'estimate' as kind, document_id, vote_code, code::text as code, name_ms from budget_development_project
          union all
          select 'dropped', document_id, vote_code, code::text, name_ms from budget_dropped_project
        )
        select l.kind, l.document_id, l.vote_code, l.code, b.name_ms, p.name_ms
        from budget_project_link l
        join book b using (kind, document_id, vote_code, code)
        join development_project p using (fiscal_year, vote_code, pdf_page, line_no)
        where p.code::text <> l.code
           or regexp_replace(lower(b.name_ms), '[^a-z0-9]', '', 'g')
              <> regexp_replace(lower(p.name_ms), '[^a-z0-9]', '', 'g')
        """
    ).fetchall()
    assert bad == []
    repeated = conn.execute(
        "select kind, document_id, vote_code, code from budget_project_link group by 1, 2, 3, 4 having count(*) > 1"
    ).fetchall()
    assert repeated == []


def test_names_differing_only_in_spacing_are_linked(conn: psycopg.Connection) -> None:
    # Budget 2025 prints P.27 60000 "Naiktaraf Jalanraya dan Laluan"; the FY2025 statement
    # "Naik Taraf Jalan Raya dan Laluan".
    assert links(conn, "P.27", "60000") == [
        ("estimate", 2025, 2025),
        ("estimate", 2026, 2025),
        ("estimate", 2027, 2025),
    ]


def test_a_different_word_is_not_linked(conn: psycopg.Connection) -> None:
    # Budget 2025 prints P.48 00900 as "Institut Sosial Malaysia"; every statement as "Institusi Sosial Malaysia".
    assert ("estimate", 2025) not in [(kind, year) for kind, year, _ in links(conn, "P.48", "00900")]


def test_a_dropped_project_links_to_the_year_it_was_dropped_from(conn: psycopg.Connection) -> None:
    # AKSEM, P.62 03000: Budget 2025 drops it from 2024 (book p.529), Budget 2026 funds it
    # again, and Budget 2027 drops it from 2026 (book p.574), linked to FY2025, the latest statement.
    assert links(conn, "P.62", "03000") == [("dropped", 2025, 2024), ("dropped", 2027, 2025), ("estimate", 2026, 2025)]
