import { Resend } from "resend";

function resolveApiKey() {
  const dedicated = process.env.RESEND_API_KEY?.trim();
  if (dedicated) return dedicated;

  // รองรับกรณีใส่ API key ไว้ใน RESEND_FROM_EMAIL_TAK โดยผิดพลาด
  const fromVar = process.env.RESEND_FROM_EMAIL_TAK?.trim();
  if (fromVar?.startsWith("re_")) return fromVar;

  return null;
}

function getResendClient() {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    return null;
  }
  return new Resend(apiKey);
}

function getFromAddress() {
  const fromVar =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    process.env.RESEND_FROM_EMAIL_TAK?.trim();

  if (fromVar && !fromVar.startsWith("re_")) {
    return fromVar;
  }

  return "TAK Drug Management <noreply@taktak.website>";
}

export async function sendRegistrationPendingEmail(params: {
  to: string;
  username: string;
  name?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const resend = getResendClient();
  if (!resend) {
    console.warn("RESEND_API_KEY is not set; skip registration email");
    return { ok: false, error: "RESEND_API_KEY is not configured" };
  }

  const displayName = params.name?.trim() || params.username;
  const { error } = await resend.emails.send({
    from: getFromAddress(),
    to: params.to,
    subject: "ลงทะเบียนสำเร็จ — รอการอนุมัติ | TAK Drug Management",
    html: `
      <div style="font-family: 'Sarabun', Arial, sans-serif; line-height: 1.6; color: #0f172a;">
        <h2 style="color: #1d4ed8; margin-bottom: 8px;">TAK Drug Management</h2>
        <p>สวัสดีคุณ ${escapeHtml(displayName)},</p>
        <p>ระบบได้รับคำขอสมัครสมาชิกของคุณแล้ว</p>
        <ul>
          <li><strong>User Name:</strong> ${escapeHtml(params.username)}</li>
          <li><strong>อีเมล:</strong> ${escapeHtml(params.to)}</li>
        </ul>
        <p>บัญชีของคุณกำลังรอการอนุมัติจากผู้ดูแลระบบ เมื่ออนุมัติแล้วจึงจะสามารถเข้าสู่ระบบได้</p>
        <p style="color:#64748b; font-size: 13px; margin-top: 24px;">อีเมลฉบับนี้ส่งอัตโนมัติจากระบบ TAK Drug Management</p>
      </div>
    `,
  });

  if (error) {
    console.error("Resend registration email error:", error);
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
