// Private audit page — the proof that turns "sure, send it" into a booked call.
// Server component: token stays off the client bundle, no analytics scripts,
// noindex. force-dynamic so the build never needs the API to be up.
import { api, arr, conf, label, readable, PublicHead } from "../../ui";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Store findings — MailNex Owner",
  robots: { index: false, follow: false },
};

const API_URL = process.env.API_URL ?? "http://127.0.0.1:54000";
// Only ever link where the API told us to, and only to a path or http(s) URL.
const safeHref = (u: any) =>
  typeof u === "string" && (/^\/(?!\/)/.test(u) || /^https?:\/\//i.test(u)) ? u : "/book";

export default async function AuditPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await api(`/api/public/audit/${encodeURIComponent(token)}`, {}, API_URL);

  if (!r.ok) {
    const gone = r.status === 404 || r.status === 410 || r.status === 401 || r.status === 403;
    return (
      <div className="public"><main className="center">
        <PublicHead />
        <h2>{gone ? "This link has expired" : "This page is not loading"}</h2>
        <p className="sub">
          {gone
            ? "This private link is old or wrong. Reply to my email and I will send a new one."
            : "Try again in a few minutes, or reply to my email."}
        </p>
        <div className="row" style={{ marginTop: 18 }}>
          <a className="btn primary" href="/book">Book a call</a>
          <a className="btn" href="https://example.com">example.com</a>
        </div>
      </main></div>
    );
  }

  const d = r.data ?? {};
  const audit = d.audit ?? {};
  const company = typeof d.company === "string" ? { name: d.company } : d.company ?? {};
  const name = company.name ?? company.domain ?? "your store";
  const observations = arr(audit.observations);
  const pains = arr(audit.painPoints ?? audit.pain_points);
  const seen = observations.filter((o: any) => o?.observed === true);
  const unseen = observations.filter((o: any) => o?.observed !== true);
  const book = safeHref(d.bookingUrl);

  const Row = ({ o }: { o: any }) => (
    <tr>
      <td>{o.label ?? label(o.id ?? "Check")}</td>
      <td>{o.observed === true
        ? <span className="pill ok">Observed</span>
        : <span className="pill warn">Not observed</span>}</td>
      <td><small className="sub">{o.evidence ? readable(o.evidence) : "No evidence recorded."}</small></td>
      <td>{conf(o.confidence)}</td>
    </tr>
  );

  return (
    <div className="public"><main className="wide">
      <PublicHead />
      {d.demo && <p style={{ marginBottom: 16 }}><span className="badge">Demo · sample findings</span></p>}
      <h2 style={{ maxWidth: 640 }}>
        {pains.length ? `${pains.length} thing${pains.length === 1 ? "" : "s"} I found on ${name}` : `What I checked on ${name}`}
      </h2>
      <p className="sub" style={{ marginTop: 12 }}>
        {company.domain ? `${company.domain} · ` : ""}
        {audit.platform ? `Platform: ${label(audit.platform)} · ` : ""}
        {audit.confidence !== undefined ? `Overall confidence ${conf(audit.confidence)} · ` : ""}
        Private page. Not indexed.
      </p>
      {d.demo && (
        <div className="card" style={{ borderColor: "var(--line2)" }}>
          <p style={{ margin: 0 }}><strong>Demo page.</strong> <span className="sub">
            Sample store and findings. A real audit shows evidence for each claim.</span></p>
        </div>
      )}

      {pains.length > 0 && (
        <div className="stack">
          {pains.map((p: any, i: number) => {
            const o = p && typeof p === "object" ? p : { title: String(p) };
            return (
              <section className="card" key={o.id ?? i}>
                <div className="row">
                  <span className="finding-n">Finding {i + 1}</span>
                  {o.confidence !== undefined && <span className="pill">{conf(o.confidence)} confident</span>}
                </div>
                <h3 style={{ margin: "12px 0 6px", fontSize: 19 }}>
                  {o.safePhrasing ?? o.safe_phrasing ?? o.title ?? o.headline ?? o.label ?? readable(o)}
                </h3>
                {(o.evidence || o.whatISaw) && <p><strong>What I saw:</strong> <span className="sub">{readable(o.evidence ?? o.whatISaw)}</span></p>}
                {(o.likelyCostLine ?? o.likely_cost_line ?? o.whyItMatters ?? o.impact) &&
                  <p><strong>Why it matters:</strong> <span className="sub">{readable(o.likelyCostLine ?? o.likely_cost_line ?? o.whyItMatters ?? o.impact)}</span></p>}
                {(o.fixLine ?? o.fix_line ?? o.fix ?? o.howIdFixIt) &&
                  <p style={{ marginBottom: 0 }}><strong>How I'd fix it:</strong> <span className="sub">{readable(o.fixLine ?? o.fix_line ?? o.fix ?? o.howIdFixIt)}</span></p>}
                {o.detail && <p className="sub" style={{ marginBottom: 0 }}>{readable(o.detail)}</p>}
              </section>
            );
          })}
        </div>
      )}
      {pains.length === 0 && observations.length > 0 && (
        <p className="sub">No main findings. Full checks are below.</p>
      )}
      {observations.length === 0 && pains.length === 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <b style={{ fontSize: 16 }}>No usable results</b>
          <p className="sub" style={{ marginBottom: 0 }}>Your store may block automated checks. Reply to my email and I will check by hand.</p>
        </div>
      )}

      {observations.length > 0 && (
        <>
          <h3>All checks</h3>
          <div className="tablewrap"><table>
            <thead><tr><th>Check</th><th>Result</th><th>Evidence</th><th>Confidence</th></tr></thead>
            <tbody>{[...seen, ...unseen].map((o: any, i: number) => <Row key={o.id ?? i} o={o} />)}</tbody>
          </table></div>
          <p className="sub small">
            “Not observed” means this check did not see it. It may still exist but be hidden.
            If a result looks wrong, tell me and I will recheck.
          </p>
        </>
      )}

      <div className="card" style={{ marginTop: 32 }}>
        <b style={{ fontSize: 19 }}>Want a walkthrough?</b>
        <p className="sub">
          A short call: findings, likely cost, and what to fix first. Times are in your timezone.
        </p>
        <div className="row">
          <a className="btn primary" href={book}>Book a call</a>
          <a className="btn" href="https://example.com">See my work</a>
        </div>
      </div>
      <p className="sub small" style={{ marginTop: 24 }}>
        MailNex Owner · example.com<br />
        Not interested? Reply “stop” or use the stop-emails link.
      </p>
    </main></div>
  );
}
