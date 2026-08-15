# lgtm-x402

An AI agent that buys premium LGTM images from [lgtm.lol](https://lgtm.lol),
paying per request with [x402](https://github.com/coinbase/x402).

It is a worked example of the buyer half of x402: how an agent finds a paid
endpoint, reads its terms, decides whether to pay, and signs — with the spend
guards you want in place before a model holds a wallet. The seller half lives in
lgtm.lol itself; see <https://lgtm.lol/x402>.

## What it is buying

Premium images are sold per request and are reachable no other way. Each was
uploaded by someone who registered a payout wallet, so the USDC settles straight
to them; the site never holds it.

A paid response carries a **presigned URL that expires in five minutes**, not a
permanent link. Buying twice costs twice.

## Endpoints it talks to

| Endpoint | Cost | Used for |
|----------|------|----------|
| `GET /x402/items` | free | The catalog: ids, price, payout address. No images. |
| `GET /x402/random` | paid | A random premium image |
| `GET /x402/item/:id` | paid | One specific premium image |

An unpaid request answers `402` with the terms in a base64 `PAYMENT-REQUIRED`
header. The client signs an EIP-3009 authorization and retries the same URL with
`PAYMENT-SIGNATURE`; the response carries `PAYMENT-RESPONSE` with the settlement
transaction.

## What's here

| File | Role |
|------|------|
| `src/agent.js` | Claude-driven agent. Decides which tools to call, reports what happened. |
| `src/probe.js` | Protocol-only harness. No LLM, no API key — tests the server in isolation. |
| `src/tools.js` | The tools the agent can call, including the spend guards. |
| `src/x402.js` | Payment plumbing: wallet, catalog, challenge decoding, payment-capable fetch. |

## Setup

```bash
npm install
cp .env.example .env   # then fill it in
```

The wallet needs **USDC on Base mainnet** and **no ETH** — the facilitator
broadcasts the settlement transaction, so the agent only ever signs.

## Running

Payments are **off by default**. Every command below is free until you add
`--pay`.

```bash
# 1. Server-side check first — no API key needed, nothing signed.
node src/probe.js

# 2. Same, but also build the payment payload to prove signing works.
node src/probe.js --sign

# 3. The agent, inspecting only.
node src/agent.js "what is on sale and what does it cost?"

# 4. The agent, spending real USDC.
node src/agent.js --pay "buy me a premium LGTM image for my PR"
```

Work up that list. If step 1 fails, the agent cannot succeed either, and the
probe's output points at the server rather than at the agent.

## What a run looks like

A real `--pay` run against Base mainnet. The prompt was Japanese — "go buy me a
picture of Gakki" — so the agent answered in Japanese:

```console
$ node src/agent.js --pay "ガッキーの画像買ってきてー"
payments: ENABLED (real USDC)

プレミアム画像を探しますね。まずカタログと残高を確認します。
  → list_premium_images({"page":1})
  → check_wallet({})
「ガッキー」(ID 2) がありました。価格を確認します。
  → inspect_paywall({"itemId":2})
0.01 USDC（上限ちょうど）で購入可能です。買います。
  → get_premium_lgtm_image({"itemId":2})
買えました！「ガッキー」(ID 2) のプレミアム画像です：

https://s3.ap-northeast-1.amazonaws.com/lgtm.lol/premium/image-bdHybABBbqLCDPsfOMo0.png?X-Amz-Algorithm=…&X-Amz-Expires=300&X-Amz-Signature=…

**このURLは約5分で失効します**ので、すぐに保存・貼り付けてください。

支払い: 0.01 USDC (10000 atomic、上限ちょうど) を Base mainnet で
`0x000012a97f1142eb76530a357e72677d33d2c369` へ送金。
トランザクション: `0xad82d1666d173dc053766bd9423953adf51d46c2af1d29dce27a925fdf773c83`。
残高は 17.99 USDC からの支払いでした。
```

Four tool calls, exactly one of which spent anything. The agent read the free
catalog and its own balance first, decoded the paywall to see the price before
committing, and only then signed — the shape you want, and the shape the guards
below enforce whether or not the model feels like following it.

And here is what came back:

![The premium image bought in the run above](docs/lgtm.png)

The settlement is on
Basescan: https://basescan.org/tx/0xad82d1666d173dc053766bd9423953adf51d46c2af1d29dce27a925fdf773c83
0.01 USDC from the agent's wallet to the uploader's payout address, broadcast by
the facilitator. The agent never touched ETH.

Two things about that log are worth copying down. The signature and credential
in the S3 URL are elided here — the real one is a working link for five minutes,
so treat it like the expiring capability it is. And the price came back at
exactly the configured cap, which is why the agent bought rather than stopped;
one cent more and guard 2 below would have refused before signing.

## Spend safety

Three independent guards, all in code rather than in the prompt — no amount of
prompting can talk the agent past them:

1. **`--pay` gate.** Without the flag the paid tool refuses before producing a
   signature.
2. **Price cap.** `MAX_AMOUNT_ATOMIC` is checked against the server's advertised
   price *before* signing. It ships set to exactly the current price, so a rise
   stops the agent instead of going through unnoticed.
3. **Asset and chain pinning.** `ACCEPT_ASSET` / `ACCEPT_NETWORK` are what the
   agent is willing to be charged in. A challenge naming a different token or a
   different chain is refused rather than paid.

   These are not a copy of the server's configuration — the server states its
   own terms in the 402, and there is nothing for a client to declare. They are
   also what gives the cap above a meaning: `10000` atomic units is one cent of
   USDC and ten thousand tokens of something with no decimals, so a cap without
   a fixed asset is not a cap on money at all.

Signing is itself free and touches no chain: it produces an authorization that
only moves money once the server redeems it. That is what makes `--sign` a safe
rehearsal.

## Tools the agent has

| Tool | Spends? | Purpose |
|------|---------|---------|
| `check_wallet` | no | Address and USDC balance — tells "no funds" apart from "protocol broken" |
| `list_premium_images` | no | The free catalog: what is for sale, at what price, paid to whom |
| `inspect_paywall` | no | Decodes the 402 challenge: price, token, chain, recipient, discovery info |
| `get_premium_lgtm_image` | yes | Pays and returns the expiring image URL, with the settlement transaction |
| `get_free_lgtm_image` | no | The free collection, so the agent can answer without paying when nobody asked it to |

## Testing gotchas

- **Don't pay yourself.** If the agent's wallet is also the payout address on
  the image it buys, the facilitator rejects the authorization with
  `self_send_not_allowed`. Check `payTo` in the catalog against `check_wallet`
  first.
- **The URL expires.** `image_url` in a paid response is good for five minutes.
  A stale one returns a storage error, which is not a payment failure.

## Notes

- Clients must speak **x402 v2** — the `@x402/*` packages (2.x). `x402-fetch`
  (1.x) implements v1 and cannot complete this handshake.
- Base mainnet settlement requires the server to hold CDP credentials. Point
  `LGTM_BASE_URL` at a build configured for Base Sepolia to rehearse for free.
