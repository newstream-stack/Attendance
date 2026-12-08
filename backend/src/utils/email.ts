import { Resend } from 'resend';
import { env } from '../config/env';

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendEmail(payload: {
  to: string;
  subject: string;
  html: string;
  cc?: string[];
}): Promise<void> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY 未設定，略過寄信：${payload.subject} -> ${payload.to}`);
    return;
  }
  const { error } = await resend.emails.send({
    from: env.SMTP_FROM,
    to: payload.to,
    ...(payload.cc && payload.cc.length > 0 ? { cc: payload.cc } : {}),
    subject: payload.subject,
    html: payload.html,
  });
  if (error) {
    console.error(`[email] Resend 發送失敗 (${payload.subject} -> ${payload.to}):`, error);
    throw new Error(`Email delivery failed: ${error.message}`);
  }
}

export async function sendWelcomeEmail(to: string, fullName: string, tempPassword: string): Promise<void> {
  const safeName = escapeHtml(fullName);
  const safeTo = escapeHtml(to);
  const safePwd = escapeHtml(tempPassword);
  await sendEmail({
    to,
    subject: '歡迎加入出缺勤系統',
    html: `
      <p>${safeName} 您好，</p>
      <p>管理員已為您建立帳號，請使用以下資訊登入系統並立即修改密碼：</p>
      <p><strong>Email：</strong>${safeTo}</p>
      <p><strong>臨時密碼：</strong>${safePwd}</p>
      <p><a href="${env.FRONTEND_URL}/login">點此登入系統</a></p>
    `,
  });
}

export async function sendProxyRequestEmail(
  to: string, proxyName: string, applicantName: string, leaveTypeName: string, startDate: string, endDate: string,
): Promise<void> {
  const url = `${env.FRONTEND_URL}/leave/proxy-review`;
  await sendEmail({
    to,
    subject: `【代理人確認】${applicantName} 的請假申請`,
    html: `
      <p>${escapeHtml(proxyName)} 您好，</p>
      <p>${escapeHtml(applicantName)} 提交了一份請假申請，並指定您為代理人，請進入系統確認您是否同意代理：</p>
      <ul>
        <li><strong>假別：</strong>${escapeHtml(leaveTypeName)}</li>
        <li><strong>期間：</strong>${escapeHtml(startDate)} ～ ${escapeHtml(endDate)}</li>
      </ul>
      <p><a href="${url}">點此進入系統確認</a></p>
      <p>若您不同意代理，請假申請將不會生效。</p>
    `,
  });
}

export async function sendProxyRejectionEmail(
  to: string, applicantName: string, proxyName: string,
): Promise<void> {
  await sendEmail({
    to,
    subject: '您的請假申請已被代理人拒絕',
    html: `
      <p>${escapeHtml(applicantName)} 您好，</p>
      <p>您的請假申請已被代理人 <strong>${escapeHtml(proxyName)}</strong> 拒絕，因此請假申請不會生效。</p>
      <p>如有疑問，請聯繫代理人或重新提交申請。</p>
      <p><a href="${env.FRONTEND_URL}/leave/history">查看我的假期申請</a></p>
    `,
  });
}

export async function sendLeaveApprovalRequestEmail(
  to: string, approverName: string, applicantName: string,
  leaveTypeName: string, startDate: string, endDate: string, reason?: string | null,
  cc?: string[],
): Promise<void> {
  const url = `${env.FRONTEND_URL}/leave/approvals`;
  await sendEmail({
    to,
    cc,
    subject: `【請假審核】${applicantName} 提出請假申請`,
    html: `
      <p>${escapeHtml(approverName)} 您好，</p>
      <p>${escapeHtml(applicantName)} 提交了一份請假申請，請進入系統進行審核：</p>
      <ul>
        <li><strong>假別：</strong>${escapeHtml(leaveTypeName)}</li>
        <li><strong>期間：</strong>${escapeHtml(startDate)} ～ ${escapeHtml(endDate)}</li>
        ${reason ? `<li><strong>原因：</strong>${escapeHtml(reason)}</li>` : ''}
      </ul>
      <p><a href="${url}">點此進入系統審核</a></p>
    `,
  });
}

export async function sendOvertimeApprovalRequestEmail(
  to: string, approverName: string, applicantName: string,
  workDate: string, startTime: string, endTime: string, reason?: string | null,
  cc?: string[],
): Promise<void> {
  const url = `${env.FRONTEND_URL}/overtime/approvals`;
  await sendEmail({
    to,
    cc,
    subject: `【加班審核】${applicantName} 提出加班申請`,
    html: `
      <p>${escapeHtml(approverName)} 您好，</p>
      <p>${escapeHtml(applicantName)} 提交了一份加班申請，請進入系統進行審核：</p>
      <ul>
        <li><strong>日期：</strong>${escapeHtml(workDate)}</li>
        <li><strong>時間：</strong>${escapeHtml(startTime)} ～ ${escapeHtml(endTime)}</li>
        ${reason ? `<li><strong>原因：</strong>${escapeHtml(reason)}</li>` : ''}
      </ul>
      <p><a href="${url}">點此進入系統審核</a></p>
    `,
  });
}

export async function sendMakeupPunchApprovalRequestEmail(
  to: string, approverName: string, applicantName: string,
  workDate: string, punchType: 'clock_in' | 'clock_out', requestedTime: string, reason?: string | null,
  cc?: string[],
): Promise<void> {
  const url = `${env.FRONTEND_URL}/admin/makeup-punch/review`;
  const punchLabel = punchType === 'clock_in' ? '上班打卡' : '下班打卡';
  await sendEmail({
    to,
    cc,
    subject: `【補打卡審核】${applicantName} 提出補打卡申請`,
    html: `
      <p>${escapeHtml(approverName)} 您好，</p>
      <p>${escapeHtml(applicantName)} 提交了一份補打卡申請，請進入系統進行審核：</p>
      <ul>
        <li><strong>日期：</strong>${escapeHtml(workDate)}</li>
        <li><strong>類型：</strong>${punchLabel}</li>
        <li><strong>申請時間：</strong>${escapeHtml(requestedTime)}</li>
        ${reason ? `<li><strong>說明：</strong>${escapeHtml(reason)}</li>` : ''}
      </ul>
      <p><a href="${url}">點此進入系統審核</a></p>
    `,
  });
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  // Put reset token in URL fragment so it is never sent to server/proxy access logs or Referer headers
  const resetUrl = `${env.FRONTEND_URL}/reset-password#token=${encodeURIComponent(token)}`;

  await sendEmail({
    to,
    subject: '密碼重設通知',
    html: `
      <p>您好，</p>
      <p>我們收到了您的密碼重設請求。請點擊以下連結重設密碼（連結將在 1 小時後失效）：</p>
      <p><a href="${resetUrl}">${escapeHtml(resetUrl)}</a></p>
      <p>若您未申請重設密碼，請忽略此郵件。</p>
    `,
  });
}
