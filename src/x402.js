// x402 v2 plumbing: wallet, payment-capable fetch, and challenge inspection.
//
// The paid flow is deliberately split in two so the price can be checked before
// anything is signed: read the challenge first (free), then pay only if it
// matches what we expect.

import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { createPublicClient, erc20Abi, formatUnits, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  ACCEPT_ASSET,
  ACCEPT_NETWORK,
  acceptedChain,
  BASE_URL,
  MAX_AMOUNT_ATOMIC,
  requireWallet,
} from "./config.js";

let cached;

/** Wallet + payment-capable fetch, built once on first use. */
export function wallet() {
  if (!cached) {
    const account = privateKeyToAccount(requireWallet());
    cached = {
      account,
      fetchWithPayment: wrapFetchWithPaymentFromConfig(fetch, {
        schemes: [{ network: ACCEPT_NETWORK, client: new ExactEvmScheme(account) }],
      }),
    };
  }
  return cached;
}

/**
 * On-chain balance of ACCEPT_ASSET, for pre-flight checks.
 *
 * Read on the chain the agent is configured to accept, not a hardcoded one — a
 * balance from the wrong network would make a rehearsal on a testnet look
 * funded when it is not.
 */
export async function usdcBalance(address) {
  const client = createPublicClient({ chain: acceptedChain(), transport: http() });
  const [raw, decimals] = await Promise.all([
    client.readContract({
      address: ACCEPT_ASSET,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [address],
    }),
    client.readContract({
      address: ACCEPT_ASSET,
      abi: erc20Abi,
      functionName: "decimals",
    }),
  ]);
  return { atomic: raw.toString(), formatted: formatUnits(raw, decimals) };
}

/**
 * The free catalog: which images are for sale, at what price, paid to whom.
 *
 * Costs nothing and returns no image — it is how an agent finds an endpoint
 * worth paying for before it signs anything.
 */
export async function catalog(page) {
  const url = new URL(`${BASE_URL}/x402/items`);
  if (page !== undefined) url.searchParams.set("page", String(page));
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`);
  return res.json();
}

/**
 * Ask a paid endpoint what it wants, without paying.
 *
 * A 402 carries the terms in a base64 `PAYMENT-REQUIRED` header (x402 v2 moved
 * them out of the body). Anything else means the endpoint is not charging —
 * worth reporting rather than assuming.
 */
export async function readChallenge(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });

  if (res.status !== 402) {
    return { paid: false, status: res.status, body: await res.text() };
  }

  const header = res.headers.get("payment-required");
  if (!header) {
    return { paid: true, status: 402, error: "402 without a PAYMENT-REQUIRED header" };
  }

  const challenge = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  const [terms] = challenge.accepts ?? [];

  return {
    paid: true,
    status: 402,
    x402Version: challenge.x402Version,
    resource: challenge.resource,
    terms,
    // Present only if the server advertises itself to the discovery catalog.
    bazaar: challenge.extensions?.bazaar?.info ?? null,
    // The whole challenge, for signing. Pass this to the client verbatim rather
    // than rebuilding it: extensions must be echoed back for the facilitator to
    // catalog the endpoint, and a hand-assembled object drops them.
    raw: challenge,
  };
}

/**
 * Reject terms we don't want to pay: wrong price, wrong chain, wrong token.
 * Returns null when the terms are acceptable.
 */
export function rejectTerms(terms) {
  if (!terms) return "challenge carried no payment terms";
  if (terms.scheme !== "exact") return `unsupported scheme: ${terms.scheme}`;
  if (terms.network !== ACCEPT_NETWORK) {
    return `wrong network: ${terms.network} (expected ${ACCEPT_NETWORK})`;
  }
  if (terms.asset?.toLowerCase() !== ACCEPT_ASSET.toLowerCase()) {
    return `wrong asset: ${terms.asset} (expected ${ACCEPT_ASSET})`;
  }
  if (BigInt(terms.amount) > MAX_AMOUNT_ATOMIC) {
    return `price ${terms.amount} exceeds the cap of ${MAX_AMOUNT_ATOMIC}`;
  }
  return null;
}

/**
 * Fetch a paid resource, letting the x402 client handle 402 → sign → retry.
 * Also decodes the settlement so the caller can report the transaction.
 */
export async function fetchPaid(url) {
  const res = await wallet().fetchWithPayment(url, {
    headers: { Accept: "application/json" },
  });

  const body = await res.text();
  if (!res.ok) {
    return { ok: false, status: res.status, body };
  }

  let settlement = null;
  const header = res.headers.get("payment-response");
  if (header) {
    try {
      settlement = decodePaymentResponseHeader(header);
    } catch {
      settlement = { error: "could not decode PAYMENT-RESPONSE", raw: header };
    }
  }

  return { ok: true, status: res.status, data: JSON.parse(body), settlement };
}
