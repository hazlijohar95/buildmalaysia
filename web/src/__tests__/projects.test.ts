import { describe, expect, it } from "vitest";
import { parseSen } from "@/lib/money";
import {
  budgetedYears,
  costRises,
  largestRises,
  projectCounts,
  projectEvents,
  projectHref,
  spentAfterDropping,
  steepestRises,
  type BookFigure,
  type ProjectHistory,
  type ProjectSummary,
  type ProjectYear,
} from "@/lib/queries/projects";

const DOC = "https://example.anm.gov.my/penyata.pdf";

// Figures as the local database holds them (sen), from the FY2017-FY2022 statements.
function row(
  key: string,
  figures: { cost: number; prior: number; actual: number; toDate: number },
  previous: string[] = [],
  cumulative_matches: boolean | null = previous.length ? true : null,
): ProjectYear {
  const [year, vote, code, page] = key.split("/");
  return {
    key,
    fiscal_year: Number(year),
    vote_code: vote,
    code,
    name_ms: "PRIMA",
    total_cost_sen: parseSen(figures.cost),
    plan_actual_prior_sen: parseSen(figures.prior),
    estimate_sen: parseSen(figures.actual),
    actual_sen: parseSen(figures.actual),
    plan_actual_to_date_sen: parseSen(figures.toDate),
    prior_plan: Number(year) > 2021 ? "RMKe-12" : "RMKe-11",
    plan: Number(year) >= 2021 ? "RMKe-12" : "RMKe-11",
    doc_url: DOC,
    left: { pdf_page: Number(page), book_page: Number(page) - 12 },
    right: { pdf_page: Number(page) + 1, book_page: Number(page) - 11 },
    previous,
    cumulative_matches,
  };
}

const prima: ProjectHistory = {
  chain_id: "2022/P.43/00110/218/56",
  years: [
    row("2017/P.06/00110/219/19", { cost: 843500000000, prior: 162000000000, actual: 0, toDate: 162000000000 }),
    row(
      "2018/P.06/00110/218/21",
      { cost: 174500000100, prior: 162000000000, actual: 12500000000, toDate: 174500000000 },
      ["2017/P.06/00110/219/19"],
    ),
    row("2018/P.43/00110/242/17", { cost: 668999999900, prior: 0, actual: 37500000000, toDate: 37500000000 }),
    row(
      "2019/P.43/00110/198/75",
      { cost: 843500000000, prior: 212000000000, actual: 74195973400, toDate: 286195973400 },
      ["2018/P.06/00110/218/21", "2018/P.43/00110/242/17"],
    ),
    row(
      "2020/P.43/00110/234/44",
      { cost: 843500000000, prior: 286195973400, actual: 100000000, toDate: 286295973400 },
      ["2019/P.43/00110/198/75"],
    ),
    row("2021/P.43/00110/230/65", { cost: 0, prior: 286295973400, actual: 0, toDate: 0 }, ["2020/P.43/00110/234/44"]),
    row("2022/P.43/00110/218/56", { cost: 779304026600, prior: 0, actual: 11400000000, toDate: 11400000000 }, [
      "2021/P.43/00110/230/65",
    ]),
  ],
};

describe("projectEvents", () => {
  const events = projectEvents(prima);

  it("reads the year two rows became one as a merge, not a restatement", () => {
    expect(events.filter((e) => e.kind === "restated")).toEqual([]);
    const merged = events.filter((e) => e.kind === "merged");
    expect(merged).toHaveLength(1);
    expect(merged[0].fiscal_year).toBe(2019);
    expect(merged[0].kind === "merged" && merged[0].previous.map((p) => p.vote_code)).toEqual(["P.06", "P.43"]);
  });

  it("compares the total cost of the merged rows, so the split year is not a change", () => {
    const costs = events.filter((e) => e.kind === "cost");
    // 2017, 2018 (1,745,000,001 + 6,689,999,999), 2019 and 2020 all print RM 8,435,000,000.00.
    expect(costs.map((e) => e.fiscal_year)).toEqual([2022]);
  });

  it("skips a year that prints no total cost and compares with the last year that did", () => {
    const [change] = events.filter((e) => e.kind === "cost");
    expect(change.kind === "cost" && [change.from.fiscal_year, change.to.fiscal_year]).toEqual([2020, 2022]);
    expect(change.kind === "cost" && change.change_sen).toBe(779304026600 - 843500000000);
    expect(change.kind === "cost" && change.percent.toFixed(2)).toBe("-7.61");
  });

  it("states a restatement with what each statement printed", () => {
    // FY2018 P.62 91000 prints RM 208,182,015.38 spent to date (p251); FY2019 prints RM 1,236,967,332.82 to 2018 (p208).
    const apmm: ProjectHistory = {
      chain_id: "2019/P.62/91000/208/33",
      years: [
        row("2018/P.62/91000/250/19", { cost: 254228736900, prior: 0, actual: 20818201538, toDate: 20818201538 }),
        row(
          "2019/P.62/91000/208/33",
          { cost: 454528210000, prior: 123696733282, actual: 34396329496, toDate: 158093062778 },
          ["2018/P.62/91000/250/19"],
          false,
        ),
      ],
    };
    const [restated] = projectEvents(apmm).filter((e) => e.kind === "restated");
    expect(restated).toMatchObject({ fiscal_year: 2019, difference_sen: 123696733282 - 20818201538 });
    expect(restated.kind === "restated" && restated.previous[0].right.pdf_page).toBe(251);
    expect(restated.kind === "restated" && restated.current.left.pdf_page).toBe(208);
  });

  it("notes a move to another vote", () => {
    const moved: ProjectHistory = {
      chain_id: "2019/P.63/05011/210/34",
      years: [
        row("2018/P.64/05011/252/16", { cost: 1, prior: 0, actual: 0, toDate: 5 }),
        row("2019/P.63/05011/210/34", { cost: 1, prior: 5, actual: 0, toDate: 5 }, ["2018/P.64/05011/252/16"]),
      ],
    };
    expect(projectEvents(moved).map((e) => [e.kind, e.fiscal_year])).toEqual([["moved", 2019]]);
  });
});

function summary(chain_id: string, first: [number, number] | null, last: [number, number] | null, years = 3) {
  const [fiscal_year, vote_code, code] = chain_id.split("/");
  return {
    chain_id,
    latest: { fiscal_year: Number(fiscal_year), vote_code, code, name_ms: chain_id },
    first_year: 2016,
    years,
    restatements: 0,
    cost:
      first && last
        ? { first_year: first[0], first_sen: parseSen(first[1]), last_year: last[0], last_sen: parseSen(last[1]) }
        : null,
  } satisfies ProjectSummary;
}

describe("cost rises", () => {
  const projects = [
    summary("2025/P.27/1/1/1", [2016, 1_000_000_000_00], [2025, 3_000_000_000_00]),
    summary("2025/P.28/2/1/1", [2016, 5_000_000_00], [2025, 50_000_000_00]),
    summary("2025/P.29/3/1/1", [2016, 20_000_000_00], [2025, 10_000_000_00]),
    summary("2025/P.30/4/1/1", [2025, 9_000_000_00], [2025, 9_000_000_00]),
    summary("2025/P.31/5/1/1", null, null),
  ];
  const rises = costRises(projects);

  it("counts only a printed total cost that rose between two different years", () => {
    expect(rises.map((r) => r.project.chain_id)).toEqual(["2025/P.27/1/1/1", "2025/P.28/2/1/1"]);
  });

  it("ranks by ringgit, and by percent only above the floor", () => {
    expect(largestRises(rises, 1).map((r) => r.rise_sen)).toEqual([2_000_000_000_00]);
    expect(steepestRises(rises, 50, parseSen(10_000_000_00)).map((r) => r.percent)).toEqual([200]);
  });

  it("counts histories by how many statements print them", () => {
    const counts = projectCounts([summary("a/P.1/1", null, null, 10), summary("b/P.1/1", null, null, 2)], 10);
    expect(counts).toMatchObject({ projects: 2, spanningThree: 1, spanningAll: 1 });
  });
});

describe("projectHref", () => {
  it("uses the vote slug, as vote pages do", () => {
    expect(projectHref({ fiscal_year: 2025, vote_code: "P.43", code: "00110" })).toBe("/2025/project/P43/00110");
  });
});

describe("budgetedYears", () => {
  // AKSEM, P.62 03000, as the local database holds it. Budget 2025 drops it from 2024 (Lampiran F, book p.529),
  // Budget 2026 funds it again, and Budget 2027 drops it from 2026 (book p.574).
  const BOOK = "https://example.mof.gov.my/budget.pdf";
  const aksem: ProjectHistory = {
    chain_id: "2025/P.62/03000/246/41",
    years: [
      row("2024/P.62/03000/238/41", { cost: 10300000000, prior: 5841972437, actual: 2259888903, toDate: 8101861340 }),
      row("2025/P.62/03000/246/41", { cost: 10300000000, prior: 8101861340, actual: 118078514, toDate: 8219939854 }, [
        "2024/P.62/03000/238/41",
      ]),
    ],
  };
  function figure(
    kind: BookFigure["kind"],
    budget_year: number,
    amount: number,
    revised: number | null,
    statement_key: string,
  ): BookFigure {
    return {
      kind,
      budget_year,
      vote_code: "P.62",
      code: "03000",
      name_ms: "Agensi Kawalan Sempadan Malaysia (AKSEM)",
      amount_sen: parseSen(amount),
      revised_sen: revised === null ? null : parseSen(revised),
      doc_url: BOOK,
      pdf_page: 500 + budget_year - 2000,
      book_page: 489 + budget_year - 2000,
      statement_key,
    };
  }
  const dropped2025 = figure("dropped", 2025, 2000000000, null, "2024/P.62/03000/238/41");
  const estimate2026 = figure("estimate", 2026, 1400000, 130000000, "2025/P.62/03000/246/41");
  const dropped2027 = figure("dropped", 2027, 1400000, null, "2025/P.62/03000/246/41");
  const elsewhere = { ...estimate2026, vote_code: "P.63", statement_key: "2025/P.63/03000/250/2" };
  const statements = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  const years = budgetedYears(aksem, [dropped2025, estimate2026, dropped2027, elsewhere], statements);
  const brief = years.map((y) => ({
    year: y.fiscal_year,
    proposed: y.proposed.map((f) => f.budget_year),
    revised: y.revised.map((f) => f.budget_year),
    dropped: y.dropped.map((f) => f.budget_year),
    spent: y.spent?.map((r) => r.actual_sen) ?? null,
  }));

  it("files each book's figures under the fiscal year they are for, beside the statement's spending", () => {
    expect(brief).toEqual([
      { year: 2024, proposed: [], revised: [], dropped: [2025], spent: [2259888903] },
      { year: 2025, proposed: [], revised: [2026], dropped: [], spent: [118078514] },
      { year: 2026, proposed: [2026], revised: [], dropped: [2027], spent: null },
      { year: 2027, proposed: [], revised: [], dropped: [], spent: null },
    ]);
  });

  it("finds the spending in the year a budget said the project would not continue", () => {
    expect(spentAfterDropping(years)).toEqual([
      { dropped: dropped2025, spent: [aksem.years[1]], spent_sen: 118078514 },
    ]);
  });

  it("does not show a zero revised estimate as a revision", () => {
    const fresh = figure("estimate", 2027, 500000000, 0, "2025/P.62/03000/246/41");
    expect(budgetedYears(aksem, [fresh], statements).map((y) => [y.fiscal_year, y.revised.length])).toEqual([
      [2027, 0],
    ]);
  });

  it("says a year printed in a loaded statement but not this project is not printed, not unaudited", () => {
    const later = figure("estimate", 2025, 100, 0, "2024/P.62/03000/238/41");
    const [y] = budgetedYears({ ...aksem, years: [aksem.years[0]] }, [later], statements);
    expect(y).toMatchObject({ fiscal_year: 2025, spent: [] });
  });
});
