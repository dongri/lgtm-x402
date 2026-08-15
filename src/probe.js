// Protocol-only test harness — no LLM, no ANTHROPIC_API_KEY.
//
//   node src/probe.js          # read the catalog and the challenge, sign nothing
//   node src/probe.js --sign   # also build the payment payload (still no spend)
//   node src/probe.js --pay    # actually settle on Base mainnet
//
// Use this to check the server side in isolation before involving the agent:
// if the challenge is wrong here, the agent can only ever fail.

import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

import { ACCEPT_NETWORK, ALLOW_PAYMENT, BASE_URL, PRIVATE_KEY } from "./config.js";
import { catalog, fetchPaid, readChallenge, rejectTerms } from "./x402.js";

const url = `${BASE_URL}/x402/random`;

async function main() {
  // The catalog is free, so a broken one shows up before anything is signed.
  const list = await catalog();
  console.log(`GET ${BASE_URL}/x402/items`);
  console.log(`for sale : ${list.total}`);
  console.log(`price    : ${list.amount} ${list.assetName} on ${list.network}`);
  if (list.total === 0) {
    console.log("\nNothing for sale — submit a premium image first.");
    return;
  }
  console.log(
    `payouts  : ${[...new Set(list.items.map((i) => i.payTo))].join(", ")}\n`,
  );

  console.log(`GET ${url}\n`);

  const challenge = await readChallenge(url);
  if (!challenge.paid) {
    console.log(`served without payment (HTTP ${challenge.status})`);
    console.log(challenge.body?.slice(0, 300));
    process.exitCode = 1;
    return;
  }
  if (challenge.error) {
    console.log(`bad challenge: ${challenge.error}`);
    process.exitCode = 1;
    return;
  }

  console.log(`402, x402Version ${challenge.x402Version}`);
  console.log(`resource : ${challenge.resource?.url}`);
  console.log(`terms    : ${JSON.stringify(challenge.terms)}`);
  console.log(`discovery: ${challenge.bazaar ? "bazaar extension present" : "none"}`);

  const refusal = rejectTerms(challenge.terms);
  console.log(`acceptable: ${refusal === null ? "yes" : `no — ${refusal}`}`);

  const wantsSignature = process.argv.includes("--sign") || ALLOW_PAYMENT;
  if (!wantsSignature || refusal) return;

  if (!PRIVATE_KEY) {
    console.log("\nAGENT_PRIVATE_KEY is not set — cannot sign.");
    return;
  }

  // Signing is free and touches no chain: it produces an EIP-3009
  // authorization that is only redeemed if we send it to the server.
  const account = privateKeyToAccount(PRIVATE_KEY);
  const client = x402Client.fromConfig({
    schemes: [{ network: ACCEPT_NETWORK, client: new ExactEvmScheme(account) }],
  });
  const payload = await client.createPaymentPayload(challenge.raw);

  console.log(`\nsigned by : ${payload.payload.authorization.from}`);
  console.log(`value     : ${payload.payload.authorization.value}`);
  console.log(`validBefore: ${payload.payload.authorization.validBefore}`);
  console.log(`extensions echoed: ${JSON.stringify(Object.keys(payload.extensions ?? {}))}`);

  if (!ALLOW_PAYMENT) {
    console.log("\nStopping before settlement. Re-run with --pay to spend.");
    return;
  }

  console.log("\nsettling…");
  const result = await fetchPaid(url);
  if (!result.ok) {
    console.log(`refused (HTTP ${result.status}): ${result.body?.slice(0, 300)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`item      : #${result.data.item?.id}`);
  console.log(`image     : ${result.data.image_url?.slice(0, 90)}…`);
  console.log(`expires in: ${result.data.expires_in}s`);
  console.log(`settlement: ${JSON.stringify(result.settlement)}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
