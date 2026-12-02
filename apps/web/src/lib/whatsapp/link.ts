import "server-only";
import { connectWhatsApp, hasSavedSession, setNotifyTarget, waState } from "./baileys";
import { getWaSettings, toWaDigits } from "./settings";

const booted = { done: false };

/**
 * QR mode: point the linked device at the staff chat and reopen a saved session (once per server start), so a restart
 * does not need a new QR scan. Does nothing in the other modes.
 */
export async function ensureLinkedDevice() {
  const s = await getWaSettings();
  setNotifyTarget(s.notifyTo ? toWaDigits(s.notifyTo) : "");
  if (s.mode === "qr" && waState().status === "disconnected" && !booted.done && (await hasSavedSession())) {
    booted.done = true;
    await connectWhatsApp();
  }
}
