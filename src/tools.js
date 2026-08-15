// Tools the agent can call. Everything the agent knows about lgtm.lol it learns
// through these — there is no hidden state.

import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import {
  ACCEPT_NETWORK,
  ALLOW_PAYMENT,
  BASE_URL,
  MAX_AMOUNT_ATOMIC,
} from "./config.js";
import {
  catalog,
  fetchPaid,
  readChallenge,
  rejectTerms,
  usdcBalance,
  wallet,
} from "./x402.js";

const json = (value) => JSON.stringify(value, null, 2);

/** Where a premium image is bought: a specific one, or whatever is on offer. */
const paidUrl = (itemId) =>
  itemId === undefined
    ? `${BASE_URL}/x402/random`
    : `${BASE_URL}/x402/item/${itemId}`;

export const checkWallet = betaZodTool({
  name: "check_wallet",
  description:
    "Report the agent's wallet address and its USDC balance on Base mainnet. " +
    "Call this before paying so you can tell whether a failure is about funds.",
  inputSchema: z.object({}),
  run: async () => {
    const { account } = wallet();
    const balance = await usdcBalance(account.address);
    return json({
      address: account.address,
      usdc: balance.formatted,
      usdcAtomic: balance.atomic,
      network: ACCEPT_NETWORK,
      paymentsEnabled: ALLOW_PAYMENT,
    });
  },
});

export const getFreeImage = betaZodTool({
  name: "get_free_lgtm_image",
  description:
    "Get a random LGTM image from the free endpoint. Costs nothing. " +
    "The free collection and the premium one are entirely separate sets of images.",
  inputSchema: z.object({}),
  run: async () => {
    const res = await fetch(`${BASE_URL}/api/bot`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return json({ error: `HTTP ${res.status}` });
    const { item } = await res.json();
    return json({ id: item.id, url: item.url, price: "free" });
  },
});

export const listPremiumImages = betaZodTool({
  name: "list_premium_images",
  description:
    "List the premium images that are for sale, with the price and the wallet " +
    "each one pays out to. Free and safe — the catalog carries no images, only " +
    "terms. Use it to pick something worth buying before calling the paid tool.",
  inputSchema: z.object({
    page: z.number().int().min(1).optional().describe("1-based page of the catalog."),
  }),
  run: async ({ page }) => {
    const data = await catalog(page);
    return json({
      price: data.amount,
      asset: data.assetName,
      network: data.network,
      total: data.total,
      priceCapAtomic: MAX_AMOUNT_ATOMIC.toString(),
      items: data.items,
    });
  },
});

export const inspectPaywall = betaZodTool({
  name: "inspect_paywall",
  description:
    "Ask a paid endpoint what it charges, without paying. Returns the decoded " +
    "x402 payment terms (price, token, chain, recipient) and whether they are " +
    "within the spend cap. Always safe — no signature, no spend. " +
    "Use this before deciding to pay.",
  inputSchema: z.object({
    itemId: z
      .number()
      .int()
      .optional()
      .describe("Inspect a specific image instead of the random endpoint."),
  }),
  run: async ({ itemId }) => {
    const url = paidUrl(itemId);

    const challenge = await readChallenge(url);
    if (!challenge.paid) {
      return json({
        url,
        servedWithoutPayment: true,
        status: challenge.status,
        note: "No payment was demanded. The paywall is not behaving as documented — report this rather than working around it.",
      });
    }
    if (challenge.error) return json({ url, error: challenge.error });

    const refusal = rejectTerms(challenge.terms);
    return json({
      url,
      resource: challenge.resource,
      terms: challenge.terms,
      discovery: challenge.bazaar,
      acceptable: refusal === null,
      refusalReason: refusal,
      priceCapAtomic: MAX_AMOUNT_ATOMIC.toString(),
    });
  },
});

export const getPaidImage = betaZodTool({
  name: "get_premium_lgtm_image",
  description:
    "Buy a premium LGTM image, paying with x402. Real USDC moves on Base mainnet. " +
    "The price is checked against a hard cap first, and the tool refuses if payments " +
    "are disabled — in which case report the terms to the user instead of retrying. " +
    "The image URL that comes back expires within minutes, so use it promptly.",
  inputSchema: z.object({
    itemId: z
      .number()
      .int()
      .optional()
      .describe("Buy a specific image instead of a random one."),
  }),
  run: async ({ itemId }) => {
    const url = paidUrl(itemId);

    // Read the terms before signing anything, so the cap is enforced locally.
    const challenge = await readChallenge(url);
    if (!challenge.paid) {
      return json({
        url,
        paid: false,
        status: challenge.status,
        note: "Served without payment — no charge was incurred.",
        body: challenge.body?.slice(0, 500),
      });
    }
    if (challenge.error) return json({ url, error: challenge.error });

    const refusal = rejectTerms(challenge.terms);
    if (refusal) {
      return json({ url, refused: true, reason: refusal, terms: challenge.terms });
    }

    if (!ALLOW_PAYMENT) {
      return json({
        url,
        refused: true,
        reason:
          "Payments are disabled. The run was started without --pay, so no signature was produced.",
        termsThatWouldHaveBeenAccepted: challenge.terms,
      });
    }

    const result = await fetchPaid(url);
    if (!result.ok) {
      return json({
        url,
        paid: false,
        status: result.status,
        error: "The server refused the payment.",
        body: result.body?.slice(0, 500),
      });
    }

    return json({
      url,
      paid: true,
      item: result.data.item,
      imageUrl: result.data.image_url,
      expiresIn: result.data.expires_in,
      paidTo: challenge.terms?.payTo,
      settlement: result.settlement,
    });
  },
});

export const tools = [
  checkWallet,
  getFreeImage,
  listPremiumImages,
  inspectPaywall,
  getPaidImage,
];
