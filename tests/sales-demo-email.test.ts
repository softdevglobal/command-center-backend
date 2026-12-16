import assert from "node:assert/strict";
import test from "node:test";
import { renderDemoLinkEmail, demoEmailLogoUrl } from "../src/modules/sales/demo-email.js";

const link = "https://ai-staging.trade.bmspros.com.au/demo?t=sdl1.abc.def";
const text = `Here's the BMS Pro Trade desktop demo link we discussed: ${link} It opens the sample job we'll run together. No customer data or software connection is needed.`;

test("the demo email is branded: BMS Pro logo, the link as a button, and the link again as text", () => {
  const html = renderDemoLinkEmail(text, {});
  assert.match(html, /<img src="https:\/\/ai-staging\.trade\.bmspros\.com\.au\/bms_pro_blue\.jpeg"/);
  assert.match(html, new RegExp(`<a href="${link.replace(/[.?]/g, "\\$&")}"[^>]*>Open the demo</a>`));
  assert.match(html, /If the button does not work/);
  assert.match(html, /It opens the sample job we&#39;ll run together\./);
  assert.doesNotMatch(html, /discussed: https/);
});

test("the logo can be overridden, and a bad link never breaks the email", () => {
  assert.equal(demoEmailLogoUrl(link, { AI_SALES_EMAIL_LOGO_URL: "https://cdn.example/logo.png" }), "https://cdn.example/logo.png");
  assert.equal(demoEmailLogoUrl(null, {}), null);
  const html = renderDemoLinkEmail("No link here.", {});
  assert.doesNotMatch(html, /Open the demo|<img/);
  assert.match(html, /No link here\./);
});
