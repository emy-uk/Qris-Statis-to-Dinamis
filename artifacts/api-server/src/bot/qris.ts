import axios from "axios";

export interface QrisData {
  merchantName: string;
  merchantCity: string;
  merchantCategoryCode: string;
  transactionCurrency: string;
  countryCode: string;
  rawString: string;
  isValid: boolean;
  errorMessage?: string;
}

/**
 * Decode QR code image URL to string using goqr.me API
 */
export async function decodeQrisFromUrl(imageUrl: string): Promise<string> {
  const apiUrl = `https://api.qrserver.com/v1/read-qr-code/?fileurl=${encodeURIComponent(imageUrl)}`;
  const response = await axios.get(apiUrl, { timeout: 15000 });
  const data = response.data;
  if (Array.isArray(data) && data[0]?.symbol?.[0]?.data) {
    return data[0].symbol[0].data as string;
  }
  throw new Error("Tidak bisa membaca QR code dari gambar.");
}

/**
 * Decode QR code from binary buffer using goqr.me API
 */
export async function decodeQrisFromBuffer(buffer: Buffer, filename = "qris.jpg"): Promise<string> {
  const FormData = (await import("form-data")).default;
  const form = new FormData();
  form.append("file", buffer, { filename, contentType: "image/jpeg" });

  const response = await axios.post("https://api.qrserver.com/v1/read-qr-code/", form, {
    headers: form.getHeaders(),
    timeout: 15000,
  });

  const data = response.data;
  if (Array.isArray(data) && data[0]?.symbol?.[0]?.data) {
    const result = data[0].symbol[0].data as string;
    if (!result || result === "null") {
      throw new Error("QR code tidak terbaca. Pastikan gambar QRIS jelas dan tidak buram.");
    }
    return result;
  }
  throw new Error("Format respons API tidak valid.");
}

/**
 * Parse EMV QRIS string into structured data
 */
export function parseQrisString(qrisString: string): QrisData {
  if (!qrisString || qrisString.trim() === "") {
    return { merchantName: "", merchantCity: "", merchantCategoryCode: "", transactionCurrency: "", countryCode: "", rawString: qrisString, isValid: false, errorMessage: "String QRIS kosong" };
  }

  // Validate basic QRIS structure - must start with EMV tag 00
  if (!qrisString.startsWith("000201")) {
    return { merchantName: "", merchantCity: "", merchantCategoryCode: "", transactionCurrency: "", countryCode: "", rawString: qrisString, isValid: false, errorMessage: "Bukan format QRIS yang valid (harus diawali 000201)" };
  }

  const result: QrisData = {
    merchantName: "",
    merchantCity: "",
    merchantCategoryCode: "",
    transactionCurrency: "360",
    countryCode: "ID",
    rawString: qrisString,
    isValid: true,
  };

  try {
    let pos = 0;
    while (pos < qrisString.length - 4) {
      const tag = qrisString.substring(pos, pos + 2);
      const lenStr = qrisString.substring(pos + 2, pos + 4);
      const len = parseInt(lenStr, 10);

      if (isNaN(len) || pos + 4 + len > qrisString.length) break;

      const value = qrisString.substring(pos + 4, pos + 4 + len);

      switch (tag) {
        case "59": result.merchantName = value; break;
        case "60": result.merchantCity = value; break;
        case "52": result.merchantCategoryCode = value; break;
        case "53": result.transactionCurrency = value; break;
        case "58": result.countryCode = value; break;
      }

      pos += 4 + len;
    }

    if (!result.merchantName) {
      result.isValid = false;
      result.errorMessage = "Nama merchant tidak ditemukan dalam QRIS";
    }
  } catch {
    result.isValid = false;
    result.errorMessage = "Gagal mem-parse string QRIS";
  }

  return result;
}

/**
 * Generate dynamic QRIS with specific amount
 * Converts static QRIS (tag 01 = 11) to dynamic QRIS (tag 01 = 12) with amount injected
 */
export function generateDynamicQris(staticQrisString: string, nominalAmount: number): string {
  // Change point of initiation from static (11) to dynamic (12)
  let dynamic = staticQrisString.replace("010211", "010212");

  // Remove existing amount tag (54) if present
  dynamic = dynamic.replace(/54\d{2}[\d.]+/, "");

  // Remove existing CRC (last 8 chars: 6304XXXX)
  const withoutCrc = dynamic.replace(/6304[A-F0-9]{4}$/i, "");

  // Format amount: Indonesian Rupiah without decimals
  const amountStr = Math.round(nominalAmount).toString();
  const amountTag = `54${String(amountStr.length).padStart(2, "0")}${amountStr}`;

  // Find position to insert amount (before country code tag 58 or merchant name tag 59)
  let insertPos = withoutCrc.indexOf("5802ID");
  if (insertPos === -1) insertPos = withoutCrc.indexOf("59");
  if (insertPos === -1) insertPos = withoutCrc.length;

  const withAmount = withoutCrc.substring(0, insertPos) + amountTag + withoutCrc.substring(insertPos);

  // Recalculate CRC16-CCITT
  const dataWithCrcPrefix = withAmount + "6304";
  const crc = crc16Ccitt(dataWithCrcPrefix);
  const crcHex = crc.toString(16).toUpperCase().padStart(4, "0");

  return dataWithCrcPrefix + crcHex;
}

/**
 * CRC16-CCITT checksum used by EMV QRIS standard
 */
function crc16Ccitt(data: string): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    const byte = data.charCodeAt(i);
    crc ^= byte << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) {
        crc = (crc << 1) ^ 0x1021;
      } else {
        crc <<= 1;
      }
      crc &= 0xffff;
    }
  }
  return crc;
}

/**
 * Generate QR code image URL from string using goqr.me
 */
export function generateQrImageUrl(data: string, size = 300): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(data)}&format=png&margin=10`;
}
