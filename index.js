require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  Events
} = require("discord.js");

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
const SETUP_CHANNEL_ID = process.env.SETUP_CHANNEL_ID;

const setupImages = new Map();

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

if (!SETUP_CHANNEL_ID) {
  console.error("Missing SETUP_CHANNEL_ID in .env");
  process.exit(1);
}

client.once("ready", () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  console.log(`✅ Analyzer restricted to channel ID: ${ALLOWED_CHANNEL_ID}`);
  console.log(`✅ Setup rating restricted to channel ID: ${SETUP_CHANNEL_ID}`);
});

function isSupportedImage(attachment) {
  const fileName = attachment.name ? attachment.name.toLowerCase() : "";

  return (
    (attachment.contentType && attachment.contentType.startsWith("image/")) ||
    fileName.endsWith(".png") ||
    fileName.endsWith(".jpg") ||
    fileName.endsWith(".jpeg") ||
    fileName.endsWith(".webp") ||
    fileName.endsWith(".gif") ||
    fileName.endsWith(".heic") ||
    fileName.endsWith(".heif")
  );
}

async function downloadImageAsBase64(attachment) {
  const imageResponse = await axios.get(attachment.url, {
    responseType: "arraybuffer",
  });

  const mimeType = attachment.contentType || "image/png";
  const base64Image = Buffer.from(imageResponse.data).toString("base64");

  return { mimeType, base64Image };
}

// =========================
// IMAGE MESSAGE HANDLER
// =========================

client.on("messageCreate", async (message) => {
  try {
    if (message.author.bot) return;

    console.log(`Message in #${message.channel.name} (${message.channel.id})`);

    const attachment = message.attachments.first();
    if (!attachment) return;

    if (!isSupportedImage(attachment)) {
      console.log("⛔ Ignored: attachment is not a supported image");
      return;
    }

    // =========================
    // MARKET ANALYSIS CHANNEL
    // =========================
    if (message.channel.id === ALLOWED_CHANNEL_ID) {
      console.log("✅ Valid image detected in analysis channel");

      await message.channel.sendTyping();

      const { mimeType, base64Image } = await downloadImageAsBase64(attachment);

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
      return;
    }

    // =========================
    // SETUP RATING CHANNEL
    // =========================
    if (message.channel.id === SETUP_CHANNEL_ID) {
      console.log("✅ Valid image detected in setup rating channel");

      const setupKey = `${message.id}`;

      setupImages.set(setupKey, {
        userId: message.author.id,
        channelId: message.channel.id,
        imageUrl: attachment.url,
        imageName: attachment.name,
        contentType: attachment.contentType || "image/png",
        createdAt: Date.now(),
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`setup_review_${setupKey}`)
          .setLabel("Complete Setup Review")
          .setStyle(ButtonStyle.Primary)
      );

      await message.reply({
        content: `📊 **Setup screenshot detected.**

Click below to complete the setup review form.

This will ask for:
Instrument, Direction, Entry/Stop/Target, Reason, and Result.`,
        components: [row],
      });

      return;
    }
  } catch (err) {
    console.error("FULL ERROR:", err);

    let errorMessage = "❌ Failed to analyze chart.";

    if (err?.code === "insufficient_quota") {
      errorMessage = "❌ OpenAI quota exceeded. Check billing and project limits.";
    } else if (err?.status === 401) {
      errorMessage = "❌ OpenAI authentication failed. Check your API key.";
    } else if (err?.status === 429) {
      errorMessage = "❌ Too many requests. Try again in a moment.";
    }

    try {
      await message.channel.send(errorMessage);
    } catch (sendErr) {
      console.error("Failed to send Discord error message:", sendErr);
    }
  }
});

// =========================
// SETUP REVIEW BUTTON + MODAL
// =========================

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isButton()) {
      if (!interaction.customId.startsWith("setup_review_")) return;

      const setupKey = interaction.customId.replace("setup_review_", "");
      const setupData = setupImages.get(setupKey);

      if (!setupData) {
        return interaction.reply({
          content: "⚠️ Could not find the setup screenshot. Please repost the image and try again.",
          ephemeral: true,
        });
      }

      if (interaction.user.id !== setupData.userId) {
        return interaction.reply({
          content: "⚠️ Only the trader who posted this setup can complete the review form.",
          ephemeral: true,
        });
      }

      const modal = new ModalBuilder()
        .setCustomId(`setup_modal_${setupKey}`)
        .setTitle("PACE Setup Review");

      const instrument = new TextInputBuilder()
        .setCustomId("instrument")
        .setLabel("Instrument")
        .setPlaceholder("Example: NQ, MNQ, ES")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      const direction = new TextInputBuilder()
        .setCustomId("direction")
        .setLabel("Direction")
        .setPlaceholder("Long or Short")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      const entryStopTarget = new TextInputBuilder()
        .setCustomId("entryStopTarget")
        .setLabel("Entry / Stop / Target")
        .setPlaceholder("Entry: ___ | Stop: ___ | Target: ___")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);

      const reason = new TextInputBuilder()
        .setCustomId("reason")
        .setLabel("Reason for trade")
        .setPlaceholder("Why did you take this setup?")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);

      const result = new TextInputBuilder()
        .setCustomId("result")
        .setLabel("Result")
        .setPlaceholder("Win, loss, BE, still open, etc.")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      modal.addComponents(
        new ActionRowBuilder().addComponents(instrument),
        new ActionRowBuilder().addComponents(direction),
        new ActionRowBuilder().addComponents(entryStopTarget),
        new ActionRowBuilder().addComponents(reason),
        new ActionRowBuilder().addComponents(result)
      );

      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit()) {
      if (!interaction.customId.startsWith("setup_modal_")) return;

      await interaction.deferReply();

      const setupKey = interaction.customId.replace("setup_modal_", "");
      const setupData = setupImages.get(setupKey);

      if (!setupData) {
        return interaction.editReply("⚠️ Could not find the setup screenshot. Please repost the image and try again.");
      }

      const instrument = interaction.fields.getTextInputValue("instrument");
      const direction = interaction.fields.getTextInputValue("direction");
      const entryStopTarget = interaction.fields.getTextInputValue("entryStopTarget");
      const reason = interaction.fields.getTextInputValue("reason");
      const result = interaction.fields.getTextInputValue("result");

      const imageResponse = await axios.get(setupData.imageUrl, {
        responseType: "arraybuffer",
      });

      const base64Image = Buffer.from(imageResponse.data).toString("base64");
      const mimeType = setupData.contentType || "image/png";

      const response = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `
You are a professional futures trading coach for a community called KEEP PACE.

PACE means:
Process And Consistency Everytime.

Your job is to review the trader's setup using both:
1. The chart screenshot
2. The trader's submitted context

Trader context:

Instrument: ${instrument}
Direction: ${direction}
Entry / Stop / Target: ${entryStopTarget}
Reason for trade: ${reason}
Result: ${result}

Review the setup like a serious trading coach.

Score the trade from 1 to 10 using these categories:

- Trend alignment
- Entry location
- Risk management
- Reward potential
- Confirmation
- Patience
- Execution discipline

Important:
- Do not shame the trader.
- Be direct, professional, and useful.
- Focus on process over PnL.
- If the trade won but was poorly executed, say that.
- If the trade lost but followed good process, say that.
- Do not invent exact prices unless clearly visible or provided.
- Do not give financial advice.
- Keep it concise and Discord-friendly.

Output format:

📊 **PACE Setup Review**

👤 Trader: <@${interaction.user.id}>
Instrument: ${instrument}
Direction: ${direction}
Result: ${result}

**Setup Score:** [score] / 10
**Grade:** [A+, A, B, C, D, or F]

✅ **What was good:**
- [point 1]
- [point 2]
- [point 3]

⚠️ **What could improve:**
- [point 1]
- [point 2]
- [point 3]

🧠 **PACE Lesson:**
[one short coaching lesson]

🎯 **Focus for next trade:**
[one clear action item]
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
        max_tokens: 700,
      });

      const review =
        response.choices?.[0]?.message?.content || "No setup review returned.";

      setupImages.delete(setupKey);

      return interaction.editReply(review);
    }
  } catch (err) {
    console.error("SETUP REVIEW ERROR:", err);

    if (interaction.isRepliable()) {
      try {
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply("❌ Failed to complete setup review.");
        }

        return interaction.reply({
          content: "❌ Failed to complete setup review.",
          ephemeral: true,
        });
      } catch (replyErr) {
        console.error("Failed to send setup error message:", replyErr);
      }
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
