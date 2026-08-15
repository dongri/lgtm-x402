import "dotenv/config";
import { base, baseSepolia } from "viem/chains";

/**
 * What the agent is willing to be charged in — a limit, not a request.
 *
 * The server dictates the terms; it advertises the network, asset, price and
 * recipient in its 402. These two settings are the other side of that: what the
 * agent will accept before it signs anything. A challenge naming a different
 * chain or a different token is refused rather than paid.
 *
 * That is not paranoia about lgtm.lol. It is what makes MAX_AMOUNT_ATOMIC mean
 * something: a cap in atomic units is only a cap in money once the asset is
 * fixed. "10000 units" is one cent of USDC, and ten thousand tokens of anything
 * with no decimals.
 */
export const ACCEPT_NETWORK = process.env.ACCEPT_NETWORK ?? "eip155:8453";
export const ACCEPT_ASSET =
  process.env.ACCEPT_ASSET ?? "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** viem chain for ACCEPT_NETWORK, used for the pre-flight balance read. */
const CHAINS = {
  "eip155:8453": base,
  "eip155:84532": baseSepolia,
};

export function acceptedChain() {
  const chain = CHAINS[ACCEPT_NETWORK];
  if (!chain) {
    throw new Error(
      `No chain configured for ${ACCEPT_NETWORK}. Add it to CHAINS in config.js.`,
    );
  }
  return chain;
}

export const BASE_URL = process.env.LGTM_BASE_URL ?? "https://lgtm.lol";

/**
 * Hard ceiling per request, in atomic units of ACCEPT_ASSET. USDC has 6
 * decimals, so the default 10000 is $0.01 — the price lgtm.lol advertises today.
 *
 * The agent cannot spend above this even if the server asks for more: a
 * challenge over the cap is refused before any signature is produced. Leaving it
 * at exactly the current price is deliberate — a price rise should stop the
 * agent and ask, not go through unnoticed.
 */
export const MAX_AMOUNT_ATOMIC = BigInt(process.env.MAX_AMOUNT_ATOMIC ?? "10000");

/**
 * Payments are off unless `--pay` is passed. Everything else — reading the
 * paywall, decoding challenges, checking balances — works without it, so the
 * whole flow can be rehearsed for free before real USDC moves.
 */
export const ALLOW_PAYMENT = process.argv.includes("--pay");

export const PRIVATE_KEY = process.env.AGENT_PRIVATE_KEY;

/** Effort is tuned down: this agent dispatches tools, it doesn't reason hard. */
export const MODEL = "claude-opus-5";
export const EFFORT = "medium";

export function requireWallet() {
  if (!PRIVATE_KEY) {
    throw new Error("AGENT_PRIVATE_KEY is not set — see .env.example");
  }
  return PRIVATE_KEY;
}
