import "server-only";
import { z } from "zod";
import { getDb } from "../db";
import { siteConfig } from "../site-config";
import { sendToNumberViaLinkedDevice, sendViaLinkedDevice } from "./baileys";
import { sendViaCloud } from "./cloud";
import { ensureLinkedDevice } from "./link";
import { getCloudSecrets, getWaSettings, toWaDigits } from "./settings";

/**
 * The WhatsApp message a customer gets right after sending a pre-order, from the store's linked WhatsApp
 * (Admin, WhatsApp chat). Staff choose one of three templates (and can reword them) in Admin, Sales & Orders,
 * Pre-orders. Placeholders: {name} {ref} {product} {qty} {store}.
 *
 * Notes: with QR linking, messaging customers who never wrote to the number first adds to the risk of WhatsApp
 * restricting it. With the Cloud API, WhatsApp only delivers free-form text within 24 hours of the customer's last
 * message to the business; otherwise Meta requires an approved template, so such sends fail and are marked FAILED.
 */
const KEY = "preorder-whatsapp";

export const DEFAULT_TEMPLATES: [string, string, string] = [
  "Hi {name}, thank you for your pre-order at {store}!\n\nReference: {ref}\nProduct: {product}\nQuantity: {qty}\n\nWe will let you know as soon as it is in stock and confirm the payment with you here. Reply to this message if you have any questions.",
  "{store}: pre-order {ref} received for {qty} x {product}. We will contact you on WhatsApp to confirm the payment and delivery. Thank you, {name}!",
  "Dear {name},\n\nWe have received your pre-order {ref} for {qty} x {product}.\n\nNo payment has been taken yet. Our team will contact you to confirm the price, the payment method (cash on delivery or bank transfer) and the expected delivery date.\n\nThank you for shopping with {store}.",
];
export const TEMPLATE_NAMES = ["Friendly", "Short", "Formal"] as const;

export interface PreorderMessageSettings {
  enabled: boolean;
  /** 0, 1 or 2: the template in use. */
  selected: number;
  templates: [string, string, string];
}

const g = globalThis as unknown as { __preorderMsg?: { at: number; value: PreorderMessageSettings } };

export async function getPreorderMessageSettings(): Promise<PreorderMessageSettings> {
  const cur = g.__preorderMsg;
  if (cur && Date.now() - cur.at < 10_000) return cur.value;
  const db = getDb();
  const row = db ? await db.storeSetting.findUnique({ where: { key: KEY } }).catch(() => null) : null;
  const raw = (row?.value ?? {}) as Partial<PreorderMessageSettings>;
  const t = Array.isArray(raw.templates) ? raw.templates : [];
  const value: PreorderMessageSettings = {
    enabled: raw.enabled !== false,
    selected: raw.selected === 1 || raw.selected === 2 ? raw.selected : 0,
    templates: [0, 1, 2].map((i) => (typeof t[i] === "string" && t[i].trim() ? t[i] : DEFAULT_TEMPLATES[i])) as [string, string, string],
  };
  g.__preorderMsg = { at: Date.now(), value };
  return value;
}

export const preorderMessageInput = z.object({
  enabled: z.boolean(),
  selected: z.number().int().min(0).max(2),
  templates: z.tuple([z.string().trim().min(10).max(1000), z.string().trim().min(10).max(1000), z.string().trim().min(10).max(1000)]),
});

export async function savePreorderMessageSettings(v: z.infer<typeof preorderMessageInput>, by: string) {
  const db = getDb();
  if (!db) return false;
  const value = JSON.parse(JSON.stringify(v));
  await db.storeSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedBy: by }, update: { value, updatedBy: by } });
  g.__preorderMsg = undefined;
  return true;
}

export function renderTemplate(t: string, vars: { name: string; ref: string; product: string; qty: number }) {
  const map: Record<string, string> = { name: vars.name, ref: vars.ref, product: vars.product, qty: String(vars.qty), store: siteConfig.name };
  return t.replace(/\{(name|ref|product|qty|store)\}/g, (_, k: string) => map[k]).slice(0, 1500);
}

/** What the staff WhatsApp chat gets for every new pre-order. */
export function staffAlertText(p: { ref: string; quantity: number; productName: string; sku: string | null; name: string; phone: string; city: string | null; note: string | null }) {
  return [
    `New pre-order ${p.ref}`,
    `${p.quantity} x ${p.productName}${p.sku ? ` (${p.sku})` : ""}`,
    `Customer: ${p.name}, ${p.phone}${p.city ? `, ${p.city}` : ""}`,
    p.note ? `Note: ${p.note}` : "",
    `${siteConfig.url}/admin/orders/preorders`,
  ].filter(Boolean).join("\n");
}

/** Tells the staff WhatsApp (the linked number's own chat, or the staff number) about a new pre-order. Never throws. */
async function alertStaff(text: string, wa: Awaited<ReturnType<typeof getWaSettings>>) {
  try {
    if (wa.mode === "qr") {
      await ensureLinkedDevice();
      const r = await sendViaLinkedDevice(text);
      if (!r.ok) console.error("[whatsapp] staff alert not sent:", r.error);
    } else if (wa.mode === "cloud" && wa.notifyTo) {
      const creds = await getCloudSecrets();
      const r = creds ? await sendViaCloud(creds, toWaDigits(wa.notifyTo), text) : { ok: false as const, error: "Cloud API not set up" };
      if (!r.ok) console.error("[whatsapp] staff alert not sent:", r.error);
    }
  } catch (e) {
    console.error("[whatsapp] staff alert failed:", e instanceof Error ? e.message : "unknown");
  }
}

/**
 * Tells the staff about a new pre-order and sends the chosen template to the customer, and records SENT / FAILED for the
 * customer's message on the pre-order. `alertStaff: false` is for a resend. Never throws.
 */
export async function sendPreorderMessage(preorderId: string, opts: { alertStaff?: boolean } = {}): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    const p = await db.preOrderRequest.findUnique({ where: { id: preorderId } });
    if (!p) return;
    const wa = await getWaSettings();
    if (wa.mode === "off") return; // nothing to send with: leave waStatus empty
    if (opts.alertStaff !== false) await alertStaff(staffAlertText(p), wa);
    const settings = await getPreorderMessageSettings();
    if (!settings.enabled) return; // the customer message is switched off
    const text = renderTemplate(settings.templates[settings.selected], { name: p.name, ref: p.ref, product: p.productName, qty: p.quantity });
    const to = toWaDigits(p.phone);
    let result: { ok: true; id: string } | { ok: false; error: string };
    if (wa.mode === "qr") {
      await ensureLinkedDevice();
      result = await sendToNumberViaLinkedDevice(to, text);
    } else {
      const creds = await getCloudSecrets();
      result = creds ? await sendViaCloud(creds, to, text) : { ok: false, error: "The WhatsApp Cloud API is not set up." };
    }
    await db.preOrderRequest.update({ where: { id: p.id }, data: result.ok ? { waStatus: "SENT", waError: null } : { waStatus: "FAILED", waError: result.error.slice(0, 200) } });
  } catch {
    await db.preOrderRequest.update({ where: { id: preorderId }, data: { waStatus: "FAILED", waError: "Sending failed." } }).catch(() => undefined);
  }
}
