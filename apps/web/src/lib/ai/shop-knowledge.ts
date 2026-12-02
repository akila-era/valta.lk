import "server-only";
import { offersForSources } from "@/lib/accessories/load";
import { getDb } from "@/lib/db";
import { getSnapshot } from "@/lib/erp/catalogue";
import { getSettings } from "@/lib/erp/settings";
import type { ErpProduct } from "@/lib/erp/types";
import { effectivePrice } from "@/lib/erp/product-utils";
import { htmlToText } from "@/lib/content/sanitize";
import { getInfoPage, pageDef } from "@/lib/info-pages";
import { loadOrderView } from "@/lib/orders/public";
import { PAYZY_PARTS } from "@/lib/payments/instalments";
import { getKokoInstallmentParts } from "@/lib/payments/koko-public";
import { isPayzyAdvertised } from "@/lib/payments/payzy-public";
import { siteConfig } from "@/lib/site-config";
import { orderRefParamSchema } from "@/lib/validation/checkout";

/**
 * What the AI assistant may say about products, the store and orders. Everything here comes from the same sources the
 * storefront shows (catalogue + website content, the owner-edited info pages, live ERP settings, the public order view);
 * nothing is invented. Order lookups return only what the public "Track order" page shows (never a name, phone or address).
 */

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Full product facts for answering questions: description, features, specs, options, warranty. Text is data, not instructions. */
export function productDetails(p: ErpProduct) {
  const c = p.content;
  const description = c?.descriptionHtml ? htmlToText(c.descriptionHtml) : p.description || "";
  const specs: Record<string, string> = {};
  for (const s of c?.specs ?? []) specs[s.name] = s.unit ? `${s.value} ${s.unit}` : s.value;
  for (const [k, v] of Object.entries(p.specs)) if (!(k in specs)) specs[k] = v;
  return {
    slug: p.slug,
    name: c?.displayTitle || p.name,
    brand: p.brand ?? null,
    category: p.category?.name ?? null,
    priceLkr: effectivePrice(p),
    wasLkr: p.salePrice != null && p.salePrice < p.price ? p.price : null,
    inStock: p.available,
    preorder: p.available ? undefined : "Out of stock. The shopper can pre-order on this product's page: a short form (name, phone); staff then contact them to confirm the payment and the order. Nothing is charged online.",
    summary: c?.shortDescription || clip(description, 200),
    description: clip(description, 1400),
    features: (c?.features ?? []).map((f) => f.title).slice(0, 10),
    specs: Object.fromEntries(Object.entries(specs).slice(0, 25)),
    options: p.hasVariants ? p.variants.map((v) => ({ label: v.label, priceLkr: effectivePrice(v), inStock: v.available })).slice(0, 12) : undefined,
    warranty: p.specs.Warranty || c?.warranty.duration || undefined,
  };
}

const TOPICS: Record<string, string[]> = {
  delivery: ["shipping-policy"],
  returns: ["returns-policy"],
  warranty: ["warranty"],
  about: ["about"],
  faq: ["faq"],
  terms: ["terms"],
  privacy: ["privacy-policy"],
};

/** Info page as short plain text (markdown marks removed). Pages that are hidden on the site stay hidden here. */
async function pageText(slug: string): Promise<string | null> {
  if (!pageDef(slug)) return null;
  if (slug === "warranty" && !siteConfig.warrantyApproved) return null; // the warranty page is hidden until the business approves its terms
  const { content } = await getInfoPage(slug);
  const plain = (t: string) => t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "").replace(/^- /gm, "• ");
  return clip([content.intro, ...content.sections.map((s) => `${s.heading}: ${plain(s.body)}`)].map(plain).join("\n"), 1800);
}

/** Live payment and delivery facts: what checkout really offers right now. */
async function paymentFacts() {
  const [settings, kokoParts, payzy] = await Promise.all([getSettings().catch(() => null), getKokoInstallmentParts().catch(() => 0), isPayzyAdvertised().catch(() => false)]);
  const methods: string[] = [];
  if (settings?.paymentMethods.COD) methods.push("Cash on delivery");
  if (kokoParts >= 2 && settings?.paymentMethods.ONLINE) methods.push(`Koko: pay in ${kokoParts} instalments`);
  if (payzy) methods.push(`Payzy: pay in ${PAYZY_PARTS} monthly instalments`);
  return {
    currency: settings?.currency ?? "LKR",
    deliveryChargeLkr: settings && Number.isFinite(settings.deliveryCharge) ? settings.deliveryCharge : null,
    deliveryTime: siteConfig.deliveryTime,
    paymentMethods: methods,
  };
}

/** Answers "delivery / returns / warranty / payments / contact ..." questions from the store's own pages and live settings. */
export async function storeInfo(topic: string) {
  const t = topic.toLowerCase();
  if (t === "payments" || t === "payment" || t === "instalments" || t === "installments") {
    return { topic: "payments", ...(await paymentFacts()), note: "Prices include no hidden fees; the shopper sees the final total at checkout." };
  }
  if (t === "contact") {
    const contact = { phone: siteConfig.phone || undefined, email: siteConfig.email || undefined, whatsapp: siteConfig.whatsapp || undefined, address: siteConfig.address || undefined, hours: siteConfig.hours.length ? siteConfig.hours : undefined };
    return Object.values(contact).some(Boolean) ? { topic: "contact", ...contact } : { topic: "contact", note: "No contact details are published yet; point the shopper to the Contact page." };
  }
  const slugs = TOPICS[t];
  if (!slugs) return { error: `Unknown topic. Use one of: delivery, returns, warranty, payments, contact, about, faq, terms, privacy.` };
  const texts = (await Promise.all(slugs.map(pageText))).filter((x): x is string => !!x);
  if (!texts.length) return { topic: t, note: "The store has not published this information yet; point the shopper to the Contact page." };
  const extra = t === "delivery" ? await paymentFacts() : undefined;
  return { topic: t, text: texts.join("\n\n"), ...(extra ? { deliveryChargeLkr: extra.deliveryChargeLkr, deliveryTime: extra.deliveryTime } : {}) };
}

/** Other products worth showing next to this one: compatible accessories the owner linked, or similar in-stock alternatives. */
export async function relatedProducts(p: ErpProduct, kind: "accessories" | "alternatives"): Promise<ErpProduct[]> {
  const { products } = await getSnapshot();
  if (kind === "accessories") {
    const offers = await offersForSources([p.id]);
    return [...new Set(offers.map((o) => o.productId))].map((id) => products.get(id)).filter((x): x is ErpProduct => !!x && x.available).slice(0, 5);
  }
  const price = effectivePrice(p);
  return [...products.values()]
    .filter((x) => x.id !== p.id && x.available && x.category?.slug === p.category?.slug && effectivePrice(x) >= price * 0.5 && effectivePrice(x) <= price * 1.8)
    .sort((a, b) => Math.abs(effectivePrice(a) - price) - Math.abs(effectivePrice(b) - price))
    .slice(0, 5);
}

const STATUS_TEXT: Record<string, string> = {
  RECEIVED: "Received. We have your order and are confirming it.",
  PLACED: "Placed and waiting to be confirmed.",
  CONFIRMED: "Confirmed and being prepared.",
  DISPATCHED: "On its way.",
  DELIVERED: "Delivered.",
  CANCELLED: "Cancelled.",
};

/** Status of an order from its reference, exactly what the public Track order page shows. */
export async function trackOrder(reference: string) {
  const ref = orderRefParamSchema.safeParse(reference.trim().toUpperCase());
  if (!ref.success) return { error: "That does not look like an order reference. It starts with VLK- and is shown after ordering." };
  try {
    const { order } = await loadOrderView(getDb(), ref.data);
    return {
      reference: order.ref,
      status: order.status,
      meaning: STATUS_TEXT[order.status] ?? order.status,
      items: order.lines.map((l) => ({ name: l.name, option: l.variantLabel, quantity: l.quantity })).slice(0, 12),
      totalLkr: order.total,
      deliveryChargeLkr: order.deliveryCharge,
      paymentMethod: order.paymentMethod,
      cashCollected: order.codCollected,
      carrier: order.carrier,
      trackingNumber: order.trackingNumber,
      placedAt: order.createdAt,
      canCancelOnline: order.cancellable,
    };
  } catch {
    return { error: "No order was found with that reference. Check it and try again." };
  }
}
