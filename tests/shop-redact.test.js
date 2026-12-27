import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs without Postgres: only the decision to delete or keep is under test.
const { webhook, prisma } = vi.hoisted(() => ({
  webhook: vi.fn(),
  prisma: new Proxy({ $transaction: vi.fn() }, {
    get: (target, name) => target[name] || { deleteMany: vi.fn() },
  }),
}));
vi.mock("../app/shopify.server", () => ({ authenticate: { webhook } }));
vi.mock("../app/db.server", () => ({ default: prisma }));
const { action } = await import("../app/routes/webhooks.compliance.jsx");

const installed = { graphql: async () => Response.json({ data: { currentAppInstallation: { id: "gid://shopify/AppInstallation/1" } } }) };
const failing = (err) => ({ graphql: async () => { throw err; } });
const redact = async (admin) => {
  webhook.mockResolvedValue({ topic: "SHOP_REDACT", shop: "redact-test.myshopify.com", payload: {}, admin });
  const res = await action({ request: new Request("https://app.test/webhooks/compliance", { method: "POST" }) });
  return { status: res.status, deleted: prisma.$transaction.mock.calls.length > 0 };
};

describe("shop/redact", () => {
  beforeEach(() => prisma.$transaction.mockClear());

  it("deletes the shop's data after an uninstall", async () => {
    expect(await redact(undefined)).toEqual({ status: 200, deleted: true });
  });

  it("deletes the data when a leftover token is rejected", async () => {
    expect(await redact(failing(new Response("", { status: 401 })))).toEqual({ status: 200, deleted: true });
  });

  it("keeps the data when the app was reinstalled", async () => {
    expect(await redact(installed)).toEqual({ status: 200, deleted: false });
  });

  it("keeps the data and asks for a retry when Shopify can't be reached", async () => {
    expect(await redact(failing(new Error("timeout")))).toEqual({ status: 500, deleted: false });
  });
});
