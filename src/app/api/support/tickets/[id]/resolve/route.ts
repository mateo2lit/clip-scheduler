import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendSupportTicketResolvedEmail } from "@/lib/email";

export const runtime = "nodejs";

const BASE_STYLE = `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#050505;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;}.card{max-width:460px;width:100%;padding:32px;border-radius:16px;background:#0b0b10;text-align:center;}h1{margin:0 0 12px;font-size:22px;}p{margin:0;color:#94a3b8;font-size:15px;line-height:1.6;}`;

// The address carries the admin secret, so the page is neither stored nor named to other sites.
const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `title` and `body` are HTML: escape anything that came from a person. */
function htmlResponse(status: number, title: string, body: string, accentColor = "rgba(255,255,255,0.1)") {
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${BASE_STYLE}.card{border:1px solid ${accentColor};}</style></head><body><div class="card"><h1>${title}</h1>${body}</div></body></html>`,
    { status, headers: HTML_HEADERS }
  );
}

/** The ticket behind a link, or the page to show instead. */
async function openTicket(req: Request, id: string) {
  const secret = new URL(req.url).searchParams.get("secret");
  if (!process.env.SUPPORT_ADMIN_SECRET || secret !== process.env.SUPPORT_ADMIN_SECRET) {
    return { page: htmlResponse(403, "Unauthorized", "<p>Invalid or missing secret.</p>", "rgba(248,113,113,0.25)") };
  }

  const { data: ticket, error } = await supabaseAdmin
    .from("support_tickets")
    .select("id, email, subject, status")
    .eq("id", id)
    .single();

  if (error || !ticket) return { page: htmlResponse(404, "Not Found", "<p>Ticket not found.</p>") };
  if (ticket.status === "resolved") {
    return {
      page: htmlResponse(200, "Already Resolved", "<p>This ticket was already marked as resolved.</p>", "rgba(52,211,153,0.2)"),
    };
  }
  return { ticket };
}

// Older ticket emails link here. Mail scanners and link previews open links by themselves, so
// opening one only shows a button; the ticket changes when the button is pressed.
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { ticket, page } = await openTicket(req, params.id);
  if (!ticket) return page;

  return htmlResponse(
    200,
    "Resolve this ticket?",
    `<p>Subject: ${escapeHtml(ticket.subject)}<br/><br/>${escapeHtml(ticket.email)} will get an email saying it is resolved.</p>
    <form method="post" style="margin-top:20px"><button type="submit" style="padding:10px 18px;border:0;border-radius:8px;background:#10b981;color:#04130d;font-size:15px;font-weight:600;cursor:pointer;">Mark as resolved</button></form>`
  );
}

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { ticket, page } = await openTicket(req, params.id);
  if (!ticket) return page;

  const message = new URL(req.url).searchParams.get("message");
  const { error: updateError } = await supabaseAdmin
    .from("support_tickets")
    .update({
      status: "resolved",
      reply_message: message,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.id);

  if (updateError) {
    return htmlResponse(500, "Error", `<p>Failed to update ticket: ${escapeHtml(updateError.message)}</p>`, "rgba(248,113,113,0.25)");
  }

  // Wait for it: work left over after the answer may never run.
  await sendSupportTicketResolvedEmail(ticket.email, ticket.subject, message).catch(() => {});

  return htmlResponse(
    200,
    "Ticket resolved",
    `<p>Subject: ${escapeHtml(ticket.subject)}<br/><br/>User notified at ${escapeHtml(ticket.email)}</p>`,
    "rgba(52,211,153,0.2)"
  );
}
