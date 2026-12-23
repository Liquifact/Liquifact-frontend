// Build and submit a single-op changeTrust transaction for one asset.
import { Account, Asset, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { HORIZON_URLS } from "./horizon.js";
import { NETWORK_PASSPHRASES } from "./networks.js";
import { NETWORK } from "../config.js";
import { freighterAdapter } from "./wallet/freighter-adapter.js";
import { createAdapterSigner } from "./wallet/signer.js";
import { assertWalletNetwork } from "./networkGuard.js";

/**
 * Add a trustline for `asset` from `address`, signed with the active wallet
 * adapter signer (or the default Freighter adapter when none is injected).
 * The transaction contains exactly one changeTrust operation for the asset
 * resolved from the static registry (never user-supplied issuers).
 */
export async function addTrustline({ address, asset, network = NETWORK, horizonUrl, signFn, getNetwork, server }) {
  if (!asset || asset.type === "native" || !asset.issuer) {
    throw new Error("Trustlines only apply to issued assets");
  }
  const signer = signFn || createAdapterSigner(freighterAdapter, { address });
  const networkProbe = getNetwork || (() => freighterAdapter.getNetwork());
  await assertWalletNetwork({ getNetwork: networkProbe, expected: network });
  const base = (horizonUrl || HORIZON_URLS[network] || HORIZON_URLS.testnet).replace(/\/$/, "");
  const horizonServer = server || new Horizon.Server(base);
  const source = await horizonServer.loadAccount(address);
  const stellarAsset = new Asset(asset.code, asset.issuer);
  // @ts-expect-error pre-existing lib type error (out of scope)
  const passphrase = NETWORK_PASSPHRASES[network] || NETWORK_PASSPHRASES.testnet;
  const tx = new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: passphrase,
  })
    .addOperation(Operation.changeTrust({ asset: stellarAsset }))
    .setTimeout(60)
    .build();
  const signedXdr = await signer(tx.toXDR(), passphrase);
  const signedTx = TransactionBuilder.fromXDR(signedXdr, passphrase);
  return horizonServer.submitTransaction(signedTx);
}
