import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pingKoko, type KokoConfig } from "@/lib/payments/koko";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const cfg = (baseUrl = "https://prodapi.paykoko.com"): KokoConfig => ({ baseUrl, merchantId: "m1", apiKey: "k1", pluginName: "customapi", pluginVersion: "1", privateKey, publicKey, appUrl: "https://volta.lk" });
const answer = (status: number, body: unknown): typeof fetch => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
const fail = (code: string) => ({ status: "CLIENT_ERROR", statusCode: 400, validationFailures: [{ field: "x", code }] });

describe("pingKoko (the admin's live check of the Koko setup)", () => {
  it("explains a plugin that Koko has not set up for the merchant", async () => {
    const r = await pingKoko(cfg(), answer(400, fail("OnlineOrderView.merchantPluginDetail.notExists")));
    expect(r).toMatchObject({ ok: false, code: "PLUGIN_MISSING" });
    expect(r.message).toContain('"customapi"');
    expect(r.message).toContain("Koko Production");
  });

  it("reports a Koko server fault (HTTP 500) as Koko's problem, naming the environment", async () => {
    const r = await pingKoko(cfg("https://qaapi.paykoko.com"), answer(500, { status: "SYSTEM_ERROR", statusCode: 500 }));
    expect(r).toMatchObject({ ok: false, code: "SERVER_ERROR" });
    expect(r.message).toContain("QA");
    expect(r.message).toContain("fault on Koko's side");
  });

  it("recognises a wrong API key, an unknown merchant id and a bad signature", async () => {
    expect((await pingKoko(cfg(), answer(400, fail("OnlineOrderView.merchant.apiKey.invalid")))).code).toBe("API_KEY");
    expect((await pingKoko(cfg(), answer(400, fail("corruptted entity ID")))).code).toBe("MERCHANT");
    expect((await pingKoko(cfg(), answer(400, fail("OnlineOrderView.signature.invalid")))).code).toBe("SIGNATURE");
    expect((await pingKoko(cfg(), answer(401, "")))).toMatchObject({ ok: false, code: "REJECTED" });
  });

  it("says OK when Koko gets past the merchant, plugin and key checks (an unknown order id is expected)", async () => {
    expect(await pingKoko(cfg(), answer(400, fail("OnlineOrderView.order.notExists")))).toMatchObject({ ok: true });
    expect(await pingKoko(cfg(), answer(200, { orderId: "x", status: "PENDING" }))).toMatchObject({ ok: true });
  });

  it("reports a network failure", async () => {
    const down = (async () => { throw new Error("offline"); }) as typeof fetch;
    expect(await pingKoko(cfg(), down)).toMatchObject({ ok: false, code: "UNREACHABLE" });
  });

  it("sends a signed orderView with a made-up order id and nothing else that could create an order", async () => {
    let seen: { url: string; body: URLSearchParams } | null = null;
    const spy = (async (url: string, init: { body: string }) => {
      seen = { url, body: new URLSearchParams(init.body) };
      return new Response("{}", { status: 400 });
    }) as unknown as typeof fetch;
    await pingKoko(cfg(), spy);
    expect(seen!.url).toBe("https://prodapi.paykoko.com/api/merchants/orderView");
    expect(seen!.body.get("_orderId")).toBe("VOLTA-CONNECTION-TEST");
    expect(seen!.body.get("signature")).toBeTruthy();
    expect(seen!.body.has("_amount")).toBe(false);
  });
});
