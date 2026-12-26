-- Indexes for the contract and company pages, whose reads took 82% of the hosted database's time in the week it went
-- down under crawlers (22 December 2026). Each page asks about one contract's peers: the same method and category, the
-- same ministry and year, the same buyer and category, the same winner. None of those had an index that fits, so a page
-- read tens of thousands of blocks. The indexes carry the columns the queries add up, so most reads never touch the
-- tables.

-- Peers: the same method and category, by price. `dated` is for the tender-limit chart, which reads every quotation.
create index procurement_notice_peers on procurement_notice (kind, category, total_sen) include (dated);

-- A ministry's contracts in a year. Replaces the index on ministry alone.
create index procurement_notice_ministry_dated on procurement_notice (ministry, dated) include (total_sen);
drop index procurement_notice_ministry;

-- A buyer's market: its contracts in one category over some years, and its total between two dates.
create index procurement_notice_buyer on procurement_notice (agency, category, dated) include (kind, id, total_sen);

-- The key a company is known by, as supplierKey() in web/src/lib/contracts.ts computes it. It was worked out again for
-- every award on every read. Not declared "not null": publish-procurement.py stages rows in a table made `like` this one,
-- which copies that constraint but not the expression.
alter table procurement_award add column supplier_key text
  generated always as (regexp_replace(upper(supplier), '[^A-Z0-9]+', '', 'g')) stored;
create index procurement_award_company on procurement_award (supplier_key) include (kind, notice_id, amount_sen);
