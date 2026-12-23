import { describe, it, expect, beforeEach, vi } from "vitest";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import TokenCheck, { useFundingTokenCheck } from "@/components/escrow/TokenCheck";

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const okResolve = async () => XLM_SAC;
const failResolve = async () => {
  throw new Error("rpc down");
};

describe("TokenCheck", () => {
  beforeEach(() => cleanup());

  it("shows the verified line when the token matches", () => {
    render(<TokenCheck invoice={{ currency: "XLM" }} check={{ loading: false, ok: true, reason: "match", identified: { code: "XLM", issuer: "native" } }} />);
    expect(screen.getByText(/Pays in XLM \(native\) · verified on-chain/)).toBeInTheDocument();
  });

  it("blocks with a mismatch notice", () => {
    render(<TokenCheck invoice={{ currency: "USDC" }} check={{ loading: false, ok: false, reason: "mismatch", identified: { code: "XLM", issuer: "native" }, tokenId: XLM_SAC }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/accepts XLM, but the listing says USDC — funding disabled/);
  });

  it("fails closed when the token cannot be read", () => {
    render(<TokenCheck invoice={{ currency: "XLM" }} check={{ loading: false, ok: false, error: true }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't verify token — funding disabled");
  });
});

describe("useFundingTokenCheck", () => {
  it("is ok when the escrow token matches the invoice currency", async () => {
    const { result } = renderHook(() => useFundingTokenCheck({ currency: "XLM", onChain: true }, { resolve: okResolve }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.ok).toBe(true);
  });

  it("is not ok on mismatch", async () => {
    const { result } = renderHook(() => useFundingTokenCheck({ currency: "USDC", onChain: true }, { resolve: okResolve }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.ok).toBe(false);
    expect(result.current.reason).toBe("mismatch");
  });

  it("uses the explicit contractId option for the escrow read", async () => {
    const ALT_CONTRACT = "CA3D5KRYMCMUZKMAQTCZZRM5RUMSSS6RIYRHQD2ELHSH4ENCQA6KZ7PW";
    const resolve = vi.fn(okResolve);
    const { result } = renderHook(
      () => useFundingTokenCheck(
        { currency: "XLM", onChain: true, contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P" },
        { resolve, contractId: ALT_CONTRACT }
      )
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(resolve).toHaveBeenCalledWith(ALT_CONTRACT);
    expect(result.current.ok).toBe(true);
  });

  it("fails closed without calling the resolver when the explicit contractId is null", async () => {
    const resolve = vi.fn(okResolve);
    const { result } = renderHook(
      () => useFundingTokenCheck({ currency: "XLM", onChain: true }, { resolve, contractId: null })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(resolve).not.toHaveBeenCalled();
    expect(result.current.ok).toBe(false);
    expect(result.current.error).toBe(true);
  });

  it("fails closed on RPC errors", async () => {
    const { result } = renderHook(() => useFundingTokenCheck({ currency: "XLM", onChain: true }, { resolve: failResolve }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.ok).toBe(false);
    expect(result.current.error).toBe(true);
  });
});
