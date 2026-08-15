// An agent that buys LGTM images from lgtm.lol, paying per request with x402.
//
//   node src/agent.js "get me an image for my PR"        # inspects, never pays
//   node src/agent.js --pay "buy a premium image"        # real USDC on Base
//
// The agent decides which tools to call; the payment cap and the --pay gate live
// in the tools, not in the prompt, so no amount of prompting can overspend.

import Anthropic from "@anthropic-ai/sdk";

import { ALLOW_PAYMENT, BASE_URL, EFFORT, MAX_AMOUNT_ATOMIC, MODEL } from "./config.js";
import { tools } from "./tools.js";

/** Stop the loop if the agent keeps calling tools without concluding. */
const MAX_TURNS = 12;

const SYSTEM = `You are an agent that fetches LGTM images from ${BASE_URL} for a developer to paste into a code review.

There are two separate collections. The free one is the public site. The premium one is sold per request over x402, in USDC on Base mainnet, and is reachable no other way — those images are not on the site, not in the free API, and not in the MCP tool. Each premium image pays out to the wallet its submitter registered, so what you spend goes to a person, not to the site.

How to work:
- Reach for the free endpoint when the user just wants an image. Only pay when they ask for a paid or premium one.
- Before paying, list the catalog so you know what is on offer, inspect the paywall so you know the actual price, and check the wallet so you can tell a funding problem from a protocol problem.
- The payment cap is ${MAX_AMOUNT_ATOMIC} atomic units per request and is enforced in the tools. If a tool refuses, report why and stop — do not retry or look for another route.
- A premium image URL expires within minutes. Hand it to the user immediately and say so; do not treat it as a permanent link.
- Payments are currently ${ALLOW_PAYMENT ? "ENABLED — real money moves" : "DISABLED — you can inspect the paywall but not pay"}.

Report the outcome plainly: what you got, what it cost, who was paid, and the settlement transaction if one happened. If something failed, say what failed and what the error was rather than guessing at a cause. Keep it to a few sentences.`;

async function main() {
  const prompt = process.argv.slice(2).filter((a) => a !== "--pay").join(" ");
  if (!prompt) {
    console.error('Usage: node src/agent.js [--pay] "<what you want>"');
    process.exit(1);
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set — see .env.example");
    process.exit(1);
  }

  console.log(
    `payments: ${ALLOW_PAYMENT ? "ENABLED (real USDC)" : "disabled (pass --pay to enable)"}\n`,
  );

  const client = new Anthropic();
  const runner = client.beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT },
    system: SYSTEM,
    tools,
    messages: [{ role: "user", content: prompt }],
  });

  let turns = 0;
  for await (const message of runner) {
    for (const block of message.content) {
      if (block.type === "text" && block.text.trim()) {
        console.log(block.text);
      } else if (block.type === "tool_use") {
        console.log(`  → ${block.name}(${JSON.stringify(block.input)})`);
      }
    }

    if (++turns >= MAX_TURNS) {
      console.error(`\nStopped after ${MAX_TURNS} turns without a conclusion.`);
      break;
    }
  }
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
