import type { Metadata } from "next";
import { PreorderMessageSettings } from "@/components/admin/preorder-message-settings";
import { PageHeader, Panel } from "@/components/admin/ui";
import { WhatsAppConnection } from "@/components/admin/whatsapp-connection";
import { adminGate } from "@/lib/admin/gate";
import { getWaSettings } from "@/lib/whatsapp/settings";

export const metadata: Metadata = { title: "WhatsApp" };
export const dynamic = "force-dynamic";

/** Admin: link the store's WhatsApp (QR) and choose the message customers get when they send a pre-order. */
export default async function WhatsAppPage() {
  const denied = await adminGate("/admin/whatsapp");
  if (denied) return denied;
  const wa = await getWaSettings().catch(() => null);
  return (
    <>
      <PageHeader title="WhatsApp" subtitle="Link the store's WhatsApp number. Staff get a WhatsApp message for every new pre-order, and customers get a confirmation." />
      <Panel title="Connection" className="mb-5">
        <WhatsAppConnection />
      </Panel>
      <Panel title="Pre-order message to the customer (WhatsApp)" className="mb-5" id="preorder-message">
        <PreorderMessageSettings chatMode={wa?.mode ?? "off"} />
      </Panel>
    </>
  );
}
