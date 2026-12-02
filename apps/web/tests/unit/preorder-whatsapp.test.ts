import { beforeEach, describe, expect, it, vi } from "vitest";

const pre = { id: "id1", ref: "PRE-ABC234", quantity: 2, productName: "UGREEN Cable", sku: "60116", name: "Nimal Perera", phone: "0771234567", city: "Colombo", note: "Black please", waStatus: null as string | null };
const wa = { mode: "qr" as "off" | "qr" | "cloud", notifyTo: "" };
const calls = { staff: [] as string[], customer: [] as { to: string; text: string }[], updates: [] as Record<string, unknown>[] };
const behave = { staffOk: true, customerOk: true, msgEnabled: true };

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    preOrderRequest: {
      findUnique: async () => pre,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        calls.updates.push(data);
        return pre;
      },
    },
    // the three message templates and the on/off switch live here
    storeSetting: { findUnique: async () => ({ value: { enabled: behave.msgEnabled, selected: 1 } }) },
  }),
}));
vi.mock("@/lib/whatsapp/settings", () => ({
  getWaSettings: async () => ({ ...wa, cloud: {}, encryption: true }),
  getCloudSecrets: async () => null,
  toWaDigits: (p: string) => {
    const d = p.replace(/\D/g, "");
    return d.startsWith("0") ? `94${d.slice(1)}` : d;
  },
}));
vi.mock("@/lib/whatsapp/link", () => ({ ensureLinkedDevice: async () => undefined }));
vi.mock("@/lib/whatsapp/cloud", () => ({ sendViaCloud: async () => ({ ok: false, error: "unused" }) }));
vi.mock("@/lib/whatsapp/baileys", () => ({
  sendViaLinkedDevice: async (text: string) => {
    calls.staff.push(text);
    return behave.staffOk ? { ok: true, id: "s1" } : { ok: false, error: "staff chat unavailable" };
  },
  sendToNumberViaLinkedDevice: async (to: string, text: string) => {
    calls.customer.push({ to, text });
    return behave.customerOk ? { ok: true, id: "c1" } : { ok: false, error: "number is not on WhatsApp" };
  },
}));

const { sendPreorderMessage, staffAlertText, renderTemplate } = await import("@/lib/whatsapp/preorder-message");

beforeEach(() => {
  (globalThis as { __preorderMsg?: unknown }).__preorderMsg = undefined; // the message settings are cached for a few seconds in the app
  wa.mode = "qr";
  calls.staff.length = 0;
  calls.customer.length = 0;
  calls.updates.length = 0;
  behave.staffOk = true;
  behave.customerOk = true;
  behave.msgEnabled = true;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("pre-order WhatsApp messages", () => {
  it("alerts the staff and confirms to the customer, recording SENT", async () => {
    await sendPreorderMessage("id1");
    expect(calls.staff).toHaveLength(1);
    expect(calls.staff[0]).toContain("New pre-order PRE-ABC234");
    expect(calls.staff[0]).toContain("2 x UGREEN Cable (60116)");
    expect(calls.staff[0]).toContain("Nimal Perera, 0771234567, Colombo");
    expect(calls.staff[0]).toContain("Note: Black please");
    expect(calls.customer).toHaveLength(1);
    expect(calls.customer[0].to).toBe("94771234567"); // local number turned into an international one
    expect(calls.customer[0].text).toContain("PRE-ABC234"); // the chosen (short) template, filled in
    expect(calls.customer[0].text).toContain("2 x UGREEN Cable");
    expect(calls.updates).toEqual([{ waStatus: "SENT", waError: null }]);
  });

  it("records FAILED with the reason when the customer's message cannot be sent, and still alerts the staff", async () => {
    behave.customerOk = false;
    await sendPreorderMessage("id1");
    expect(calls.staff).toHaveLength(1);
    expect(calls.updates).toEqual([{ waStatus: "FAILED", waError: "number is not on WhatsApp" }]);
  });

  it("does not let a failed staff alert stop the customer's confirmation", async () => {
    behave.staffOk = false;
    await expect(sendPreorderMessage("id1")).resolves.toBeUndefined();
    expect(calls.customer).toHaveLength(1);
    expect(calls.updates[0]).toMatchObject({ waStatus: "SENT" });
  });

  it("sends nothing when WhatsApp is switched off", async () => {
    wa.mode = "off";
    await sendPreorderMessage("id1");
    expect(calls.staff).toHaveLength(0);
    expect(calls.customer).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });

  it("a resend goes to the customer only (no second alert for the staff)", async () => {
    await sendPreorderMessage("id1", { alertStaff: false });
    expect(calls.staff).toHaveLength(0);
    expect(calls.customer).toHaveLength(1);
  });

  it("alerts the staff but not the customer when the customer message is switched off", async () => {
    behave.msgEnabled = false;
    await sendPreorderMessage("id1");
    expect(calls.staff).toHaveLength(1);
    expect(calls.customer).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });
});

describe("message text", () => {
  it("leaves out empty parts of the staff alert", () => {
    const t = staffAlertText({ ...pre, sku: null, city: null, note: null });
    expect(t).toContain("1 x".replace("1", "2") + " UGREEN Cable");
    expect(t).not.toContain("(null)");
    expect(t).not.toContain("Note:");
  });

  it("fills the template placeholders", () => {
    expect(renderTemplate("Hi {name}: {qty} x {product} ({ref}) at {store}", { name: "A", ref: "PRE-1", product: "Cable", qty: 3 })).toBe("Hi A: 3 x Cable (PRE-1) at VOLTA.LK");
  });
});
