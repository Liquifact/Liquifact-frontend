import { notFound } from "next/navigation";
import EscrowGovernance from "./EscrowGovernance";

export default function InvoiceEscrowPage({ params }) {
  const { id } = params;
  const invoice = await fetch(`/api/invoice/${id}`).then((r) => r.json()).catch(() => null);
  if (!invoice) notFound();

  return <EscrowGovernance id={id} />;
}