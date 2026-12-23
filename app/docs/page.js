import { Fragment } from "react";
import Link from "next/link";
import ContractCard, { getContractCardLabels } from "@/components/ContractCard";
import { API_DOCS_URL, API_URL, CONTRACT_ID, EXPLORER_URL, NETWORK, REPOS } from "@/lib/config";
import { getDictionary, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { getDictionary, t } from "@/lib/i18n";
import { rich } from "@/lib/i18n/rich";
import { getLocale } from "@/lib/i18n/server";
import { pageMeta } from "@/lib/seo";

export async function generateMetadata() {
  const dict = getDictionary(await getLocale());
  return pageMeta({
    path: "/docs",
    title: t(dict, "docs.meta.title"),
    description: t(dict, "docs.meta.description"),
  });
}

const TOC = [
  ["overview", "docs.toc.overview"],
  ["architecture", "docs.toc.architecture"],
  ["how-to-use", "docs.toc.howToUse"],
  ["lifecycle", "docs.toc.lifecycle"],
  ["api", "docs.toc.api"],
  ["contract", "docs.toc.contract"],
  ["develop", "docs.toc.develop"],
];

const ENDPOINTS = [
  ["GET", "/health", "docs.api.endpoint.health"],
  ["GET", "/api/stats", "docs.api.endpoint.stats"],
  ["GET", "/api/invoices", "docs.api.endpoint.listInvoices"],
  ["GET", "/api/invoices/:id", "docs.api.endpoint.getInvoice"],
  ["POST", "/api/invoices", "docs.api.endpoint.createInvoice"],
  ["POST", "/api/invoices/:id/fund", "docs.api.endpoint.fundInvoice"],
  ["GET", "/api/escrow", "docs.api.endpoint.escrow"],
  ["GET", "/api/escrow/live", "docs.api.endpoint.escrowLive"],
];

const ENTRYPOINTS = [
  ["init", "docs.contract.entrypoint.init"],
  ["fund", "docs.contract.entrypoint.fund"],
  ["withdraw", "docs.contract.entrypoint.withdraw"],
  ["settle", "docs.contract.entrypoint.settle"],
  ["claim_investor_payout", "docs.contract.entrypoint.claimInvestorPayout"],
  ["set_legal_hold / clear_legal_hold", "docs.contract.entrypoint.legalHold"],
  ["get_escrow", "docs.contract.entrypoint.getEscrow"],
  ["get_settlement_readiness", "docs.contract.entrypoint.getSettlementReadiness"],
  ["get_protocol_fee_bps", "docs.contract.entrypoint.getProtocolFeeBps"],
];

const ENV_VARS = [
  "NEXT_PUBLIC_API_URL",
  "NEXT_PUBLIC_CONTRACT_ID",
  "NEXT_PUBLIC_CONTRACT_INVOICE_ID",
  "NEXT_PUBLIC_ESCROW_REGISTRY",
  "NEXT_PUBLIC_STELLAR_NETWORK",
];

export default async function DocsPage() {
  const dict = getDictionary(await getLocale());
  const tr = (key, vars) => t(dict, key, vars);

export default async function DocsPage() {
  const locale = await getLocale();
  const dict = getDictionary(locale);
  const contractLabels = getContractCardLabels(
    (key, vars) => t(dict, key, { locale, ...vars }),
    NETWORK,
  );
  return (
    <section className="section">
      <div className="container docs-layout">
        <nav className="docs-nav" aria-label={tr("docs.nav.label")}>
          {TOC.map(([id, key]) => (
            <a key={id} href={`#${id}`}>{tr(key)}</a>
          ))}
          <a href={API_DOCS_URL}>{tr("docs.nav.apiReference")}</a>
        </nav>
        <div className="docs-body">
          <section id="overview">
            <div className="eyebrow">{tr("docs.overview.eyebrow")}</div>
            <h1 style={{ fontSize: "clamp(2rem,4vw,2.8rem)" }}>{tr("docs.overview.title")}</h1>
            <p className="lead">{tr("docs.overview.lead")}</p>
            <div className="grid grid-3" style={{ marginTop: 20 }}>
              <div className="card">
                <h3>{tr("docs.overview.card.smes.title")}</h3>
                <p className="muted" style={{ margin: 0 }}>{tr("docs.overview.card.smes.body")}</p>
              </div>
              <div className="card">
                <h3>{tr("docs.overview.card.investors.title")}</h3>
                <p className="muted" style={{ margin: 0 }}>{tr("docs.overview.card.investors.body")}</p>
              </div>
              <div className="card">
                <h3>{tr("docs.overview.card.partners.title")}</h3>
                <p className="muted" style={{ margin: 0 }}>{tr("docs.overview.card.partners.body")}</p>
              </div>
            </div>
          </section>

          <section id="architecture">
            <h2>{tr("docs.architecture.title")}</h2>
            <p>{tr("docs.architecture.intro")}</p>
            <div className="diagram" role="img" aria-label={tr("docs.architecture.diagramAria")}>
              <div className="node">
                <b>{tr("docs.architecture.node.frontend.title")}</b>
                <small>{tr("docs.architecture.node.frontend.sub")}</small>
              </div>
              <div className="node">
                <b>{tr("docs.architecture.node.backend.title")}</b>
                <small>{tr("docs.architecture.node.backend.sub")}</small>
              </div>
              <div className="node">
                <b>{tr("docs.architecture.node.contract.title")}</b>
                <small>{tr("docs.architecture.node.contract.sub", { network: NETWORK })}</small>
              </div>
            </div>
            <ul>
              <li>
                {rich(tr("docs.architecture.item.frontend"), {
                  name: <strong>{tr("docs.architecture.node.frontend.title")}</strong>,
                  repo: <a href={REPOS.frontend}>{tr("docs.architecture.repoLink")}</a>,
                })}
              </li>
              <li>
                {rich(tr("docs.architecture.item.backend"), {
                  name: <strong>{tr("docs.architecture.node.backend.title")}</strong>,
                  repo: <a href={REPOS.backend}>{tr("docs.architecture.repoLink")}</a>,
                  url: <a href={API_URL}>{API_URL}</a>,
                })}
              </li>
              <li>
                {rich(tr("docs.architecture.item.contract"), {
                  name: <strong>{tr("docs.architecture.node.contract.title")}</strong>,
                  repo: <a href={REPOS.contracts}>{tr("docs.architecture.repoLink")}</a>,
                })}
              </li>
            </ul>
          </section>

          <section id="how-to-use">
            <h2>{tr("docs.howToUse.title")}</h2>
            <h3>{tr("docs.howToUse.sme.title")}</h3>
            <ol>
              <li>
                {rich(tr("docs.howToUse.sme.step1"), {
                  submitLink: <Link href="/submit">{tr("docs.howToUse.sme.submitLink")}</Link>,
                })}
              </li>
              <li>
                {rich(tr("docs.howToUse.sme.step2"), {
                  marketplaceLink: <Link href="/marketplace">{tr("docs.howToUse.sme.marketplaceLink")}</Link>,
                  status: <em>open</em>,
                })}
              </li>
              <li>
                {rich(tr("docs.howToUse.sme.step3"), {
                  status: <em>funded</em>,
                })}
              </li>
              <li>{tr("docs.howToUse.sme.step4")}</li>
              <li>{tr("docs.howToUse.sme.step5")}</li>
            </ol>
            <h3>{tr("docs.howToUse.investor.title")}</h3>
            <ol>
              <li>
                {rich(tr("docs.howToUse.investor.step1"), {
                  marketplaceLink: <Link href="/marketplace">{tr("docs.howToUse.sme.marketplaceLink")}</Link>,
                })}
              </li>
              <li>{tr("docs.howToUse.investor.step2")}</li>
              <li>
                {rich(tr("docs.howToUse.investor.step3"), {
                  fundAction: <em>{tr("docs.howToUse.investor.fundAction")}</em>,
                  entrypoint: <code>fund</code>,
                })}
              </li>
              <li>
                {rich(tr("docs.howToUse.investor.step4"), {
                  entrypoint: <code>claim_investor_payout</code>,
                })}
              </li>
            </ol>
            <div className="notice">
              {rich(tr("docs.howToUse.demoNotice"), {
                invoiceId: <code>INV_0001</code>,
              })}
            </div>
          </section>

          <section id="lifecycle">
            <h2>{tr("docs.lifecycle.title")}</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{tr("docs.lifecycle.col.status")}</th>
                    <th>{tr("docs.lifecycle.col.code")}</th>
                    <th>{tr("docs.lifecycle.col.meaning")}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td>open</td><td>0</td><td>{tr("docs.lifecycle.status.open")}</td></tr>
                  <tr><td>funded</td><td>1</td><td>{tr("docs.lifecycle.status.funded")}</td></tr>
                  <tr><td>settled</td><td>2</td><td>{tr("docs.lifecycle.status.settled")}</td></tr>
                  <tr><td>withdrawn / cancelled</td><td>3 / 4</td><td>{tr("docs.lifecycle.status.terminal")}</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section id="api">
            <h2>{tr("docs.api.title")}</h2>
            <p>
              {rich(tr("docs.api.intro"), {
                swaggerLink: <a href={API_DOCS_URL}>{API_DOCS_URL}</a>,
                openapiLink: <a href={`${API_URL}/openapi.json`}>/openapi.json</a>,
              })}
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{tr("docs.api.col.method")}</th>
                    <th>{tr("docs.api.col.path")}</th>
                    <th>{tr("docs.api.col.description")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ENDPOINTS.map(([m, p, key]) => (
                    <tr key={m + p}><td><code>{m}</code></td><td><code>{p}</code></td><td>{tr(key)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <pre>{`curl ${API_URL}/api/invoices?status=open

curl -X POST ${API_URL}/api/invoices \\
  -H 'Content-Type: application/json' \\
  -d '{"sme":"Acme","debtor":"Globex","amount":5000,"dueDate":"2027-01-31","yieldBps":750}'`}</pre>
          </section>

          <section id="contract">
            <h2>{tr("docs.contract.title")}</h2>
            <p>
              {rich(tr("docs.contract.deployed"), {
                network: <strong>{NETWORK}</strong>,
                contractLink: <a href={EXPLORER_URL}><code>{CONTRACT_ID}</code></a>,
              })}
            </p>
            <ContractCard contractId={CONTRACT_ID} network={NETWORK} labels={contractLabels} />
            <div className="table-wrap" style={{ marginTop: 20 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{tr("docs.contract.col.entrypoint")}</th>
                    <th>{tr("docs.contract.col.purpose")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ENTRYPOINTS.map(([n, key]) => (
                    <tr key={n}><td><code>{n}</code></td><td>{tr(key)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <pre>{`stellar contract invoke --id ${CONTRACT_ID} \\
  --network ${NETWORK} --source <your-key> --send=no -- get_escrow`}</pre>
          </section>

          <section id="develop">
            <h2>{tr("docs.develop.title")}</h2>
            <pre>{`git clone ${REPOS.frontend}
cd Liquifact-frontend
npm ci
NEXT_PUBLIC_API_URL=http://localhost:3001 npm run dev`}</pre>
            <p>
              {rich(tr("docs.develop.envVars"), {
                vars: ENV_VARS.map((v, i) => (
                  <Fragment key={v}>
                    {i > 0 ? ", " : null}
                    <code>{v}</code>
                  </Fragment>
                )),
              })}
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}
