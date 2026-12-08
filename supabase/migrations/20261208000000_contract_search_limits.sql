-- The contracts search matches its text against title, agency, reference and
-- supplier. Its query (where() in web/src/lib/contracts.ts) now ORs the three
-- notice columns in one branch, which Postgres answers by combining their
-- trigram indexes only if every column has one. Reference had none, and the
-- old query's correlated EXISTS ruled the indexes out anyway, so every search
-- read the whole table: 230 ms over 300,000 rows, against 12 ms now.
create index procurement_notice_reference_trgm on procurement_notice using gin (reference extensions.gin_trgm_ops);

-- A visitor who gives up does not stop their query: it keeps running and keeps
-- one of Hyperdrive's origin connections until it finishes. Ten seconds is ten
-- times the slowest page query on record (migration 20261106050000), and short enough that a pile
-- of abandoned queries drains instead of taking the database down. The role exists only on
-- the hosted database (scripts/hosted-roles.sql), so a local reset skips this.
do $$
begin
  if exists (select from pg_roles where rolname = 'web_reader') then
    alter role web_reader set statement_timeout = '10s';
  end if;
end
$$;
