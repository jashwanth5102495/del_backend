/**
 * WhatsApp OTP delivery via @whiskeysockets/baileys.
 *
 * The backend holds one persistent WA session. The super-admin scans the QR
 * code once; Baileys saves credentials to disk so the session survives restarts.
 *
 * API surface:
 *   getWhatsAppStatus()     → "disconnected" | "connecting" | "connected"
 *   getWhatsAppQr()         → base64 PNG data-URL or null
 *   sendWhatsAppOtp(phone, otp) → boolean
 *   initWhatsApp()          → start/restart the client (called on server boot)
 *   logoutWhatsApp()        → clear session and disconnect
 */
import path from "node:path";
import fs from "node:fs";
import { Boom } from "@hapi/boom";
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  type WASocket,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { logger } from "../config/logger";

// Credentials are stored here so they persist across restarts.
const AUTH_DIR = path.join(process.cwd(), ".whatsapp-auth");

export type WaStatus = "disconnected" | "connecting" | "connected";

let sock: WASocket | null = null;
let status: WaStatus = "disconnected";
let currentQr: string | null = null;        // base64 PNG data-URL
let reconnectTimer: NodeJS.Timeout | null = null;

function clearTimer() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
}

/** Current connection state. */
export function getWhatsAppStatus(): WaStatus { return status; }

/** Returns a base64 PNG QR code when waiting for scan, else null. */
export function getWhatsAppQr(): string | null { return currentQr; }

/** Boot or restart the WhatsApp client. Safe to call multiple times. */
export async function initWhatsApp(): Promise<void> {
  clearTimer();

  if (sock) {
    try { sock.end(undefined); } catch { /* ignore */ }
    sock = null;
  }

  status = "connecting";
  currentQr = null;

  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, {
        // minimal pino-compatible logger shim
        level: "silent",
        trace: () => {},
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
        fatal: () => {},
        child: () => ({
          level: "silent",
          trace: () => {},
          debug: () => {},
          info: () => {},
          warn: () => {},
          error: () => {},
          fatal: () => {},
          child: () => ({} as any),
        }),
      } as any),
    },
    printQRInTerminal: false,
    browser: ["RIVO Backend", "Chrome", "1.0.0"],
    logger: {
      level: "silent",
      trace: () => {},
      debug: () => {},
      info:  () => {},
      warn:  () => {},
      error: () => {},
      fatal: () => {},
      child: () => ({
        level: "silent",
        trace: () => {},
        debug: () => {},
        info:  () => {},
        warn:  () => {},
        error: () => {},
        fatal: () => {},
        child: () => ({} as any),
      }),
    } as any,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      currentQr = await QRCode.toDataURL(qr);
      logger.info("WhatsApp: QR ready for scanning");
    }

    if (connection === "open") {
      status = "connected";
      currentQr = null;
      logger.info("WhatsApp: connected");
    }

    if (connection === "close") {
      const reason = (lastDisconnect?.error as Boom)?.output?.statusCode;
      const loggedOut = reason === DisconnectReason.loggedOut;
      logger.warn({ reason }, `WhatsApp: connection closed${loggedOut ? " (logged out)" : ""}`);

      status = "disconnected";
      currentQr = null;

      if (loggedOut) {
        // Wipe auth so a fresh QR scan is required.
        try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
      } else {
        // Reconnect after 5 s for transient failures.
        clearTimer();
        reconnectTimer = setTimeout(() => void initWhatsApp(), 5_000);
      }
    }
  });
}

/** Send a WhatsApp message; falls back to false on any error. */
export async function sendWhatsAppMessage(phone: string, message: string): Promise<boolean> {
  if (!sock || status !== "connected") {
    logger.warn({ phone: `***${phone.slice(-4)}` }, "WhatsApp not connected – message not sent");
    return false;
  }
  try {
    // Baileys expects international format with no leading + or spaces, suffixed with @s.whatsapp.net
    const jid = `${phone.replace(/\D/g, "")}@s.whatsapp.net`;
    await sock.sendMessage(jid, { text: message });
    return true;
  } catch (err) {
    logger.warn({ err, phone: `***${phone.slice(-4)}` }, "WhatsApp send failed");
    return false;
  }
}

/** Clear session credentials and disconnect. */
export async function logoutWhatsApp(): Promise<void> {
  clearTimer();
  if (sock) {
    try { await sock.logout(); } catch { /* ignore */ }
    sock = null;
  }
  status = "disconnected";
  currentQr = null;
  try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  logger.info("WhatsApp: logged out and credentials cleared");
}
