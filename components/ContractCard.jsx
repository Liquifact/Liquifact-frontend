import CopyButton from "./CopyButton";
import { explorerContractUrl, NETWORK } from "@/lib/config";

export { explorerContractUrl };

export function getContractCardLabels(translate, network) {
  return {
    eyebrow: translate("contractCard.eyebrow", { network }),
    title: translate("contractCard.title"),
    description: translate("contractCard.description"),
    copyId: translate("contractCard.copyId"),
    viewExplorer: translate("contractCard.viewExplorer"),
  };
}

export default function ContractCard({ contractId, network = NETWORK, labels }) {
  if (!contractId) return null;
  if (!labels) throw new TypeError("ContractCard requires localized labels");
  const explorerUrl = explorerContractUrl(contractId, network);

  return (
    <div className="card">
      <div className="eyebrow">{labels.eyebrow}</div>
      <h3 style={{ marginTop: 6 }}>{labels.title}</h3>
      <p className="muted">{labels.description}</p>
      <div className="contract">
        <span className="addr">{contractId}</span>
        <div className="btn-row">
          <CopyButton value={contractId} ariaLabel={labels.copyId} />
          <a className="btn btn-ghost" href={explorerUrl} target="_blank" rel="noopener noreferrer">
            {labels.viewExplorer}
          </a>
          {/* Link to governance page for this contract */}
          <Link
            className="btn btn-ghost"
            href={`/marketplace/${contractId}/escrow/governance`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Governance
          </Link>
        </div>
      </div>
    </div>
  );
}