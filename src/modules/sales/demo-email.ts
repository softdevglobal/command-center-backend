/**
 * The branded HTML for Tinara's demo-link email, in the same style as BMS Pro Trade's own emails (blue header with the
 * BMS Pro logo, a button, a footer). The message text stays the approved template; this only lays it out. The link in
 * the text becomes the button, and is repeated as plain text for inboxes that hide buttons.
 */
const BRAND = "BMS Pro Trade";
const ACCENT = "#0b53d6";
const HEADER_TO = "#0033a0";
const TEXT = "#1f2933";
const MUTED = "#64748b";
const BORDER = "#e6e9ef";
const SURFACE = "#eef1f6";
const FONT_SANS = "'Saira','Finlandica',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_DISPLAY = "'Bitter','Saira',Georgia,'Times New Roman',Times,serif";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

/** The first https link in the text, if any. */
export function firstHttpsLink(text: string): string | null {
  const match = text.match(/https:\/\/[^\s<>"']+/);
  return match ? match[0].replace(/[.,;:!?)]+$/, "") : null;
}

/**
 * The BMS Pro logo, served by the Trade site the demo link points to (Trade's own emails use the same file).
 * AI_SALES_EMAIL_LOGO_URL overrides it.
 */
export function demoEmailLogoUrl(link: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.AI_SALES_EMAIL_LOGO_URL?.trim();
  if (override && /^https:\/\//i.test(override)) return override;
  if (!link) return null;
  try { return `${new URL(link).origin}/bms_pro_blue.jpeg`; } catch { return null; }
}

export function renderDemoLinkEmail(text: string, env: NodeJS.ProcessEnv = process.env): string {
  const link = firstHttpsLink(text);
  const logo = demoEmailLogoUrl(link, env);
  // The sentence that introduced the link reads oddly with the link taken out, so the button carries it instead.
  const body = (link ? text.replace(link, "").replace(/:\s+/, ". ").replace(/\s{2,}/g, " ") : text).trim();
  const paragraphs = body.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean)
    .map(sentence => `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;color:${MUTED};font-family:${FONT_SANS};">${escapeHtml(sentence)}</p>`).join("");
  const logoBlock = logo
    ? `<img src="${escapeHtml(logo)}" alt="${BRAND}" width="160" style="display:block;max-width:160px;width:160px;height:auto;margin:0 0 14px;border:0;" />`
    : "";
  const button = link
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 0;"><tr><td>
        <a href="${escapeHtml(link)}" target="_blank" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:700;color:#ffffff;background:${ACCENT};text-decoration:none;border-radius:10px;font-family:${FONT_SANS};">Open the demo</a>
      </td></tr></table>
      <p style="margin:18px 0 0;font-size:12px;line-height:1.6;color:${MUTED};font-family:${FONT_SANS};">If the button does not work, copy this link into your browser:<br /><a href="${escapeHtml(link)}" style="color:${ACCENT};word-break:break-all;">${escapeHtml(link)}</a></p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>Your BMS Pro Trade demo</title>
  </head>
  <body style="margin:0;padding:0;background:${SURFACE};font-family:${FONT_SANS};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your BMS Pro Trade desktop demo is ready to open.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SURFACE};padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid ${BORDER};">
            <tr>
              <td style="background:${ACCENT};background:linear-gradient(135deg,${ACCENT},${HEADER_TO});padding:26px 30px;">
                ${logoBlock}
                <p style="margin:0;font-size:17px;line-height:1.25;font-weight:800;letter-spacing:0.04em;color:#ffffff;font-family:${FONT_DISPLAY};">${BRAND}</p>
                <p style="margin:6px 0 0;font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.78);font-family:${FONT_SANS};">Desktop demo</p>
              </td>
            </tr>
            <tr>
              <td style="padding:30px;">
                <h1 style="margin:0 0 16px;font-size:21px;line-height:1.25;color:${TEXT};font-weight:700;font-family:${FONT_DISPLAY};">Your BMS Pro Trade demo</h1>
                ${paragraphs}
                ${button}
                <p style="margin:18px 0 0;font-size:12px;line-height:1.6;color:${MUTED};font-family:${FONT_SANS};">Open it on a computer for the best experience.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 30px;border-top:1px solid ${BORDER};background:#fbfcfe;">
                <p style="margin:0;font-size:12px;color:${MUTED};font-family:${FONT_SANS};">${BRAND}</p>
                <p style="margin:6px 0 0;font-size:11px;color:#9aa5b5;font-family:${FONT_SANS};">You are receiving this because you asked for the demo link on a call with us.</p>
              </td>
            </tr>
          </table>
          <p style="margin:16px 0 0;font-size:11px;color:#9aa5b5;font-family:${FONT_SANS};">© ${new Date().getFullYear()} ${BRAND}. All rights reserved.</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
