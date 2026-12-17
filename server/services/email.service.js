/**
 * Email & Notification Service
 * จัดการการส่งอีเมลแจ้งเตือนผู้ดูแลระบบเพื่ออนุมัติคำขอเข้าใช้งานระบบ และส่งลิงก์รีเซ็ตรหัสผ่าน
 */

const fs = require('fs');
const path = require('path');
require('../config/env');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function resolveAdminEmail() {
    return String(process.env.ADMIN_EMAIL || process.env.SMTP_USER || '').trim();
}

function hasAnyMailProvider() {
    return Boolean(
        String(process.env.RESEND_API_KEY || '').trim() ||
        (String(process.env.SMTP_USER || '').trim() && String(process.env.SMTP_PASS || '').trim())
    );
}

function resolveBaseUrl(host, protocol = 'http') {
    const configured = String(process.env.PUBLIC_URL || process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    return `${protocol}://${host || 'localhost:3000'}`;
}

function dispatchRegistrationEmail({ userName, userEmail, userRole, approvalToken, host, protocol = 'http' }) {
    const baseUrl = resolveBaseUrl(host, protocol);
    const approveUrl = `${baseUrl}/api/auth/approve?token=${encodeURIComponent(approvalToken)}`;
    const rejectUrl = `${baseUrl}/api/auth/reject?token=${encodeURIComponent(approvalToken)}`;
    const adminEmail = resolveAdminEmail();

    // ในโหมดพัฒนาเท่านั้นที่บันทึกลิงก์ลงไฟล์ log เพื่อให้ทดสอบได้โดยไม่ต้องตั้งผู้ให้บริการอีเมล
    if (!IS_PRODUCTION) {
        const logEntry = `\n======================================================\nTIME: ${new Date().toISOString()}\nTO: ${adminEmail || 'admin'}\nSUBJECT: [MAM DESIGN AND SERVICE] คำขอเข้าใช้งานใหม่: ${userName} (${userRole})\nAPPROVE LINK: ${approveUrl}\nREJECT LINK: ${rejectUrl}\n======================================================\n`;
        const logPath = path.join(__dirname, '..', 'sent-emails.log');
        try {
            fs.appendFileSync(logPath, logEntry, 'utf8');
        } catch (_) {}
    }

    console.log(`[EMAIL DISPATCHED] Registration request from ${userName} (${userEmail}) -> Role: ${userRole}`);

    if (adminEmail && hasAnyMailProvider()) {
        const safeName = escapeHtml(userName);
        const safeEmail = escapeHtml(userEmail);
        const safeRole = escapeHtml(userRole);
        const { sendEmailDirect } = require('./email-queue.service');

        sendEmailDirect({
            to: adminEmail,
            subject: `[MAM DESIGN AND SERVICE] คำขออนุมัติบัญชีผู้ใช้งานใหม่: ${userName} (${userRole})`,
            html: `
                <div style="font-family: 'Prompt', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
                    <h2 style="color: #7D0A0A; margin-top: 0;">คำขอเข้าใช้งานระบบใหม่</h2>
                    <p>มีพนักงานลงทะเบียนขอเข้าใช้งานระบบ <strong>MAM DESIGN AND SERVICE</strong> รายละเอียดดังนี้:</p>
                    <ul style="line-height: 1.8;">
                        <li><strong>ชื่อ-นามสกุล:</strong> ${safeName}</li>
                        <li><strong>อีเมล:</strong> ${safeEmail}</li>
                        <li><strong>สิทธิ์ที่ขอ:</strong> ${safeRole}</li>
                    </ul>
                    <div style="margin-top: 24px;">
                        <a href="${approveUrl}" style="display: inline-block; padding: 10px 20px; background: #059669; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; margin-right: 10px;">อนุมัติสิทธิ์ทันที</a>
                        <a href="${rejectUrl}" style="display: inline-block; padding: 10px 20px; background: #dc2626; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600;">ปฏิเสธคำขอ</a>
                    </div>
                </div>
            `
        }).catch(err => console.error('Registration email notification error:', err.message));
        return { dispatched: true };
    }

    return { dispatched: false };
}

async function dispatchPasswordResetEmail({ userName, userEmail, resetToken, host, protocol = 'http', expiresMinutes = 60 }) {
    const baseUrl = resolveBaseUrl(host, protocol);
    const resetUrl = `${baseUrl}/auth/reset-password.html?token=${encodeURIComponent(resetToken)}`;

    if (!IS_PRODUCTION) {
        const logEntry = `\n======================================================\nTIME: ${new Date().toISOString()}\nTO: ${userEmail}\nSUBJECT: [MAM DESIGN AND SERVICE] ลิงก์ตั้งรหัสผ่านใหม่\nRESET LINK: ${resetUrl}\nEXPIRES IN: ${expiresMinutes} minutes\n======================================================\n`;
        const logPath = path.join(__dirname, '..', 'sent-emails.log');
        try {
            fs.appendFileSync(logPath, logEntry, 'utf8');
        } catch (_) {}
    }

    console.log(`[EMAIL DISPATCHED] Password reset requested for ${userEmail}`);

    if (hasAnyMailProvider()) {
        const safeName = escapeHtml(userName || userEmail);
        const { sendEmailDirect } = require('./email-queue.service');
        try {
            const result = await sendEmailDirect({
                to: userEmail,
                subject: '[MAM DESIGN AND SERVICE] คำขอตั้งรหัสผ่านใหม่ (Reset Password)',
                html: `
                    <div style="font-family: 'Prompt', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
                        <h2 style="color: #7D0A0A; margin-top: 0;">ตั้งรหัสผ่านใหม่</h2>
                        <p>เรียนคุณ <strong>${safeName}</strong>,</p>
                        <p>ระบบได้รับคำขอรีเซ็ตรหัสผ่านสำหรับบัญชีของคุณ กรุณาคลิกปุ่มด้านล่างเพื่อกำหนดรหัสผ่านใหม่ (ลิงก์มีอายุ ${expiresMinutes} นาที และใช้ได้เพียงครั้งเดียว):</p>
                        <div style="margin: 24px 0;">
                            <a href="${resetUrl}" style="display: inline-block; padding: 12px 24px; background: #7D0A0A; color: #fff; text-decoration: none; border-radius: 8px; font-weight: 600;">ตั้งรหัสผ่านใหม่</a>
                        </div>
                        <p style="font-size: 12.5px; color: #64748b;">หากคุณไม่ได้เป็นผู้ส่งคำขอนี้ สามารถเพิกเฉยอีเมลฉบับนี้ได้ รหัสผ่านเดิมของคุณจะไม่ถูกเปลี่ยนแปลง</p>
                    </div>
                `
            });
            return { dispatched: true, provider: result.provider };
        } catch (err) {
            console.error('Password reset email error:', err.message);
            return { dispatched: false, error: err.message };
        }
    }

    return { dispatched: false };
}

function getApproveSuccessHtml(user, roleText) {
    const safeName = escapeHtml(user?.name || '');
    const safeEmail = escapeHtml(user?.email || '');
    const safeRole = escapeHtml(roleText || '');

    return `
        <!DOCTYPE html>
        <html lang="th">
        <head>
          <meta charset="UTF-8">
          <title>อนุมัติสิทธิ์เรียบร้อย | MAM DESIGN AND SERVICE</title>
          <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Prompt:wght@400;500;600&display=swap" rel="stylesheet">
          <style>
            body { font-family: 'Prompt', 'Inter', sans-serif; background: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center; margin: 0; padding: 20px; }
            .card { background: #ffffff; max-width: 440px; width: 100%; border-radius: 18px; padding: 40px 32px; text-align: center; box-shadow: 0 12px 35px rgba(0,0,0,0.06); border: 1px solid #e2e8f0; }
            .icon { width: 64px; height: 64px; border-radius: 50%; background: #ecfdf5; color: #059669; display: inline-flex; align-items: center; justify-content: center; font-size: 32px; margin-bottom: 20px; border: 2px solid #a7f3d0; }
            h1 { font-size: 22px; color: #0f172a; margin: 0 0 10px; }
            p { color: #64748b; font-size: 14.5px; line-height: 1.6; margin: 0 0 20px; }
            .user-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin: 20px 0; text-align: left; font-size: 14px; line-height: 1.8; }
            .btn { display: inline-block; padding: 12px 28px; background: #7D0A0A; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="icon">✓</div>
            <h1>อนุมัติสิทธิ์เรียบร้อยแล้ว</h1>
            <p>ระบบได้เปิดการใช้งานให้กับผู้ใช้นี้เรียบร้อยแล้ว ผู้ใช้สามารถเข้าสู่ระบบได้ทันที</p>
            <div class="user-box">
              <div><strong>ชื่อ-นามสกุล:</strong> ${safeName}</div>
              <div><strong>อีเมล:</strong> ${safeEmail}</div>
              <div><strong>สิทธิ์ที่ได้รับ:</strong> <span style="color: #7D0A0A; font-weight: 600;">${safeRole}</span></div>
              <div><strong>สถานะ:</strong> <span style="color: #059669; font-weight: 600;">เปิดใช้งานแล้ว (ACTIVE)</span></div>
            </div>
            <a href="/auth/login.html" class="btn">ไปที่หน้าเข้าสู่ระบบ &rarr;</a>
          </div>
        </body>
        </html>
    `;
}

module.exports = {
    escapeHtml,
    dispatchRegistrationEmail,
    dispatchPasswordResetEmail,
    getApproveSuccessHtml
};
