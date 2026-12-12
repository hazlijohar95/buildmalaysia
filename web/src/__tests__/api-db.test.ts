// Runs the API's endpoints against a loaded database: DATABASE_URL=postgresql:///buildmalaysia pnpm test.
// Skipped without one, as in CI.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { byName, type Outcome } from "@/lib/api/endpoints";
import sql, { withRequestScope } from "@/lib/db";

const url = process.env.DATABASE_URL;
if (url) (env as unknown as Record<string, unknown>).HYPERDRIVE = { connectionString: url };

async function call(name: string, params: Record<string, string | number | undefined> = {}): Promise<Outcome> {
  return withRequestScope(async () => {
    try {
      return await byName(name)!.run(params);
    } finally {
      await sql.end();
    }
  });
}

async function data<T>(name: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const out = await call(name, params);
  if (!out.ok) throw new Error(`${name}: ${out.message}`);
  return out.data as T;
}

const sen = (rm: string | null) => (rm === null ? 0n : BigInt(rm.replace(".", "")));
type Source = { url: string; pdf_page: number } | null;

describe.skipIf(!url)("the API against the loaded data", () => {
  it("adds the year's spending up as the statement does, and cites every ministry's votes", async () => {
    const { statements } = await data<{ statements: number[] }>("list_years");
    const year = statements[0];
    const s = await data<{
      total: Record<string, string | null>;
      ministries: { operating: { source: Source } | null; development: { source: Source } | null }[];
    }>("get_spending", { year });
    const t = s.total;
    expect(sen(t.total_actual_rm)).toBe(
      sen(t.operating_net_actual_rm) + sen(t.development_actual_rm) + sen(t.covid_fund_actual_rm),
    );
    expect(s.ministries.length).toBeGreaterThan(10);
    for (const m of s.ministries) {
      for (const v of [m.operating, m.development]) if (v) expect(v.source?.url).toMatch(/#page=\d+$/);
    }
  });

  it("lists a year's votes and reads each kind down to its lines", async () => {
    const { statements } = await data<{ statements: number[] }>("list_years");
    const year = statements[0];
    const v = await data<{ operating: { code: string }[]; development: { code: string }[] }>("list_votes", { year });
    expect(v.operating.length).toBeGreaterThan(0);
    expect(v.development.length).toBeGreaterThan(0);

    const op = await data<{ kind: string; programmes: { activities: unknown[] }[] }>("get_vote", {
      year,
      code: v.operating.find((x) => x.code.startsWith("B."))!.code,
    });
    expect(op.kind).toBe("operating");
    expect(op.programmes.length).toBeGreaterThan(0);

    const dev = await data<{ kind: string; projects: unknown[] }>("get_vote", { year, code: v.development[0].code });
    expect(dev.kind).toBe("development");
    expect(dev.projects.length).toBeGreaterThan(0);

    const none = await call("get_vote", { year, code: "B.99" });
    expect(none.ok).toBe(false);
  });

  it("pages through a dataset", async () => {
    const { datasets } = await data<{ datasets: { id: string; years: number[] }[] }>("list_datasets");
    const lines = datasets.find((d) => d.id === "operating-lines")!;
    const page = await data<{ total_rows: number; rows: unknown[] }>("get_dataset_rows", {
      id: lines.id,
      year: lines.years[0],
      limit: 7,
      offset: 3,
    });
    expect(page.rows.length).toBe(Math.min(7, Math.max(0, page.total_rows - 3)));
  });

  it("searches contracts", async () => {
    const r = await data<{ count: number; contracts: { awards: unknown[] }[] }>("search_contracts", {
      kind: "tender",
    });
    expect(r.count).toBeGreaterThan(0);
    expect(r.contracts.length).toBeLessThanOrEqual(25);
  });
});
