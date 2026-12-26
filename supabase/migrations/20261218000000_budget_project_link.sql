-- Links each project in a MOF budget book to the same project in the audited statements, so a
-- project's page can set what was proposed and revised beside what was spent.
--
-- Budget book Y prints, per project, the proposed estimate for Y and the revised estimate for
-- Y - 1 (budget_development_project), and in Lampiran F the projects of Y - 1 it drops
-- (budget_dropped_project). Neither carries an identifier that spans documents, and the
-- book's project-level actuals differ from the statement's (MOF counts them differently), so
-- no figure can prove the link. A book row is linked to a statement row when both are in the
-- same vote with the same code, each is the only row printed at that code in its document,
-- and their names are equal once case, spaces and punctuation are ignored: "Naiktaraf Jalan-
-- jalan" and "Naik Taraf Jalan-jalan" are one project, "Institut Sosial Malaysia" and
-- "Institusi Sosial Malaysia" are left apart. Of a book's projects about 98% (Budget 2025),
-- 95% (2026) and 88% (2027) link; the rest show on the budget's vote pages only.
--
-- A book row links to one statement row, in the nearest year loaded: a project row to the
-- statement of the book's year, else of the year before, else two before; a dropped row
-- (a project of Y - 1) to Y - 1, else Y - 2, else Y - 3. development_project_chain then
-- places the statement row, and so the book's figures, in the project's history.
create view budget_project_link as
with statement_row as (
  select fiscal_year, vote_code collate "C" as vote_code, code::text collate "C" as code, pdf_page, line_no,
         regexp_replace(lower(name_ms), '[^a-z0-9]', '', 'g') collate "C" as name_key
  from (
    select *, count(*) over (partition by fiscal_year, vote_code, code) as printed
    from development_project
  ) p
  where printed = 1
),
book_row as (
  select 'estimate' as kind, p.document_id, d.budget_year, p.vote_code collate "C" as vote_code,
         p.code::text collate "C" as code, p.pdf_page, p.line_no,
         regexp_replace(lower(p.name_ms), '[^a-z0-9]', '', 'g') collate "C" as name_key,
         d.budget_year as nearest_year
  from budget_development_project p
  join budget_document d on d.document_id = p.document_id
  union all
  -- Primary key (document_id, vote_code, code): one row per code, printed_times counts repeats.
  select 'dropped', p.document_id, d.budget_year, p.vote_code, p.code::text, p.pdf_page, null,
         regexp_replace(lower(p.name_ms), '[^a-z0-9]', '', 'g'),
         d.budget_year - 1
  from budget_dropped_project p
  join budget_document d on d.document_id = p.document_id
)
select distinct on (b.kind, b.document_id, b.vote_code, b.code)
       b.kind, b.document_id, b.budget_year, b.vote_code, b.code,
       s.fiscal_year, s.pdf_page, s.line_no
from book_row b
join statement_row s
  on s.vote_code = b.vote_code and s.code = b.code and s.name_key = b.name_key
 and s.fiscal_year between b.nearest_year - 2 and b.nearest_year
order by b.kind, b.document_id, b.vote_code, b.code, s.fiscal_year desc;
