import { beforeEach, describe, expect, it, vi } from "vitest";

const created: Record<string, unknown>[] = [];
const state = { products: new Map<string, { id: string; name: string; slug: string; sku?: string; available: boolean }>(), db: true };

vi.mock("@/lib/erp/catalogue", () => ({ getErpSnapshot: async () => ({ products: state.products }) }));
vi.mock("@/lib/db", () => ({
  getDb: () =>
    state.db
      ? {
          preOrderRequest: {
            findUnique: async () => null,
            create: async ({ data }: { data: Record<string, unknown> }) => {
              created.push(data);
              return data;
            },
          },
        }
      : null,
}));
// WhatsApp sending has its own tests (preorder-whatsapp.test.ts); here we only check it is asked to send.
const sent: string[] = [];
vi.mock("@/lib/whatsapp/preorder-message", () => ({ sendPreorderMessage: async (id: string) => void sent.push(id) }));
// Rate limit and origin checks have their own tests; here the request goes straight to the handler.
vi.mock("@/lib/security/api", async (orig) => ({ ...(await orig<typeof import("@/lib/security/api")>()), guard: () => null }));

const { POST } = await import("@/app/api/store/preorders/route");

const post = (body: unknown) =>
  POST(new Request("https://volta.lk/api/store/preorders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const valid = { productId: "p1", name: "Nimal Perera", phone: "0771234567", quantity: 2, city: "Colombo", note: "Black please" };

beforeEach(() => {
  created.length = 0;
  sent.length = 0;
  state.db = true;
  state.products = new Map([
    ["p1", { id: "p1", name: "UGREEN Cable", slug: "ugreen-cable", sku: "60116", available: false }],
    ["p2", { id: "p2", name: "In Stock Charger", slug: "charger", available: true }],
  ]);
});

describe("pre-order requests", () => {
  it("stores a request for an out-of-stock product and returns a PRE- reference", async () => {
    const res = await post(valid);
    expect(res.status).toBe(201);
    const out = (await res.json()) as { ok: boolean; ref: string };
    expect(out.ref).toMatch(/^PRE-[A-HJ-NP-Z2-9]{6}$/);
    expect(created).toHaveLength(1);
    expect(sent).toHaveLength(1); // the WhatsApp alert / confirmation is triggered for this request
    expect(created[0]).toMatchObject({ ref: out.ref, erpItemId: "p1", productName: "UGREEN Cable", productSlug: "ugreen-cable", sku: "60116", quantity: 2, name: "Nimal Perera", phone: "0771234567", city: "Colombo", note: "Black please" });
  });

  it("refuses a product that is in stock (it goes through the normal checkout)", async () => {
    const res = await post({ ...valid, productId: "p2" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("IN_STOCK");
    expect(created).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("rejects a bad phone number, a missing name and an unknown product", async () => {
    expect((await post({ ...valid, phone: "abc" })).status).toBe(422);
    expect((await post({ ...valid, name: "" })).status).toBe(422);
    expect((await post({ ...valid, productId: "nope" })).status).toBe(404);
    expect(created).toHaveLength(0);
  });

  it("quietly ignores a bot that fills the hidden field", async () => {
    const res = await post({ ...valid, website: "http://spam.example" });
    expect(res.status).toBe(200);
    expect(created).toHaveLength(0);
  });

  it("says so when the website database is not configured", async () => {
    state.db = false;
    expect((await post(valid)).status).toBe(503);
  });
});
