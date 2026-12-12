// /developers: the public API and its MCP server, printed from the endpoint declarations in src/lib/api, so the page
// can't describe a parameter the API doesn't take. Reads no database.
import { Band, H2, PageHeader } from "@/components/Boxed";
import { ENDPOINTS, SITE_URL } from "@/lib/api/endpoints";
import { describe, describeParam } from "@/lib/api/http";
import type { Page } from "@/lib/route";

const code = "font-mono text-xs";
const block = "mt-4 overflow-x-auto border-2 border-foreground bg-background p-4 font-mono text-xs leading-relaxed";

function rangeOf(p: ReturnType<typeof describeParam>): string | null {
  if ("values" in p && p.values) return p.values.join(", ");
  if ("minimum" in p && p.minimum !== undefined) return `${p.minimum} to ${p.maximum}`;
  if ("maxLength" in p && p.maxLength !== undefined) return `up to ${p.maxLength} characters`;
  return null;
}

export default function developersPage(): Page {
  return {
    head: {
      title: "API and MCP server",
      description:
        "Read Build Malaysia's figures as JSON, or from an AI assistant over MCP: federal spending by year, ministry and vote, every dataset, and government contracts, each figure with its source page.",
    },
    body: (
      <>
        <PageHeader
          eyebrow="For developers"
          title="The figures as an API"
          intro={
            <p>
              Everything on this site can be read as JSON, with no key and no sign-up. Each figure comes with the PDF
              and page it is printed on, so whatever you build on it can cite its source as this site does. The same
              endpoints are offered to AI assistants as an MCP server.
            </p>
          }
        />

        <Band>
          <H2>How it works</H2>
          <ul className="mt-4 max-w-2xl list-disc space-y-2 pl-5 text-charcoal-800">
            <li>
              Every endpoint is a <code className={code}>GET</code> under{" "}
              <code className={code}>{SITE_URL}/api/v1</code>, which lists them all as JSON.
            </li>
            <li>
              Amounts are exact ringgit as decimal strings, in fields ending <code className={code}>_rm</code>, e.g.{" "}
              <code className={code}>&quot;1234567.89&quot;</code>, so nothing is rounded on the way. A null amount is
              one the document doesn&rsquo;t print, not a zero.
            </li>
            <li>
              Each figure has a <code className={code}>source</code>: the document&rsquo;s URL, the page&rsquo;s
              position in the PDF (<code className={code}>pdf_page</code>), the number printed on the page (
              <code className={code}>book_page</code>), and a <code className={code}>url</code> that opens the PDF at
              that page.
            </li>
            <li>
              A parameter the endpoint doesn&rsquo;t take is refused with a 400 rather than ignored, and a year or vote
              that isn&rsquo;t loaded is a 404. Either way the body says why, as{" "}
              <code className={code}>{'{ "error": { "message": … } }'}</code>.
            </li>
            <li>
              Answers are cached for up to an hour, and the data changes only when a new document is loaded. Browsers
              may call the API from any site.
            </li>
          </ul>
          <pre className={block}>{`curl ${SITE_URL}/api/v1/spending/2024`}</pre>
        </Band>

        {ENDPOINTS.map((endpoint) => {
          const d = describe(endpoint);
          return (
            <Band key={d.name} id={d.name}>
              <p className="m-0 font-mono text-sm">
                <span className="font-semibold">GET</span> {d.path}
              </p>
              <H2 className="mt-2">{d.summary}</H2>
              <p className="mt-4 max-w-2xl text-charcoal-800">{d.description}</p>
              {d.parameters.length > 0 && (
                <div className="table-scroll mt-6">
                  <table>
                    <thead>
                      <tr>
                        <th>Parameter</th>
                        <th>In</th>
                        <th>Takes</th>
                        <th>What it is</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.parameters.map((p) => (
                        <tr key={p.name}>
                          <td className={code}>
                            {p.name}
                            {p.required && <span className="text-charcoal-600"> (required)</span>}
                          </td>
                          <td>{p.in}</td>
                          <td>{rangeOf(p) ?? p.type}</td>
                          <td>{p.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-4 text-sm text-charcoal-800">
                Example: <a href={d.example}>{d.example.replace(SITE_URL, "")}</a>. As an MCP tool:{" "}
                <code className={code}>{d.name}</code>.
              </p>
            </Band>
          );
        })}

        <Band id="mcp">
          <H2>Use it from an AI assistant</H2>
          <p className="mt-4 max-w-2xl text-charcoal-800">
            <code className={code}>{SITE_URL}/mcp</code> is a Model Context Protocol server over Streamable HTTP. It
            offers each endpoint above as a read-only tool, under the name shown with it, and asks for no sign-in. Add
            it to any assistant that takes a remote MCP server, for example Claude Code:
          </p>
          <pre className={block}>{`claude mcp add --transport http buildmalaysia ${SITE_URL}/mcp`}</pre>
          <p className="mt-4 max-w-2xl text-charcoal-800">
            Tools answer with the same JSON as the endpoints, so an assistant can quote each figure with its page.
          </p>
        </Band>

        <Band>
          <div className="max-w-lg space-y-3 text-sm text-charcoal-800">
            <p>
              Prefer files? <a href="/data">Download data</a> has every dataset as CSV. Every page is also served as
              Markdown: add <code className={code}>.md</code> to its address.
            </p>
            <p>
              The figures come from Malaysian government publications. The code is MIT-licensed at{" "}
              <a href="https://github.com/hazlijohar95/buildmalaysia">github.com/hazlijohar95/buildmalaysia</a>.
            </p>
          </div>
        </Band>
      </>
    ),
  };
}
