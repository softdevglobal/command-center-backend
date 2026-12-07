import assert from "node:assert/strict";
import test from "node:test";
import { salesConfig } from "../src/modules/sales/config.js";
import { reminderMail, zeptoReminderMailer } from "../src/modules/sales/reminder-mail.js";

test("reminder email settings are off unless enabled, and keep only valid addresses and an HTTPS link", () => {
  assert.deepEqual(salesConfig({ AI_SALES_REMINDER_EMAILS: "sales@example.test" }).reminderEmails, []);
  const config = salesConfig({
    AI_SALES_REMINDER_EMAIL_ENABLED: "true",
    AI_SALES_REMINDER_EMAILS: "Sales@Example.test, sales@example.test, not-an-email, a@b, x@example.test\nBcc: y@example.test",
    AI_SALES_TRADE_SALES_URL: "https://trade.example.test/dashboard/sales",
  });
  assert.deepEqual(config.reminderEmails, ["sales@example.test"]);
  assert.equal(config.tradeSalesUrl, "https://trade.example.test/dashboard/sales");
  assert.equal(salesConfig({ AI_SALES_TRADE_SALES_URL: "http://trade.example.test/sales" }).tradeSalesUrl, null);
  assert.equal(salesConfig({ AI_SALES_TRADE_SALES_URL: "https://user:pass@trade.example.test/sales" }).tradeSalesUrl, null);
  assert.equal(salesConfig({ AI_SALES_TRADE_SALES_URL: "javascript:alert(1)" }).tradeSalesUrl, null);
  const many = Array.from({ length: 15 }, (_, index) => `sales${index}@example.test`).join(",");
  assert.equal(salesConfig({ AI_SALES_REMINDER_EMAIL_ENABLED: "true", AI_SALES_REMINDER_EMAILS: many }).reminderEmails.length, 10);
});

test("the reminder email escapes the business name and falls back to UTC for a bad time zone", () => {
  const mail = reminderMail({
    to: ["sales@example.test"], businessName: "<b>Bad & Co</b>", taskType: "unknown", dueAt: "2026-12-08T00:00:00.000Z", timezone: "Not/AZone", salesUrl: null,
  });
  assert.match(mail.html, /&lt;b&gt;Bad &amp; Co&lt;\/b&gt;/);
  assert.doesNotMatch(mail.html, /<b>Bad/);
  assert.match(mail.text, /^Follow-up for <b>Bad & Co<\/b> is due 2026-12-08T00:00:00\.000Z \(UTC\)\./);
  assert.match(mail.text, /Open Sales in Trade to see it\./);
  assert.equal(reminderMail({ ...{ to: [], taskType: "follow_up", dueAt: "2026-12-08T00:00:00.000Z", timezone: "UTC", salesUrl: null }, businessName: " \n " }).subject, "Sales follow-up due: a lead");
});

test("the ZeptoMail sender needs a token and HTTPS, never throws, and sends no contact details of its own", async () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  try {
    delete process.env.ZEPTOMAIL_SYSTEM_TOKEN;
    delete process.env.ZEPTOMAIL_TOKEN;
    const mail = reminderMail({ to: ["sales@example.test"], businessName: "Test Plumbing", taskType: "follow_up", dueAt: "2026-12-08T00:00:00.000Z", timezone: "UTC", salesUrl: null });
    assert.deepEqual(await zeptoReminderMailer(mail), { status: "not_configured" });

    process.env.ZEPTOMAIL_SYSTEM_TOKEN = "test-token-not-real";
    process.env.ZEPTOMAIL_URL = "http://mail.example.test/send";
    assert.deepEqual(await zeptoReminderMailer(mail), { status: "failed", code: "EMAIL_HTTPS_REQUIRED" });

    process.env.ZEPTOMAIL_URL = "https://mail.example.test/send";
    globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("{}", { status: 201 }); }) as typeof fetch;
    assert.deepEqual(await zeptoReminderMailer(mail), { status: "accepted" });
    const sent = JSON.parse(String(calls[0]!.init.body)) as { to: { email_address: { address: string } }[]; subject: string };
    assert.deepEqual(sent.to, [{ email_address: { address: "sales@example.test" } }]);
    assert.equal(sent.subject, "Sales follow-up due: Test Plumbing");
    assert.equal(calls[0]!.init.redirect, "error");

    globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
    assert.deepEqual(await zeptoReminderMailer(mail), { status: "failed", code: "EMAIL_HTTP_500" });
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    assert.deepEqual(await zeptoReminderMailer(mail), { status: "failed", code: "EMAIL_UNREACHABLE" });
  } finally {
    globalThis.fetch = realFetch;
    for (const key of ["ZEPTOMAIL_SYSTEM_TOKEN", "ZEPTOMAIL_TOKEN", "ZEPTOMAIL_URL"]) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});
