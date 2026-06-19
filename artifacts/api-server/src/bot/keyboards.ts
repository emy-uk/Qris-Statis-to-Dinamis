import type { InlineKeyboardMarkup } from "node-telegram-bot-api";

export const mainMenuKeyboard: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "📷 OCR Foto → Teks", callback_data: "menu_ocr" },
      { text: "🔄 QRIS Statis → Dinamis", callback_data: "menu_qris" },
    ],
    [
      { text: "📜 Riwayat Saya", callback_data: "menu_history" },
      { text: "ℹ️ Bantuan", callback_data: "menu_help" },
    ],
  ],
};

export const backToMenuKeyboard: InlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: "🏠 Kembali ke Menu Utama", callback_data: "menu_main" }],
  ],
};

export const cancelKeyboard: InlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: "❌ Batalkan", callback_data: "menu_main" }],
  ],
};

export const qrisNominalKeyboard: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "Rp 5.000", callback_data: "nominal_5000" },
      { text: "Rp 10.000", callback_data: "nominal_10000" },
      { text: "Rp 20.000", callback_data: "nominal_20000" },
    ],
    [
      { text: "Rp 50.000", callback_data: "nominal_50000" },
      { text: "Rp 100.000", callback_data: "nominal_100000" },
      { text: "Rp 200.000", callback_data: "nominal_200000" },
    ],
    [
      { text: "✏️ Masukkan Nominal Lain", callback_data: "nominal_custom" },
    ],
    [
      { text: "❌ Batalkan", callback_data: "menu_main" },
    ],
  ],
};

export const ocrLanguageKeyboard: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "🇮🇩 Indonesia + Inggris", callback_data: "ocr_lang_ind+eng" },
      { text: "🇬🇧 Inggris saja", callback_data: "ocr_lang_eng" },
    ],
    [
      { text: "❌ Batalkan", callback_data: "menu_main" },
    ],
  ],
};
