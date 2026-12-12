// Adapted from CanadaSpends' Footer (MIT, Build Canada).
import { Logo } from "@/components/brand/Logo";
import { SubscribeForm } from "@/components/SubscribeForm";
import { CONTACT_EMAIL } from "@/lib/contact";

const FooterLink = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} className="text-sm/6 hover:text-kuning no-underline">
    {children}
  </a>
);

export default function Footer({ spendingYear, budgetYear }: { spendingYear?: number; budgetYear?: number }) {
  return (
    <footer className="border-t-2 border-solid border-t-foreground bg-foreground px-5 text-background [--focus-ring:var(--color-kuning)] sm:px-8 md:px-16">
      <div className="mx-auto max-w-6xl pb-8 pt-20 max-lg:pt-10">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
          <div>
            <a href="/" className="inline-block bg-white p-4" aria-label="Build Malaysia home">
              <Logo unit={2} interactive decorative />
            </a>
            <p className="mt-4 text-sm/6 text-linen-200 max-w-xs">
              How the Malaysian federal government budgets and spends, from the official documents, with every figure
              linked to its page.
            </p>
            <div className="mt-8">
              <SubscribeForm tone="dark" />
            </div>
          </div>
          <ul role="list" className="footer-links space-y-3">
            {[
              { href: "/spending", label: "Spending" },
              { href: "/revenue", label: "Revenue" },
              { href: "/ministries", label: "Ministries" },
              { href: "/contracts", label: "Contracts" },
              { href: "/bills", label: "Bills" },
              { href: "/states", label: "States" },
              { href: "/economy", label: "Economy" },
              { href: "/tax", label: "Your taxes" },
              ...(budgetYear ? [{ href: `/budget/${budgetYear}`, label: `Budget ${budgetYear}` }] : []),
              ...(spendingYear ? [{ href: `/${spendingYear}`, label: "By year" }] : []),
              { href: "/data", label: "Download data" },
              { href: "/developers", label: "API" },
              { href: "/methodology", label: "Methodology" },
              { href: "/blog", label: "Blog" },
              { href: "/about", label: "About" },
              { href: "/brand", label: "Brand" },
            ].map((l) => (
              <li key={l.href}>
                <FooterLink href={l.href}>{l.label}</FooterLink>
              </li>
            ))}
            <li>
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-sm/6 hover:text-kuning no-underline">
                Contact
              </a>
            </li>
          </ul>
          <div className="text-sm/6 text-linen-200 space-y-2">
            <p>
              Data: Jabatan Akauntan Negara Malaysia, <em>Penyata Kewangan Kerajaan Persekutuan</em>; Kementerian
              Kewangan, <em>Anggaran Perbelanjaan Persekutuan</em>; economic indicators from{" "}
              <a href="https://data.gov.my" className="underline hover:text-kuning">
                data.gov.my
              </a>{" "}
              (CC BY 4.0).
            </p>
            <p>
              Design adapted from Build Canada&apos;s{" "}
              <a href="https://github.com/BuildCanada/CanadaSpends" className="underline hover:text-kuning">
                CanadaSpends
              </a>{" "}
              (MIT). Not affiliated with Build Canada.
            </p>
          </div>
        </div>
        <div className="mt-16 border-t border-background/20 pt-8 text-sm/6 text-linen-300 max-lg:mt-10">
          Non-partisan. Every number comes from a public government document and links to the page it was read from.
        </div>
      </div>
    </footer>
  );
}
