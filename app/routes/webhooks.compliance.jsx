import prisma from "../db.server";
import { webhookAction } from "../loyalty/webhook.server";

// Asks Shopify rather than trusting a stored session, which could be stale.
// Only a rejected token counts as uninstalled; other errors are rethrown so
// the webhook answers 500 and Shopify retries.
async function isInstalled(admin) {
  if (!admin) return false;
  try {
    const res = await admin.graphql("query ClubInstallation { currentAppInstallation { id } }");
    const { data } = await res.json();
    if (data?.currentAppInstallation?.id) return true;
    throw new Error("Could not check the app installation");
  } catch (err) {
    if (err instanceof Response && [401, 403].includes(err.status)) return false;
    throw err;
  }
}

// Mandatory privacy webhooks.
//  customers/data_request: the merchant can export a member from the admin
//    (Members > member > Export), so we only log the request.
//  customers/redact: delete the member and their history.
//  shop/redact: 48h after uninstall, delete everything for the shop.
//    Skipped if the app was reinstalled meanwhile, or the live club's data
//    would be wiped two days after a reinstall.
export const action = webhookAction(async ({ topic, shop, payload, admin }) => {
  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      console.log(`[club] data request for customer ${payload?.customer?.id} on ${shop}`);
      return;
    case "CUSTOMERS_REDACT": {
      const customerId = String(payload?.customer?.id || "");
      if (customerId) await prisma.member.deleteMany({ where: { shop, customerId } });
      return;
    }
    case "SHOP_REDACT": {
      if (await isInstalled(admin)) {
        console.log(`[club] shop/redact skipped, ${shop} has reinstalled`);
        return;
      }
      await prisma.$transaction([
        prisma.ledgerEntry.deleteMany({ where: { shop } }),
        prisma.redemption.deleteMany({ where: { shop } }),
        prisma.loyaltyOrder.deleteMany({ where: { shop } }),
        prisma.referral.deleteMany({ where: { shop } }),
        prisma.member.deleteMany({ where: { shop } }),
        prisma.reward.deleteMany({ where: { shop } }),
        prisma.tier.deleteMany({ where: { shop } }),
        prisma.jobRun.deleteMany({ where: { shop } }),
        prisma.programSettings.deleteMany({ where: { shop } }),
        prisma.session.deleteMany({ where: { shop } }),
      ]);
      return;
    }
    default:
      return;
  }
});
