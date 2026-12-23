import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DocumentVerifier from "@/components/escrow/DocumentVerifier";

const PDF = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
const HASH = "07".repeat(32);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DocumentVerifier", () => {
  it("hashes a valid PDF locally and announces a primary digest match", async () => {
    const digest = vi.fn(async () => new Uint8Array(32).fill(7).buffer);
    vi.stubGlobal("crypto", { subtle: { digest } });
    const loadAttestationsFn = vi.fn(async () => [
      { index: 0, digest: HASH, revoked: false, kind: "primary" },
    ]);
    render(<DocumentVerifier contractId="Ctest" loadAttestationsFn={loadAttestationsFn} />);

    const input = screen.getByLabelText(/choose an invoice pdf/i);
    fireEvent.change(input, { target: { files: [new File([PDF], "invoice.pdf", { type: "application/pdf" })] } });

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/primary attestation/i));
    expect(digest).toHaveBeenCalledWith("SHA-256", expect.anything());
    expect(loadAttestationsFn).toHaveBeenCalledWith({ contractId: "Ctest", pageSize: undefined });
    expect(screen.getByRole("table").querySelector("tbody")).toHaveTextContent(HASH);
  });

  it("does not hash invalid PDFs and reports the validation error", async () => {
    const digest = vi.fn();
    vi.stubGlobal("crypto", { subtle: { digest } });
    render(<DocumentVerifier contractId="Ctest" loadAttestationsFn={async () => []} />);
    fireEvent.change(screen.getByLabelText(/choose an invoice pdf/i), {
      target: { files: [new File(["not pdf"], "invoice.txt", { type: "text/plain" })] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid file type/i);
    expect(digest).not.toHaveBeenCalled();
  });
});
