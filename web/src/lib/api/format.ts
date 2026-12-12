// How the API writes money and sources. Pure: no database, so the tests can import it.
import type { Sen } from "@/lib/money";

/** Exact ringgit as a decimal string, e.g. "1234.50": the same form as the CSV downloads, so no float rounds it. */
export function ringgit(sen: Sen | null): string | null {
  if (sen === null) return null;
  const n = BigInt(sen);
  const abs = n < 0n ? -n : n;
  return `${n < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

/** Where a figure is printed: the source PDF, the page's position in the file, and the number printed on the page. */
export interface Citation {
  document_url: string;
  pdf_page: number;
  book_page: number;
  /** The PDF opened at that page. */
  url: string;
}

export function cite(documentUrl: string, pdfPage: number, bookPage: number): Citation {
  return { document_url: documentUrl, pdf_page: pdfPage, book_page: bookPage, url: `${documentUrl}#page=${pdfPage}` };
}

/**
 * A Lampiran 2 row is printed across a spread: its name and total cost on the left page, the year's estimate and
 * actual on the right. The schema holds the right page to be the next one in both numberings, so this cites it.
 */
export function citeSpread(documentUrl: string, leftPdfPage: number, leftBookPage: number): Citation {
  return cite(documentUrl, leftPdfPage + 1, leftBookPage + 1);
}
