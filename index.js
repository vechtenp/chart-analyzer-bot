require("dotenv").config();

const { Client, GatewayIntentBits } = require("discord.js");
const axios = require("axios");
const OpenAI = require("openai");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const ALLOWED_CHANNEL_ID = process.env.ALLOWED_CHANNEL_ID;

if (!process.env.DISCORD_TOKEN) {
  console.error("Missing DISCORD_TOKEN in .env");
  process.exit(1);
}

if (!process.env.OPENAI_API_KEY) {
  console.error("Missing OPENAI_API_KEY in .env");
  process.exit(1);
}

if (!ALLOWED_CHANNEL_ID) {
  console.error("Missing ALLOWED_CHANNEL_ID in .env");
  process.exit(1);
}

client.once("ready", () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  console.log(`✅ Analyzer restricted to channel ID: ${ALLOWED_CHANNEL_ID}`);
});

client.on("messageCreate", async (message) => {
  try {
    if (message.author.bot) return;

    console.log(`Message in #${message.channel.name} (${message.channel.id})`);

    // Only allow one specific channel
    if (message.channel.id !== ALLOWED_CHANNEL_ID) {
      return;
    }

    const attachment = message.attachments.first();

    // Must have an image attachment
    if (!attachment) return;

    if (
      !attachment.contentType ||
      !attachment.contentType.startsWith("image/")
    ) {
      return;
    }

    console.log("✅ Valid image detected in allowed channel");

    // Show Discord typing indicator instead of sending "Analyzing..."
    await message.channel.sendTyping();

    // Download image from Discord
    const imageResponse = await axios.get(attachment.url, {
      responseType: "arraybuffer",
    });

    const mimeType = attachment.contentType || "image/png";
    const base64Image = Buffer.from(imageResponse.data).toString("base64");

    // Send to OpenAI
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `
You are a professional NQ / MNQ intraday market analyst.

Analyze the uploaded chart and produce a trading bias note in exactly this format:

NQ Daily Bias

[Bias sentence]

Key levels:

[level 1]
[level 2]
[level 3]

Scenario:

[sentence 1]
[sentence 2]
[sentence 3]

Instructions:
- The bias sentence should be one short line such as:
  Bullish coming into NY opening.
  Bearish coming into NY opening.
  Neutral coming into NY opening.
- Select only the 2 to 4 most relevant key levels nearest current price at the time of the screenshot.
- Key levels must be dynamic. Do not reuse the same levels every time.
- Prefer session structure and auction/trading levels that are visible on the chart, such as:
  LO.H, LO.L, AS.H, AS.L, PDH, PDL, ONH, ONL, VWAP, POC, IBH, IBL, prior session high, prior session low.
- Only use levels that are actually visible or strongly supported by the chart.
- Do not invent price numbers unless clearly shown.
- In Scenario, describe the likely path using simple if/then logic based on those nearby levels.
- Keep scenario language short and practical.
- Do not add bullets, numbering, markdown, bold text, or extra explanation.
- Output only the final bias note.
              `.trim(),
            },
            {
              type: "image_url",
              image_url: {
                url: `data:${mimeType};base64,${base64Image}`,
              },
            },
          ],
        },
      ],
      max_tokens: 400,
    });

    const analysis =
      response.choices?.[0]?.message?.content || "No analysis returned.";

    await message.channel.send(analysis);
  } catch (err) {
    console.error("FULL ERROR:", err);

    let errorMessage = "❌ Failed to analyze chart.";

    if (err?.code === "insufficient_quota") {
      errorMessage =
        "❌ OpenAI quota exceeded. Check billing and project limits.";
    } else if (err?.status === 401) {
      errorMessage =
        "❌ OpenAI authentication failed. Check your API key.";
    } else if (err?.status === 429) {
      errorMessage =
        "❌ Too many requests. Try again in a moment.";
    }

    try {
      await message.channel.send(errorMessage);
    } catch (sendErr) {
      console.error("Failed to send Discord error message:", sendErr);
    }
  }
});

client.login(process.env.DISCORD_TOKEN);