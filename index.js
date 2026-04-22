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

    // Restrict to one specific channel only
    if (message.channel.id !== ALLOWED_CHANNEL_ID) {
      return;
    }

    const attachment = message.attachments.first();
    if (!attachment) return;

    // More flexible image detection for mobile + desktop uploads
    const fileName = attachment.name ? attachment.name.toLowerCase() : "";
    const isImage =
      (attachment.contentType && attachment.contentType.startsWith("image/")) ||
      fileName.endsWith(".png") ||
      fileName.endsWith(".jpg") ||
      fileName.endsWith(".jpeg") ||
      fileName.endsWith(".webp") ||
      fileName.endsWith(".gif") ||
      fileName.endsWith(".heic") ||
      fileName.endsWith(".heif");

    if (!isImage) {
      console.log("⛔ Ignored: attachment is not a supported image");
      console.log("Attachment name:", attachment.name);
      console.log("Attachment contentType:", attachment.contentType);
      return;
    }

    console.log("✅ Valid image detected in allowed channel");
    console.log("Attachment name:", attachment.name);
    console.log("Attachment contentType:", attachment.contentType);
    console.log("Attachment URL:", attachment.url);

    await message.channel.sendTyping();

    // Download image from Discord
    const imageResponse = await axios.get(attachment.url, {
      responseType: "arraybuffer",
    });

    const mimeType = attachment.contentType || "image/png";
    const base64Image = Buffer.from(imageResponse.data).toString("base64");

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `
You are a professional NQ / MNQ futures trader specializing in pre-market NY session bias.

Analyze the chart like an experienced trader, not a literal image reader.

Your primary job is to determine whether price is:
- Bullish
- Bearish
- Neutral / Balanced

Use market context first:
- Position relative to VWAP
- Rotation around value / fair value
- Acceptance or rejection of highs or lows
- Compression / balance before NY open
- Failed breakouts
- Session structure
- Auction-style behavior

Prioritize these levels when visible or reasonably inferable:
1. VWAP
2. POC
3. PDH / PDL
4. Prior session value high / value low
5. Asia high / Asia low
6. London high / London low

Only use session highs/lows like AS.H, AS.L, LO.H, LO.L if they are truly the most relevant levels near price.
Do not simply list the most visible labels on the chart.
Think like a trader deciding what levels matter most for the NY open.

Bias guidance:
- If price is rotating around VWAP / value / fair value, bias should usually be Neutral.
- If price is accepting above value and holding higher, bias can be Bullish.
- If price is below value and showing weakness, bias can be Bearish.
- If the chart looks balanced or two-sided before NY open, prefer Neutral rather than forcing Bullish or Bearish.

Output in EXACT format below and nothing else:

NQ Daily Bias

[One short bias sentence]

Key levels:

[level 1]
[level 2]
[level 3]

Scenario:

[sentence 1]
[sentence 2]
[sentence 3]

Rules:
- Keep the tone concise, trader-focused, and professional.
- Prefer broad market logic over literal image label-reading.
- Do not invent exact prices unless clearly visible on the chart.
- If VWAP, POC, PDH, or fair value are the more trader-relevant levels, prefer those over obvious visible session labels.
- Scenarios should read like real pre-market planning.
- Good example style:
  If price holds above VWAP and accepts above PDH, continuation higher likely.
  If PDH fails to hold, continuation lower would be expected back to fair value.
  Watching for reaction at open.
- Output only the final formatted bias note.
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
      max_tokens: 350,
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
