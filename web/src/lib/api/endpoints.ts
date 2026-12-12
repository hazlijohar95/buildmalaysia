// The public API's endpoints, declared once: /api/v1 routes a URL to one, /mcp offers each as a tool, and /developers
// prints them. Every endpoint only reads, and every figure it returns carries the page it was printed on.
import { cite, citeSpread, ringgit } from "@/lib/api/format";
import type { ParamSpec, Params } from "@/lib/api/params";
import { CONTRACTS_PER_PAGE, KINDS, SORTS, canonicalMinistry, contractHref, searchContracts } from "@/lib/contracts";
import type { ContractKind, ContractSort } from "@/lib/contracts";
import { DATASETS } from "@/lib/datasets";
import { getBudgetYears } from "@/lib/queries/budget";
import {
  DATAGOVMY_LICENCE,
  SERIES,
  fieldUnit,
  getIndicatorDatasets,
  getSeries,
  type SeriesId,
} from "@/lib/queries/economy";
import { getDevelopmentVote, getDevelopmentVotes, type DevelopmentAmounts } from "@/lib/queries/development";
import { getVoteSummaries } from "@/lib/queries/overview";
import { getFederalSpending, getMinistrySpending } from "@/lib/queries/spending";
import { getActivityTotals, getProgrammeTotals, getVoteHeader, getVoteTotalPages } from "@/lib/queries/vote-detail";
import type { Sen } from "@/lib/money";
import { slugToVoteCode, voteCodeToSlug } from "@/lib/citations";
import { slugify } from "@/lib/slug";
import { getLoadedYears } from "@/lib/years";

/** What an endpoint answers: the data, or why there is none. */
export type Outcome = { ok: true; data: unknown } | { ok: false; status: 404; message: string };

export interface Endpoint {
  /** The MCP tool's name. */
  name: string;
  /** Path under the site, with `{param}` for a path parameter, e.g. "/api/v1/spending/{year}". */
  path: string;
  summary: string;
  description: string;
  params: Record<string, ParamSpec>;
  /** An example URL for /developers, its path parameters filled in. */
  example: string;
  run(params: Params): Promise<Outcome>;
}

const found = (data: unknown): Outcome => ({ ok: true, data });
const missing = (message: string): Outcome => ({ ok: false, status: 404, message });

const YEAR: ParamSpec = {
  type: "integer",
  description: "Fiscal year, e.g. 2024. /api/v1/years lists the loaded years.",
  min: 2000,
  max: 2100,
  required: true,
};

/** The site's address; every figure the API returns links to the page that shows it. */
export const SITE_URL = "https://buildmalaysia.com";

/** A vote as printed, B.63, or as the site's addresses write it, B63. */
const VOTE_CODE = /^[BTPbtp]\.?\d{2}$/;

const votePage = (year: number, code: string) => `${SITE_URL}/${year}/vote/${voteCodeToSlug(code)}`;

async function yearMissing(year: number): Promise<Outcome> {
  const years = await getLoadedYears();
  return missing(`No audited statement is loaded for ${year}. Loaded years: ${[...years].sort().join(", ")}.`);
}

function developmentAmounts(a: DevelopmentAmounts) {
  return {
    total_cost_rm: ringgit(a.total_cost_sen),
    estimate_rm: ringgit(a.estimate_sen),
    actual_loan_rm: ringgit(a.actual_loan_sen),
    actual_rm: ringgit(a.actual_sen),
    plan_actual_to_date_rm: ringgit(a.plan_actual_to_date_sen),
  };
}

interface OperatingFigures {
  original_sen: Sen;
  supplementary_sen: Sen | null;
  virement_sen: Sen | null;
  revised_sen: Sen;
  actual_sen: Sen;
  pdf_page: number;
  book_page: number;
  doc_url: string;
}

function operatingAmounts(r: OperatingFigures) {
  return {
    original_rm: ringgit(r.original_sen),
    supplementary_rm: ringgit(r.supplementary_sen),
    virement_rm: ringgit(r.virement_sen),
    revised_rm: ringgit(r.revised_sen),
    actual_rm: ringgit(r.actual_sen),
    source: cite(r.doc_url, r.pdf_page, r.book_page),
  };
}

const years: Endpoint = {
  name: "list_years",
  path: "/api/v1/years",
  summary: "The years loaded",
  description:
    "The fiscal years with an audited federal financial statement loaded (actual spending), and the years with a " +
    "Ministry of Finance budget book loaded (estimates). Newest first.",
  params: {},
  example: "/api/v1/years",
  async run() {
    const [statements, budgets] = await Promise.all([getLoadedYears(), getBudgetYears()]);
    return found({ statements, budgets });
  },
};

const spending: Endpoint = {
  name: "get_spending",
  path: "/api/v1/spending/{year}",
  summary: "A year's federal spending, in total and by ministry",
  description:
    "Actual federal spending in a fiscal year from the audited statement: operating spending less its transfer to " +
    "the Development Fund, plus development spending, plus the COVID-19 Fund where there was one, so no ringgit is " +
    "counted twice. Then each ministry with its operating (B.nn) and development (P.nn) vote, largest first.",
  params: { year: { ...YEAR, path: true } },
  example: "/api/v1/spending/2024",
  async run({ year }) {
    const y = year as number;
    const [total, ministries, pages] = await Promise.all([
      getFederalSpending(y),
      getMinistrySpending(y),
      getVoteTotalPages(y),
    ]);
    if (!total) return yearMissing(y);
    const vote = (code: string | null, actual: Sen | null) => {
      if (code === null) return null;
      const page = pages.get(code);
      return {
        vote_code: code,
        actual_rm: ringgit(actual),
        source: page ? cite(page.doc_url, page.pdf_page, page.book_page) : null,
      };
    };
    return found({
      fiscal_year: y,
      total: {
        operating_actual_rm: ringgit(total.operating_actual_sen),
        development_fund_transfer_rm: ringgit(total.development_fund_transfer_sen),
        operating_net_actual_rm: ringgit(total.operating_net_actual_sen),
        development_actual_rm: ringgit(total.development_actual_sen),
        covid_fund_actual_rm: ringgit(total.covid_fund_actual_sen),
        total_actual_rm: ringgit(total.total_actual_sen),
        sources: {
          operating: cite(total.doc_url, total.operating_pdf_page, total.operating_book_page),
          development_fund_transfer: cite(total.doc_url, total.transfer_pdf_page, total.transfer_book_page),
          development: cite(total.doc_url, total.development_pdf_page, total.development_book_page),
          covid_fund:
            total.covid_fund_pdf_page === null || total.covid_fund_book_page === null
              ? null
              : cite(total.doc_url, total.covid_fund_pdf_page, total.covid_fund_book_page),
        },
      },
      ministries: ministries.map((m) => ({
        body_id: m.body_id,
        body_name_ms: m.body_name_ms,
        name_ms: m.name_ms,
        actual_rm: ringgit(m.actual_sen),
        operating: vote(m.operating_vote_code, m.operating_actual_sen),
        development: vote(m.development_vote_code, m.development_actual_sen),
        url: `${SITE_URL}/ministries/${slugify(m.body_name_ms)}`,
      })),
    });
  },
};

const votes: Endpoint = {
  name: "list_votes",
  path: "/api/v1/votes",
  summary: "Every vote in a year, with its totals",
  description:
    "Every vote the audited statement prints for a fiscal year. Operating votes (B.nn supply, T.nn charged) carry " +
    "the original estimate, supplementary, virement, revised total and actual; supplementary and virement are null " +
    "before 2020, when the statement printed no such columns. Development votes (P.nn) carry the project cost, the " +
    "year's estimate and actual, the loan-funded part of the actual and spending under the Malaysia Plan to date.",
  params: {
    year: YEAR,
    kind: {
      type: "enum",
      description: "operating or development. Both when left out.",
      values: ["operating", "development"],
    },
  },
  example: "/api/v1/votes?year=2024&kind=operating",
  async run({ year, kind }) {
    const y = year as number;
    const [operating, development] = await Promise.all([
      kind === "development" ? Promise.resolve([]) : getVoteSummaries(y),
      kind === "operating" ? Promise.resolve([]) : getDevelopmentVotes(y),
    ]);
    if (operating.length === 0 && development.length === 0) return yearMissing(y);
    return found({
      fiscal_year: y,
      ...(kind !== "development" && {
        operating: operating.map((v) => ({
          code: v.code,
          name_ms: v.name_ms,
          section: v.section,
          ...operatingAmounts(v),
          url: votePage(y, v.code),
        })),
      }),
      ...(kind !== "operating" && {
        development: development.map((v) => ({
          code: v.code,
          name_ms: v.name_ms,
          ...developmentAmounts(v),
          source: citeSpread(v.doc_url, v.pdf_page, v.book_page),
          url: votePage(y, v.code),
        })),
      }),
    });
  },
};

const vote: Endpoint = {
  name: "get_vote",
  path: "/api/v1/votes/{code}",
  summary: "One vote in a year, down to its programmes or projects",
  description:
    "One vote's figures in a fiscal year. An operating vote (B.nn or T.nn) comes with each programme's and " +
    "activity's totals; a development vote (P.nn) with its groups and every project. A vote number is a funding " +
    "line, not a ministry: some numbers have belonged to different ministries in different years.",
  params: {
    code: {
      type: "string",
      description: "The vote's code, e.g. B.63, T.12 or P.40 (B63 works too).",
      maxLength: 6,
      pattern: VOTE_CODE,
      required: true,
      path: true,
    },
    year: YEAR,
  },
  example: "/api/v1/votes/B.63?year=2024",
  async run({ code, year }) {
    const c = slugToVoteCode((code as string).replace(".", "").toUpperCase());
    const y = year as number;
    const noVote = async () => {
      if (!(await getLoadedYears()).includes(y)) return yearMissing(y);
      return missing(`The ${y} statement prints no vote ${c}. /api/v1/votes?year=${y} lists the votes it does.`);
    };
    if (c.startsWith("P.")) {
      const detail = await getDevelopmentVote(y, c);
      if (!detail) return noVote();
      return found({
        fiscal_year: y,
        code: c,
        name_ms: detail.vote.name_ms,
        kind: "development",
        ...developmentAmounts(detail.vote),
        source: citeSpread(detail.vote.doc_url, detail.vote.pdf_page, detail.vote.book_page),
        groups: detail.groups.map((g) => ({
          ordinal: g.ordinal,
          parent_ordinal: g.parent_ordinal,
          name_ms: g.name_ms,
          ...developmentAmounts(g),
          source: citeSpread(g.doc_url, g.pdf_page, g.book_page),
        })),
        projects: detail.projects.map((p) => ({
          code: p.code,
          name_ms: p.name_ms,
          group_ordinal: p.group_ordinal,
          footnote: p.footnote,
          ...developmentAmounts(p),
          source: citeSpread(p.doc_url, p.pdf_page, p.book_page),
        })),
        url: votePage(y, c),
      });
    }
    const [header, programmes, activities] = await Promise.all([
      getVoteHeader(y, c),
      getProgrammeTotals(y, c),
      getActivityTotals(y, c),
    ]);
    if (!header) return noVote();
    return found({
      fiscal_year: y,
      code: c,
      name_ms: header.name_ms,
      kind: "operating",
      section: header.section,
      ...operatingAmounts(header),
      programmes: programmes.map((p) => ({
        code: p.programme_code,
        name_ms: p.programme_name_ms,
        ...operatingAmounts(p),
        activities: activities
          .filter((a) => a.programme_code === p.programme_code)
          .map((a) => ({ code: a.activity_code, name_ms: a.activity_name_ms, ...operatingAmounts(a) })),
      })),
      url: votePage(y, c),
    });
  },
};

const contracts: Endpoint = {
  name: "search_contracts",
  path: "/api/v1/contracts",
  summary: "Search government contracts",
  description:
    "Search every tender, quotation and direct negotiation result published on MyProcurement, with its ministry, " +
    "agency, winners and accepted price. The text is matched against the title, agency, reference and winners. " +
    `${CONTRACTS_PER_PAGE} contracts a page; the count and total cover every match.`,
  params: {
    q: { type: "string", description: "Text to find, e.g. a company or a road's name.", maxLength: 100 },
    ministry: { type: "string", description: "The ministry as MyProcurement names it.", maxLength: 200 },
    kind: { type: "enum", description: "tender, quotation or direct.", values: Object.keys(KINDS) },
    year: { type: "integer", description: "The year the result was decided.", min: 2000, max: 2100 },
    sort: { type: "enum", description: "value (largest first, the default) or newest.", values: Object.keys(SORTS) },
    page: { type: "integer", description: "Page number, from 1.", min: 1, max: 10_000 },
  },
  example: "/api/v1/contracts?q=jalan&kind=tender&year=2025",
  async run({ q, ministry, kind, year, sort, page }) {
    const filters = {
      q: (q as string | undefined) ?? "",
      kind: (kind as ContractKind | undefined) ?? null,
      ministry: ministry ? canonicalMinistry(ministry as string) : null,
      year: (year as number | undefined) ?? null,
      sort: (sort as ContractSort | undefined) ?? "value",
      page: (page as number | undefined) ?? 1,
    };
    const results = await searchContracts(filters);
    return found({
      count: results.count,
      total_rm: ringgit(results.total),
      page: filters.page,
      pages: results.pages,
      per_page: CONTRACTS_PER_PAGE,
      contracts: results.rows.map((c) => ({
        kind: c.kind,
        id: c.id,
        reference: c.reference,
        title: c.title,
        ministry: c.ministry,
        agency: c.agency,
        category: c.category,
        dated: c.dated,
        result_dated: c.resultDated,
        criterion: c.criterion,
        total_rm: ringgit(c.total),
        awards: c.awards.map((a) => ({ supplier: a.supplier, amount_rm: ringgit(a.amount) })),
        source_url: c.sourceUrl,
        url: `${SITE_URL}${contractHref(c)}`,
      })),
    });
  },
};

const datasets: Endpoint = {
  name: "list_datasets",
  path: "/api/v1/datasets",
  summary: "The datasets, their columns and years",
  description:
    "The datasets behind /data: every leaf figure of the audited statements and the budget books, one row per " +
    "fact, each with its source page and URL. Read the rows with /api/v1/datasets/{id}, or download a year as CSV.",
  params: {},
  example: "/api/v1/datasets",
  async run() {
    const all = await Promise.all(
      [...DATASETS.values()].map(async (d) => ({
        id: d.id,
        title: d.title,
        description: d.description,
        columns: d.columns.map((name) => ({ name, description: d.columnDescriptions[name] ?? null })),
        years: await d.years(),
        csv: `${SITE_URL}/data/${d.id}/{year}.csv`,
      })),
    );
    return found({ datasets: all });
  },
};

const LIMIT_DEFAULT = 100;

const datasetRows: Endpoint = {
  name: "get_dataset_rows",
  path: "/api/v1/datasets/{id}",
  summary: "A dataset's rows for a year",
  description:
    "A page of a dataset's rows for one year, in the CSV's order and with its columns: amounts in exact ringgit " +
    "as decimal strings, and the source page and URL in every row. Page through with offset; total_rows counts the " +
    "year's rows.",
  params: {
    id: {
      type: "enum",
      description: "The dataset's id, from /api/v1/datasets.",
      values: [...DATASETS.keys()],
      required: true,
      path: true,
    },
    year: { ...YEAR, description: "The year, from the dataset's years in /api/v1/datasets." },
    limit: { type: "integer", description: `Rows to return, ${LIMIT_DEFAULT} by default.`, min: 1, max: 1000 },
    offset: { type: "integer", description: "Rows to skip, 0 by default.", min: 0, max: 10_000_000 },
  },
  example: "/api/v1/datasets/operating-lines?year=2024&limit=10",
  async run({ id, year, limit, offset }) {
    const dataset = DATASETS.get(id as string);
    if (!dataset) return missing(`No dataset ${String(id)}.`);
    const y = year as number;
    const available = await dataset.years();
    if (!available.includes(y)) {
      return missing(`${dataset.title} has no rows for ${y}. Years: ${[...available].sort().join(", ")}.`);
    }
    const rows = await dataset.rows(y);
    const from = (offset as number | undefined) ?? 0;
    const count = (limit as number | undefined) ?? LIMIT_DEFAULT;
    return found({
      dataset: dataset.id,
      year: y,
      total_rows: rows.length,
      offset: from,
      limit: count,
      columns: dataset.columns,
      rows: rows.slice(from, from + count),
    });
  },
};

const SERIES_IDS = Object.keys(SERIES) as SeriesId[];

const indicators: Endpoint = {
  name: "get_indicators",
  path: "/api/v1/indicators",
  summary: "Malaysia's economy by year",
  description:
    "The yearly series /economy shows, from data.gov.my's open API: nominal GDP, real GDP growth, inflation, " +
    "unemployment, federal debt and the federal budget balance. Each value is exactly as data.gov.my publishes it, " +
    "with its unit, publisher and dataset. Published under CC BY 4.0: credit the publisher and data.gov.my.",
  params: {
    series: {
      type: "enum",
      description: "One series. All of them when left out.",
      values: SERIES_IDS,
    },
  },
  example: "/api/v1/indicators?series=gdpNominal",
  async run({ series }) {
    const ids = series ? [series as SeriesId] : SERIES_IDS;
    const [points, catalogue] = await Promise.all([getSeries(ids), getIndicatorDatasets()]);
    return found({
      licence: DATAGOVMY_LICENCE,
      series: ids.map((id) => {
        const key = SERIES[id];
        const d = catalogue.get(key.dataset);
        const field = d?.fields.find((f) => f.name === key.measure);
        return {
          id,
          title: field?.title ?? null,
          unit: fieldUnit(field),
          dataset: key.dataset,
          measure: key.measure,
          dims: key.dims,
          publisher: d?.publisher ?? [],
          dataset_title: d?.title ?? null,
          source_url: d?.pageUrl ?? null,
          retrieved_at: d?.retrievedAt ?? null,
          values: points[id],
        };
      }),
    });
  },
};

export const ENDPOINTS: readonly Endpoint[] = [
  years,
  spending,
  votes,
  vote,
  contracts,
  datasets,
  datasetRows,
  indicators,
];

/** The endpoint a path names, with the raw values of its path parameters; null when none does. */
export function matchPath(pathname: string): { endpoint: Endpoint; pathParams: Record<string, string> } | null {
  const parts = pathname.split("/").filter(Boolean);
  for (const endpoint of ENDPOINTS) {
    const pattern = endpoint.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const pathParams: Record<string, string> = {};
    const matches = pattern.every((segment, i) => {
      const param = /^\{(\w+)\}$/.exec(segment);
      if (!param) return segment === parts[i];
      try {
        pathParams[param[1]] = decodeURIComponent(parts[i]);
      } catch {
        return false;
      }
      return true;
    });
    if (matches) return { endpoint, pathParams };
  }
  return null;
}

export function byName(name: string): Endpoint | undefined {
  return ENDPOINTS.find((e) => e.name === name);
}
