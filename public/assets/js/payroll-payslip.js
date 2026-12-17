/**
 * Shared Payslip Generator & Print/PDF Preview Engine
 * Generates FlowAccount-style Thai/English Payslips with company logo, earnings/deductions,
 * Thai BahtText, and multi-slip print-to-PDF support.
 */

(function () {
    'use strict';

    function fmtMoney(n) {
        return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function esc(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function toThaiBahtText(amount) {
        const num = Math.round((Number(amount) || 0) * 100) / 100;
        if (num === 0) return 'ศูนย์บาทถ้วน';
        const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
        const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

        function readInt(intStr) {
            let out = '';
            const len = intStr.length;
            for (let i = 0; i < len; i++) {
                const d = parseInt(intStr[i], 10);
                const pos = (len - i - 1) % 6;
                if (d === 0) {
                    if (pos === 0 && len - i - 1 > 0 && out) out += 'ล้าน';
                    continue;
                }
                if (pos === 1 && d === 1) {
                    out += 'สิบ';
                } else if (pos === 1 && d === 2) {
                    out += 'ยี่สิบ';
                } else if (pos === 0 && d === 1 && len > 1 && intStr[i - 1] !== '0') {
                    out += 'เอ็ด';
                } else {
                    out += digits[d] + units[pos];
                }
                if (pos === 0 && len - i - 1 > 0) out += 'ล้าน';
            }
            return out;
        }

        const fixed = num.toFixed(2);
        const [intPart, decPart] = fixed.split('.');
        const intVal = parseInt(intPart, 10);
        const decVal = parseInt(decPart, 10);
        let result = intVal > 0 ? `${readInt(String(intVal))}บาท` : '';
        if (decVal === 0) {
            result += 'ถ้วน';
        } else {
            result += `${readInt(String(decVal))}สตางค์`;
        }
        return result;
    }

    function formatThaiDate(dateStr) {
        if (!dateStr) return '-';
        const d = new Date(`${dateStr}T00:00:00`);
        if (Number.isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
    }

    function safeJsonArray(val) {
        if (Array.isArray(val)) return val;
        if (!val || typeof val !== 'string') return [];
        try {
            const p = JSON.parse(val);
            return Array.isArray(p) ? p : [];
        } catch (_) {
            return [];
        }
    }

    function buildSlipHtml(payroll, item, company = {}, settings = {}) {
        const showLogo = settings.payslip_show_logo !== 0;
        const showDept = settings.payslip_show_department !== 0;
        const showPos = settings.payslip_show_position !== 0;
        const showCode = settings.payslip_show_code !== 0;
        const showBank = settings.payslip_show_bank !== 0;
        const showSig = settings.payslip_show_signature !== 0;

        const earnings = [
            { label: 'เงินเดือน / ค่าจ้าง (Base Salary)', amount: Number(item.base_salary) || 0 }
        ];
        if (Number(item.overtime_amount) > 0) {
            earnings.push({ label: 'ค่าล่วงเวลา (OT)', amount: Number(item.overtime_amount) });
        }
        if (Number(item.commission_amount) > 0) {
            earnings.push({ label: 'ค่าคอมมิชชั่น (Commission)', amount: Number(item.commission_amount) });
        }
        safeJsonArray(item.other_additions_json).forEach(a => {
            if (Number(a.amount) > 0) {
                earnings.push({ label: a.label || 'รายการปรับเพิ่มอื่นๆ', amount: Number(a.amount) });
            }
        });

        const deductions = [];
        if (Number(item.absence_deduction) > 0) {
            deductions.push({ label: 'หักขาด / ลา / มาสาย', amount: Number(item.absence_deduction) });
        }
        safeJsonArray(item.other_deductions_json).forEach(d => {
            if (Number(d.amount) > 0) {
                deductions.push({ label: d.label || 'รายการหักอื่นๆ', amount: Number(d.amount) });
            }
        });
        if (Number(item.sso_amount) > 0) {
            deductions.push({ label: `ประกันสังคม (${payroll.sso_rate || 5}%)`, amount: Number(item.sso_amount) });
        }
        if (Number(item.wht_40_1) > 0) {
            deductions.push({ label: 'ภาษีหัก ณ ที่จ่าย ภ.ง.ด.1 (40(1))', amount: Number(item.wht_40_1) });
        }
        if (Number(item.wht_40_2) > 0) {
            deductions.push({ label: 'ภาษีหัก ณ ที่จ่าย (40(2))', amount: Number(item.wht_40_2) });
        }

        const totalEarnings = earnings.reduce((s, r) => s + r.amount, 0);
        const totalDeductions = deductions.reduce((s, r) => s + r.amount, 0);
        const maxRows = Math.max(earnings.length, deductions.length, 4);

        const earningRowsHtml = [];
        for (let i = 0; i < maxRows; i++) {
            const row = earnings[i];
            earningRowsHtml.push(row
                ? `<tr><td>${esc(row.label)}</td><td style="text-align:right;font-family:monospace;">${fmtMoney(row.amount)}</td></tr>`
                : `<tr><td>&nbsp;</td><td></td></tr>`);
        }

        const dedRowsHtml = [];
        for (let i = 0; i < maxRows; i++) {
            const row = deductions[i];
            dedRowsHtml.push(row
                ? `<tr><td>${esc(row.label)}</td><td style="text-align:right;font-family:monospace;">${fmtMoney(row.amount)}</td></tr>`
                : `<tr><td>&nbsp;</td><td></td></tr>`);
        }

        const bankDisplay = item.payment_channel === 'CASH'
            ? 'เงินสด'
            : `${esc(item.bank_name || '-')} ${esc(item.bank_account_no || '')}`.trim();

        return `
            <div class="payslip-sheet">
                <div class="payslip-header">
                    <div style="display:flex;gap:14px;align-items:flex-start;">
                        ${showLogo ? `<img src="${esc(company.logo_url || '/assets/images/mam-logo.png')}" alt="Logo" style="height:48px;width:auto;object-fit:contain;" onerror="this.style.display='none'">` : ''}
                        <div>
                            <div style="font-size:15px;font-weight:700;color:#0f172a;">${esc(company.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด')}</div>
                            <div style="font-size:11.5px;color:#475569;margin-top:2px;max-width:340px;">${esc(company.address || '')}</div>
                            <div style="font-size:11.5px;color:#64748b;margin-top:2px;">
                                ${company.tax_id ? `เลขผู้เสียภาษี: ${esc(company.tax_id)}` : ''}
                                ${company.phone ? ` • โทร: ${esc(company.phone)}` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="payslip-title-badge">
                        <h2>ใบแจ้งเงินเดือน / สลิปเงินเดือน</h2>
                        <div style="font-size:12px;color:#475569;font-weight:600;">PAY SLIP</div>
                        <div style="font-size:12px;color:#64748b;margin-top:4px;">เลขที่งวด: <strong>${esc(payroll.payroll_no)}</strong></div>
                    </div>
                </div>

                <div class="payslip-emp-grid">
                    <div><strong>ชื่อ-นามสกุล:</strong> ${esc(item.employee_name)}</div>
                    <div><strong>งวดเงินเดือน:</strong> ${formatThaiDate(payroll.period_start)} – ${formatThaiDate(payroll.period_end)}</div>
                    ${showCode ? `<div><strong>รหัสพนักงาน:</strong> ${esc(item.employee_code || '-')}</div>` : '<div></div>'}
                    <div><strong>วันที่จ่ายเงิน:</strong> ${formatThaiDate(payroll.payment_date)}</div>
                    ${showDept ? `<div><strong>แผนก:</strong> ${esc(item.department || '-')}</div>` : '<div></div>'}
                    ${showPos ? `<div><strong>ตำแหน่ง:</strong> ${esc(item.position || '-')}</div>` : '<div></div>'}
                    ${showBank ? `<div style="grid-column:1 / -1;"><strong>ช่องทางรับเงิน:</strong> ${bankDisplay}</div>` : ''}
                </div>

                <div class="payslip-tables-grid">
                    <table class="payslip-mini-table">
                        <thead>
                            <tr><th>รายได้ (Earnings)</th><th style="text-align:right;width:110px;">จำนวนเงิน (บาท)</th></tr>
                        </thead>
                        <tbody>
                            ${earningRowsHtml.join('')}
                        </tbody>
                        <tfoot>
                            <tr style="background:#f8fafc;font-weight:700;">
                                <td>รวมรายได้ทั้งหมด</td>
                                <td style="text-align:right;font-family:monospace;color:#059669;">${fmtMoney(totalEarnings)}</td>
                            </tr>
                        </tfoot>
                    </table>

                    <table class="payslip-mini-table">
                        <thead>
                            <tr><th>รายการหัก (Deductions)</th><th style="text-align:right;width:110px;">จำนวนเงิน (บาท)</th></tr>
                        </thead>
                        <tbody>
                            ${dedRowsHtml.join('')}
                        </tbody>
                        <tfoot>
                            <tr style="background:#f8fafc;font-weight:700;">
                                <td>รวมรายการหักทั้งหมด</td>
                                <td style="text-align:right;font-family:monospace;color:#dc2626;">${fmtMoney(totalDeductions)}</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>

                <div class="payslip-net-box">
                    <div>
                        <div style="font-size:12px;color:#0369a1;font-weight:600;">เงินได้สุทธิ (NET PAY)</div>
                        <div style="font-size:12px;color:#475569;">(${toThaiBahtText(item.net_pay)})</div>
                    </div>
                    <div style="font-size:22px;font-weight:700;color:#0284c7;font-family:monospace;">
                        ฿ ${fmtMoney(item.net_pay)}
                    </div>
                </div>

                ${item.payslip_note ? `<div style="font-size:12px;color:#475569;margin-bottom:10px;"><strong>หมายเหตุ:</strong> ${esc(item.payslip_note)}</div>` : ''}

                <div class="payslip-footer-sig">
                    <div>
                        <div>เอกสารออกโดยระบบ MAM Payroll</div>
                        <div style="font-size:11px;color:#94a3b8;">สำหรับใช้เป็นหลักฐานแสดงรายได้ของพนักงาน</div>
                    </div>
                    ${showSig ? `
                    <div style="text-align:center;min-width:200px;">
                        <div style="border-bottom:1px solid #94a3b8;height:28px;margin-bottom:4px;"></div>
                        <div>${esc(settings.payslip_signer_name || 'ผู้มีอำนาจลงนาม')}</div>
                        <div style="font-size:11px;color:#64748b;">${esc(settings.payslip_signer_position || 'ผู้จ่ายเงิน / ฝ่ายบุคคล')}</div>
                    </div>` : ''}
                </div>
            </div>
        `;
    }

    function openPayslipPreview(payroll, items, company = {}, settings = {}) {
        const targetItems = Array.isArray(items) ? items : [items];
        if (!targetItems.length) {
            alert('ไม่พบข้อมูลพนักงานสำหรับออกสลิปเงินเดือน');
            return;
        }

        let overlay = document.getElementById('payslipPreviewOverlay');
        if (overlay) overlay.remove();

        overlay = document.createElement('div');
        overlay.id = 'payslipPreviewOverlay';
        overlay.className = 'payslip-preview-backdrop';
        overlay.innerHTML = `
            <div class="payslip-preview-toolbar">
                <div style="display:flex;align-items:center;gap:12px;">
                    <strong style="font-size:15px;">ตัวอย่างสลิปเงินเดือน (${targetItems.length} ฉบับ) — ${esc(payroll.payroll_no)}</strong>
                </div>
                <div style="display:flex;gap:10px;align-items:center;">
                    <button type="button" id="btnPrintPayslipNow" style="height:36px;padding:0 18px;border-radius:7px;border:none;background:#0284c7;color:#fff;font-weight:600;font-family:inherit;cursor:pointer;">
                        พิมพ์ / บันทึกเป็น PDF
                    </button>
                    <button type="button" id="btnClosePayslipPreview" style="height:36px;padding:0 16px;border-radius:7px;border:1px solid #475569;background:transparent;color:#fff;font-family:inherit;cursor:pointer;">
                        ปิดหน้าต่าง
                    </button>
                </div>
            </div>
            <div class="payslip-preview-scroll">
                ${targetItems.map(it => buildSlipHtml(payroll, it, company, settings)).join('')}
            </div>
        `;
        document.body.appendChild(overlay);
        document.body.classList.add('printing-payslip');

        const close = () => {
            document.body.classList.remove('printing-payslip');
            overlay.remove();
        };
        overlay.querySelector('#btnClosePayslipPreview').addEventListener('click', close);
        overlay.querySelector('#btnPrintPayslipNow').addEventListener('click', () => {
            window.print();
        });
    }

    window.PayrollPayslip = {
        fmtMoney,
        formatThaiDate,
        toThaiBahtText,
        openPayslipPreview
    };
})();
