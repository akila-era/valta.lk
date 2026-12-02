import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ErpProduct } from "@/lib/erp/types";

const settings = { currency: "LKR", deliveryCharge: 350, paymentMethods: { COD: true, ONLINE: true } };
const state = { koko: 3, payzy: true, products: new Map<string, ErpProduct>(), offers: [] as { productId: string }[] };

vi.mock("@/lib/erp/settings", () => ({ getSettings: async () => settings }));
vi.mock("@/lib/payments/koko-public", () => ({ getKokoInstallmentParts: async () => state.koko }));
vi.mock("@/lib/payments/payzy-public", () => ({ isPayzyAdvertised: async () => state.payzy }));
vi.mock("@/lib/erp/catalogue", () => ({ getSnapshot: async () => ({ products: state.products }) }));
vi.mock("@/lib/accessories/load", () => ({ offersForSources: async () => state.offers }));
vi.mock("@/lib/db", () => ({ getDb: () => null }));
vi.mock("@/lib/info-pages", () => ({
  pageDef: (slug: string) => (["shipping-policy", "returns-policy", "warranty", "about", "faq", "terms", "privacy-policy"].includes(slug) ? { slug } : undefined),
  getInfoPage: async (slug: string) => ({ content: { title: slug, intro: `Intro of ${slug}.`, sections: [{ heading: "Details", body: "We deliver in **2-4 days**. See [Track order](/track-order).\n- Island-wide" }] }, custom: false }),
}));
vi.mock("@/lib/orders/public", () => ({
  loadOrderView: async (_db: unknown, ref: string) => {
    if (ref === "VLK-261125-ABCDEFGHJK") throw new Error("not found");
    return {
      order: {
        ref, status: "DISPATCHED", currency: "LKR", paymentMethod: "COD", codCollected: false, deliveryCharge: 350, total: 1650, createdAt: "2026-11-25T10:00:00Z", cancellable: false, carrier: "Pronto", trackingNumber: "T123",
        lines: [{ name: "USB cable", variantLabel: "1m", quantity: 2, unitPrice: 650 }],
        // fields that must never reach the assistant
        customerPhone: "+94770000000", address: "1 Secret Road",
      },
      local: null, stale: false,
    };
  },
}));

const { productDetails, storeInfo, relatedProducts, trackOrder } = await import("@/lib/ai/shop-knowledge");

const product = (id: string, name: string, price: number, extra: Partial<ErpProduct> = {}): ErpProduct =>
  ({ id, slug: id, name, description: "", brand: "UGREEN", category: { slug: "cables", name: "Cables" }, subCategory: null, images: [], price, salePrice: null, specs: {}, variants: [], hasVariants: false, available: true, purchasableQuantity: 5, publishedAt: null, updatedAt: "2026-01-01", ...extra }) as ErpProduct;

beforeEach(() => {
  state.koko = 3;
  state.payzy = true;
  state.offers = [];
  state.products = new Map();
});

describe("AI knowledge: product details", () => {
  it("gives plain-text description, merged specs and features from the website content", () => {
    const p = product("p1", "ERP NAME", 1300, {
      specs: { Length: "1 m", Warranty: "12 months" },
      content: {
        displayTitle: "UGREEN Fast Cable", shortDescription: "A short cable.", descriptionHtml: "<p>Fast <strong>3A</strong> charging.</p><ul><li>Durable</li></ul>",
        features: [{ title: "QC3.0", description: "", icon: "check" }], specs: [{ group: "G", name: "Current", value: "3", unit: "A" }],
        warranty: { duration: "", description: "", terms: "", provider: "", notes: "" },
      } as unknown as ErpProduct["content"],
    });
    const d = productDetails(p);
    expect(d.name).toBe("UGREEN Fast Cable");
    expect(d.description).toBe("Fast 3A charging. Durable");
    expect(d.features).toEqual(["QC3.0"]);
    expect(d.specs).toEqual({ Current: "3 A", Length: "1 m", Warranty: "12 months" });
    expect(d.warranty).toBe("12 months");
    expect(d.priceLkr).toBe(1300);
  });
});

describe("AI knowledge: store info", () => {
  it("lists only the payment methods checkout really offers", async () => {
    const r = (await storeInfo("payments")) as { paymentMethods: string[]; deliveryChargeLkr: number };
    expect(r.paymentMethods).toEqual(["Cash on delivery", "Koko: pay in 3 instalments", "Payzy: pay in 4 monthly instalments"]);
    expect(r.deliveryChargeLkr).toBe(350);
    state.koko = 0;
    state.payzy = false;
    expect(((await storeInfo("payments")) as { paymentMethods: string[] }).paymentMethods).toEqual(["Cash on delivery"]);
  });

  it("answers delivery from the info page as plain text, with the live delivery charge", async () => {
    const r = (await storeInfo("delivery")) as { text: string; deliveryChargeLkr: number };
    expect(r.text).toContain("We deliver in 2-4 days. See Track order.");
    expect(r.text).not.toContain("**");
    expect(r.deliveryChargeLkr).toBe(350);
  });

  it("does not talk about a warranty page that is hidden on the site, and rejects unknown topics", async () => {
    expect(await storeInfo("warranty")).toMatchObject({ note: expect.stringContaining("not published") });
    expect(await storeInfo("lottery")).toHaveProperty("error");
  });
});

describe("AI knowledge: suggestions", () => {
  it("suggests the accessories the store linked, in stock only", async () => {
    state.products = new Map([["a", product("a", "Cable", 500)], ["b", product("b", "Case", 900, { available: false })]]);
    state.offers = [{ productId: "a" }, { productId: "b" }, { productId: "a" }];
    expect((await relatedProducts(product("src", "Charger", 3000), "accessories")).map((p) => p.id)).toEqual(["a"]);
  });

  it("suggests in-stock alternatives from the same category, closest price first", async () => {
    state.products = new Map([
      ["cheap", product("cheap", "Cheap", 1600)], ["close", product("close", "Close", 2900)], ["far", product("far", "Far", 20000)],
      ["gone", product("gone", "Out of stock", 3000, { available: false })], ["other", product("other", "Other category", 3000, { category: { slug: "phones", name: "Phones" } })],
      ["self", product("self", "Self", 3000)],
    ]);
    expect((await relatedProducts(product("self", "Self", 3000), "alternatives")).map((p) => p.id)).toEqual(["close", "cheap"]);
  });
});

describe("AI knowledge: order tracking", () => {
  it("returns the public order facts only (no phone or address)", async () => {
    const r = (await trackOrder("vlk-261125-vxjna5mqts")) as Record<string, unknown>;
    expect(r).toMatchObject({ reference: "VLK-261125-VXJNA5MQTS", status: "DISPATCHED", carrier: "Pronto", trackingNumber: "T123", totalLkr: 1650 });
    expect(r.items).toEqual([{ name: "USB cable", option: "1m", quantity: 2 }]);
    expect(JSON.stringify(r)).not.toMatch(/Secret Road|\+94770000000/);
  });

  it("does not look up something that is not an order reference, and reports an unknown order calmly", async () => {
    expect(await trackOrder("hello")).toHaveProperty("error");
    expect(await trackOrder("VLK-261125-ABCDEFGHJK")).toMatchObject({ error: expect.stringContaining("No order was found") });
  });
});
