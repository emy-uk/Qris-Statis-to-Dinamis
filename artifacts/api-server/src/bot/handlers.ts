import TelegramBot from "node-telegram-bot-api";
import type { Message, CallbackQuery, User, InlineKeyboardMarkup } from "node-telegram-bot-api";
import { ocrFromUrl } from "./ocr.js";
import { decodeQrisFromBuffer, parseQrisString, generateDynamicQris, generateQrImageUrl } from "./qris.js";
import { upsertUser, logUsage, saveQrisHistory, getUserHistory } from "./database.js";
import { sendChannelReport } from "./reporter.js";
import {
  mainMenuKeyboard,
  backToMenuKeyboard,
  cancelKeyboard,
  qrisNominalKeyboard,
  ocrLanguageKeyboard,
} from "./keyboards.js";
import axios from "axios";

const CHANNEL_ID = process.env["TELEGRAM_CHANNEL_ID"] ?? "";

// User session state
type SessionState =
  | { type: "idle" }
  | { type: "waiting_ocr"; lang: string }
  | { type: "waiting_qris_image" }
  | { type: "waiting_qris_nominal"; qrisString: string; merchantName: string }
  | { type: "waiting_custom_nominal"; qrisString: string; merchantName: string };

const sessions = new Map<number, SessionState>();

function getSession(userId: number): SessionState {
  return sessions.get(userId) ?? { type: "idle" };
}

function setSession(userId: number, state: SessionState): void {
  sessions.set(userId, state);
}

function formatRupiah(amount: number): string {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0 }).format(amount);
}

export function registerHandlers(bot: TelegramBot): void {
  // /start command
  bot.onText(/\/start/, async (msg) => {
    const { id, username, first_name, last_name } = msg.from!;
    upsertUser(id, username, first_name, last_name);
    setSession(id, { type: "idle" });

    const name = first_name ?? username ?? "Pengguna";
    await bot.sendMessage(
      msg.chat.id,
      `*Halo, ${name}!* 👋\n\nSelamat datang di *Bot Multi-Fitur* 🤖\n\nPilih fitur yang ingin kamu gunakan:`,
      { parse_mode: "Markdown", reply_markup: mainMenuKeyboard }
    );
  });

  // /menu command
  bot.onText(/\/menu/, async (msg) => {
    const { id, username, first_name, last_name } = msg.from!;
    upsertUser(id, username, first_name, last_name);
    setSession(id, { type: "idle" });
    await bot.sendMessage(msg.chat.id, "🏠 *Menu Utama*\n\nPilih fitur:", { parse_mode: "Markdown", reply_markup: mainMenuKeyboard });
  });

  // /help command
  bot.onText(/\/help/, async (msg) => {
    await sendHelpMessage(bot, msg.chat.id);
  });

  // Handle photo messages
  bot.on("photo", async (msg) => {
    const userId = msg.from!.id;
    const session = getSession(userId);

    if (session.type === "waiting_ocr") {
      await handleOcrPhoto(bot, msg, session.lang);
    } else if (session.type === "waiting_qris_image") {
      await handleQrisPhoto(bot, msg);
    } else {
      await bot.sendMessage(
        msg.chat.id,
        "📸 Gambar diterima! Apa yang ingin kamu lakukan dengan gambar ini?",
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "📷 Ekstrak Teks (OCR)", callback_data: "quick_ocr" }],
              [{ text: "🔄 Baca QRIS", callback_data: "quick_qris" }],
              [{ text: "❌ Batalkan", callback_data: "menu_main" }],
            ],
          } as InlineKeyboardMarkup,
        }
      );
    }
  });

  // Handle text messages (for custom nominal input)
  bot.on("message", async (msg) => {
    if (msg.photo || !msg.text || msg.text.startsWith("/")) return;

    const userId = msg.from!.id;
    const session = getSession(userId);

    if (session.type === "waiting_custom_nominal") {
      const nominalStr = msg.text.replace(/[^0-9]/g, "");
      const nominal = parseInt(nominalStr, 10);

      if (isNaN(nominal) || nominal < 1) {
        await bot.sendMessage(msg.chat.id, "❌ Nominal tidak valid. Masukkan angka yang benar (contoh: 15000):", { reply_markup: cancelKeyboard });
        return;
      }

      if (nominal > 100_000_000) {
        await bot.sendMessage(msg.chat.id, "❌ Nominal terlalu besar. Maksimum Rp 100.000.000.", { reply_markup: cancelKeyboard });
        return;
      }

      await processQrisWithNominal(bot, msg.chat.id, userId, session.qrisString, session.merchantName, nominal, msg.from!);
    }
  });

  // Handle callback queries (button presses)
  bot.on("callback_query", async (query: CallbackQuery) => {
    const msg = query.message!;
    const userId = query.from.id;
    const data = query.data ?? "";

    await bot.answerCallbackQuery(query.id);

    if (data === "menu_main") {
      setSession(userId, { type: "idle" });
      await bot.editMessageText("🏠 *Menu Utama*\n\nPilih fitur:", {
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        parse_mode: "Markdown",
        reply_markup: mainMenuKeyboard,
      });
      return;
    }

    if (data === "menu_ocr") {
      await bot.editMessageText(
        "📷 *OCR - Foto ke Teks*\n\nPilih bahasa untuk pengenalan teks:",
        {
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          parse_mode: "Markdown",
          reply_markup: ocrLanguageKeyboard,
        }
      );
      return;
    }

    if (data.startsWith("ocr_lang_")) {
      const lang = data.replace("ocr_lang_", "");
      setSession(userId, { type: "waiting_ocr", lang });
      const langLabel = lang === "ind+eng" ? "Indonesia + Inggris" : "Inggris";
      await bot.editMessageText(
        `📷 *OCR siap!*\n\nBahasa: ${langLabel}\n\nSekarang kirimkan foto yang ingin diekstrak teksnya:`,
        {
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          parse_mode: "Markdown",
          reply_markup: cancelKeyboard,
        }
      );
      return;
    }

    if (data === "quick_ocr") {
      setSession(userId, { type: "waiting_ocr", lang: "ind+eng" });
      await bot.editMessageText(
        "📷 *Mode OCR aktif*\n\nKirimkan foto yang ingin diekstrak teksnya:",
        {
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          parse_mode: "Markdown",
          reply_markup: cancelKeyboard,
        }
      );
      return;
    }

    if (data === "menu_qris" || data === "quick_qris") {
      setSession(userId, { type: "waiting_qris_image" });
      await bot.editMessageText(
        "🔄 *Konversi QRIS Statis → Dinamis*\n\nKirimkan foto/gambar QRIS statis yang ingin dikonversi:\n\n_Pastikan gambar QRIS jelas dan tidak buram_",
        {
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          parse_mode: "Markdown",
          reply_markup: cancelKeyboard,
        }
      );
      return;
    }

    if (data === "menu_history") {
      await showUserHistory(bot, msg.chat.id, msg.message_id, userId);
      return;
    }

    if (data === "menu_help") {
      await bot.editMessageText(
        getHelpText(),
        {
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          parse_mode: "Markdown",
          reply_markup: backToMenuKeyboard,
        }
      );
      return;
    }

    if (data.startsWith("nominal_")) {
      const session = getSession(userId);
      if (session.type !== "waiting_qris_nominal") return;

      if (data === "nominal_custom") {
        setSession(userId, { type: "waiting_custom_nominal", qrisString: session.qrisString, merchantName: session.merchantName });
        await bot.sendMessage(
          msg.chat.id,
          "✏️ Masukkan nominal yang diinginkan (dalam Rupiah):\n\nContoh: `15000` atau `75000`",
          { parse_mode: "Markdown", reply_markup: cancelKeyboard }
        );
        return;
      }

      const nominal = parseInt(data.replace("nominal_", ""), 10);
      await processQrisWithNominal(bot, msg.chat.id, userId, session.qrisString, session.merchantName, nominal, query.from);
    }
  });
}

async function handleOcrPhoto(bot: TelegramBot, msg: Message, lang: string): Promise<void> {
  const userId = msg.from!.id;
  const chatId = msg.chat.id;

  setSession(userId, { type: "idle" });

  const processingMsg = await bot.sendMessage(chatId, "⏳ Sedang memproses OCR... Mohon tunggu sebentar.");

  try {
    const photos = msg.photo!;
    const photo = photos[photos.length - 1];
    const fileInfo = await bot.getFile(photo.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${process.env["TELEGRAM_BOT_TOKEN"]}/${fileInfo.file_path}`;

    const text = await ocrFromUrl(fileUrl);

    await bot.deleteMessage(chatId, processingMsg.message_id);

    const maxLength = 3800;
    const truncated = text.length > maxLength ? text.substring(0, maxLength) + "\n\n...[teks terpotong]" : text;

    await bot.sendMessage(
      chatId,
      `📝 *Hasil OCR:*\n\`\`\`\n${truncated}\n\`\`\``,
      { parse_mode: "Markdown", reply_markup: mainMenuKeyboard }
    );

    logUsage(userId, "OCR", `${text.length} karakter`);
    await sendChannelReport(bot, CHANNEL_ID, {
      telegramId: userId,
      username: msg.from!.username,
      firstName: msg.from!.first_name,
      feature: "📷 OCR Foto → Teks",
      detail: `${text.length} karakter diekstrak`,
      status: "✅ Berhasil",
    });
  } catch (err) {
    await bot.deleteMessage(chatId, processingMsg.message_id);
    const errorMsg = err instanceof Error ? err.message : "Terjadi kesalahan";
    await bot.sendMessage(chatId, `❌ OCR gagal: ${errorMsg}`, { reply_markup: mainMenuKeyboard });
    logUsage(userId, "OCR", `Gagal: ${errorMsg}`);
    await sendChannelReport(bot, CHANNEL_ID, {
      telegramId: userId,
      username: msg.from!.username,
      firstName: msg.from!.first_name,
      feature: "📷 OCR Foto → Teks",
      status: "❌ Gagal",
      detail: errorMsg,
    });
  }
}

async function handleQrisPhoto(bot: TelegramBot, msg: Message): Promise<void> {
  const userId = msg.from!.id;
  const chatId = msg.chat.id;

  setSession(userId, { type: "idle" });

  const processingMsg = await bot.sendMessage(chatId, "⏳ Sedang membaca QRIS... Mohon tunggu sebentar.");

  try {
    const photos = msg.photo!;
    const photo = photos[photos.length - 1];
    const fileInfo = await bot.getFile(photo.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${process.env["TELEGRAM_BOT_TOKEN"]}/${fileInfo.file_path}`;

    const imgResponse = await axios.get(fileUrl, { responseType: "arraybuffer", timeout: 15000 });
    const buffer = Buffer.from(imgResponse.data as ArrayBuffer);

    const qrisString = await decodeQrisFromBuffer(buffer);
    const qrisData = parseQrisString(qrisString);

    await bot.deleteMessage(chatId, processingMsg.message_id);

    if (!qrisData.isValid) {
      await bot.sendMessage(chatId, `❌ QRIS tidak valid: ${qrisData.errorMessage}`, { reply_markup: mainMenuKeyboard });
      return;
    }

    setSession(userId, {
      type: "waiting_qris_nominal",
      qrisString,
      merchantName: qrisData.merchantName,
    });

    await bot.sendMessage(
      chatId,
      `✅ *QRIS berhasil dibaca!*\n\n🏪 *Merchant:* ${qrisData.merchantName}\n🏙️ *Kota:* ${qrisData.merchantCity || "-"}\n🌏 *Negara:* ${qrisData.countryCode}\n\nPilih nominal yang ingin dibayar:`,
      { parse_mode: "Markdown", reply_markup: qrisNominalKeyboard }
    );
  } catch (err) {
    await bot.deleteMessage(chatId, processingMsg.message_id);
    const errorMsg = err instanceof Error ? err.message : "Terjadi kesalahan";
    await bot.sendMessage(chatId, `❌ Gagal membaca QRIS: ${errorMsg}\n\nPastikan:\n• Gambar QRIS jelas dan tidak buram\n• QR Code tidak terpotong`, { reply_markup: mainMenuKeyboard });
    logUsage(userId, "QRIS", `Gagal baca: ${errorMsg}`);
    await sendChannelReport(bot, CHANNEL_ID, {
      telegramId: userId,
      username: msg.from!.username,
      firstName: msg.from!.first_name,
      feature: "🔄 QRIS Statis → Dinamis",
      status: "❌ Gagal",
      detail: errorMsg,
    });
  }
}

async function processQrisWithNominal(
  bot: TelegramBot,
  chatId: number,
  userId: number,
  qrisString: string,
  merchantName: string,
  nominal: number,
  from: User
): Promise<void> {
  setSession(userId, { type: "idle" });

  const processingMsg = await bot.sendMessage(chatId, `⏳ Membuat QRIS dinamis untuk ${formatRupiah(nominal)}...`);

  try {
    const dynamicQris = generateDynamicQris(qrisString, nominal);
    const qrImageUrl = generateQrImageUrl(dynamicQris, 400);

    const imgResponse = await axios.get(qrImageUrl, { responseType: "arraybuffer", timeout: 15000 });
    const imgBuffer = Buffer.from(imgResponse.data as ArrayBuffer);

    await bot.deleteMessage(chatId, processingMsg.message_id);

    await bot.sendPhoto(chatId, imgBuffer, {
      caption:
        `✅ *QRIS Dinamis Berhasil Dibuat!*\n\n` +
        `🏪 *Merchant:* ${merchantName}\n` +
        `💰 *Nominal:* ${formatRupiah(nominal)}\n\n` +
        `_Scan QR code di atas untuk membayar_`,
      parse_mode: "Markdown",
      reply_markup: {
        inline_keyboard: [
          [{ text: "🔄 Konversi QRIS Lain", callback_data: "menu_qris" }],
          [{ text: "🏠 Menu Utama", callback_data: "menu_main" }],
        ],
      } as InlineKeyboardMarkup,
    });

    await bot.sendMessage(
      chatId,
      `📋 *String QRIS Dinamis:*\n\`\`\`\n${dynamicQris}\n\`\`\``,
      { parse_mode: "Markdown" }
    );

    logUsage(userId, "QRIS", `${merchantName} - ${formatRupiah(nominal)}`);
    saveQrisHistory(userId, merchantName, qrisString, nominal);

    await sendChannelReport(bot, CHANNEL_ID, {
      telegramId: userId,
      username: from.username,
      firstName: from.first_name,
      feature: "🔄 QRIS Statis → Dinamis",
      detail: `${merchantName} - ${formatRupiah(nominal)}`,
      status: "✅ Berhasil",
    });
  } catch (err) {
    await bot.deleteMessage(chatId, processingMsg.message_id);
    const errorMsg = err instanceof Error ? err.message : "Terjadi kesalahan";
    await bot.sendMessage(chatId, `❌ Gagal membuat QRIS dinamis: ${errorMsg}`, { reply_markup: mainMenuKeyboard });
    logUsage(userId, "QRIS", `Gagal generate: ${errorMsg}`);
  }
}

async function showUserHistory(bot: TelegramBot, chatId: number, messageId: number, userId: number): Promise<void> {
  const history = getUserHistory(userId, 10);

  if (history.length === 0) {
    await bot.editMessageText(
      "📜 *Riwayat Saya*\n\nBelum ada riwayat penggunaan.",
      { chat_id: chatId, message_id: messageId, parse_mode: "Markdown", reply_markup: backToMenuKeyboard }
    );
    return;
  }

  let text = "📜 *Riwayat Penggunaan (10 terakhir):*\n\n";
  for (const item of history) {
    const date = new Date(item.created_at).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    text += `• *${item.feature}*\n  ${item.detail ?? "-"}\n  _${date}_\n\n`;
  }

  await bot.editMessageText(text, {
    chat_id: chatId,
    message_id: messageId,
    parse_mode: "Markdown",
    reply_markup: backToMenuKeyboard,
  });
}

function getHelpText(): string {
  return (
    `ℹ️ *Bantuan Bot*\n\n` +
    `*📷 OCR (Foto → Teks)*\n` +
    `Ubah foto/gambar berisi teks menjadi teks digital.\n` +
    `Mendukung bahasa Indonesia dan Inggris.\n\n` +
    `*🔄 QRIS Statis → Dinamis*\n` +
    `Konversi QRIS statis menjadi QRIS dinamis dengan nominal tertentu.\n` +
    `Menggunakan API goqr.me untuk membaca dan membuat QR code.\n\n` +
    `*📋 Perintah:*\n` +
    `/start — Mulai bot / Menu utama\n` +
    `/menu — Tampilkan menu\n` +
    `/help — Tampilkan bantuan\n\n` +
    `*Tips:*\n` +
    `• Pastikan foto QRIS jelas dan tidak buram\n` +
    `• Untuk OCR, gunakan foto dengan pencahayaan baik\n` +
    `• QRIS yang didukung adalah format EMV QRCPS`
  );
}

async function sendHelpMessage(bot: TelegramBot, chatId: number): Promise<void> {
  await bot.sendMessage(chatId, getHelpText(), { parse_mode: "Markdown", reply_markup: backToMenuKeyboard });
}
