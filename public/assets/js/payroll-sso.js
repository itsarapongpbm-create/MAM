/**
 * MAM DESIGN AND SERVICE - Social Security (สปส. 1-10) Form & Export Frontend
 */

let payrollList = [];
let currentSsoData = null;

document.addEventListener('DOMContentLoaded', () => {
    initSsoPage();
});

async function initSsoPage() {
    const sel = document.getElementById('ssoPayrollSelect');
    const container = document.getElementById('ssoSheetContainer');
    try {
        const res = await fetch('/api/payrolls');
        if (!res.ok) throw new Error('โหลดรายการงวดเงินเดือนไม่สำเร็จ');
        payrollList = await res.json();

        if (!payrollList.length) {
            sel.innerHTML = '<option value="">-- ยังไม่มีงวดเงินเดือน --</option>';
            container.innerHTML = `
                <div class="sso-sheet" style="text-align:center;padding:48px;color:#64748b;">
                    <div style="font-size:16px;font-weight:600;color:#0f172a;margin-bottom:6px;">ยังไม่มีข้อมูลงวดเงินเดือนสำหรับออกแบบฟอร์ม สปส. 1-10</div>
                    <div>กรุณาไปที่หน้า <a href="index.html" style="color:#0284c7;font-weight:600;">เงินเดือน / ค่าจ้าง</a> เพื่อสร้างงวดเงินเดือนก่อน</div>
                </div>`;
            return;
        }

        sel.innerHTML = payrollList.map(p => {
            const label = `${p.payroll_no} (${window.PayrollPayslip.formatThaiDate(p.period_start)} – ${window.PayrollPayslip.formatThaiDate(p.period_end)})`;
            return `<option value="${p.id}">${esc(label)}</option>`;
        }).join('');

        const urlId = new URLSearchParams(window.location.search).get('payroll_id');
        if (urlId && payrollList.some(p => String(p.id) === String(urlId))) {
            sel.value = String(urlId);
        } else {
            sel.value = String(payrollList[0].id);
        }

        await loadSelectedSsoPayroll();
    } catch (err) {
        container.innerHTML = `<div class="sso-sheet text-danger" style="padding:36px;">${esc(err.message)}</div>`;
    }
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

function fmtMoney(n) {
    return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadSelectedSsoPayroll() {
    const payrollId = document.getElementById('ssoPayrollSelect')?.value;
    const container = document.getElementById('ssoSheetContainer');
    if (!payrollId) return;

    try {
        const res = await fetch(`/api/payrolls/${payrollId}/sso-export`);
        if (!res.ok) throw new Error('โหลดข้อมูล สปส. 1-10 ไม่สำเร็จ');
        currentSsoData = await res.json();
        renderSsoSheet(currentSsoData);
    } catch (err) {
        container.innerHTML = `<div class="sso-sheet text-danger" style="padding:36px;">${esc(err.message)}</div>`;
    }
}

function renderSsoSheet(d) {
    const container = document.getElementById('ssoSheetContainer');
    const emp = d.employer || {};
    const sum = d.summary || {};
    const rows = d.rows || [];

    const totalThai = window.PayrollPayslip.toThaiBahtText(sum.total_remittance || 0);
    const fmtThaiDate = window.PayrollPayslip.formatThaiDate;

    container.innerHTML = `
        <div class="sso-sheet">
            <div class="sso-form-header">
                <div>
                    <div style="font-size:18px;font-weight:700;color:#0f172a;">แบบรายการแสดงการส่งเงินสมทบ (สปส. 1-10)</div>
                    <div style="font-size:13px;color:#475569;margin-top:2px;">สำนักงานประกันสังคม กระทรวงแรงงาน</div>
                </div>
                <div style="text-align:right;">
                    <div style="font-size:14px;font-weight:700;color:#0284c7;">งวด: ${fmtThaiDate(d.period_start)} – ${fmtThaiDate(d.period_end)}</div>
                    <div style="font-size:12px;color:#64748b;">อ้างอิงงวดเงินเดือน: ${esc(d.payroll_no)} • อัตราสมทบ ${d.sso_rate}%</div>
                </div>
            </div>

            <div class="sso-meta-grid">
                <div><strong>ชื่อสถานประกอบการ:</strong> ${esc(emp.company_name || '-')}</div>
                <div><strong>เลขที่บัญชีนายจ้าง:</strong> ${esc(emp.employer_sso_no || 'ยังไม่ได้ตั้งค่า')}</div>
                <div><strong>ลำดับที่สาขา:</strong> ${esc(emp.employer_branch_no || '000000')}</div>
                <div><strong>เลขผู้เสียภาษี:</strong> ${esc(emp.company_tax_id || '-')}</div>
                <div><strong>สำนักงานประกันสังคม:</strong> ${esc(emp.sso_office || '-')}</div>
                <div><strong>โทรศัพท์:</strong> ${esc(emp.company_phone || '-')}</div>
                <div style="grid-column:1 / -1;"><strong>ที่อยู่สถานประกอบการ:</strong> ${esc(emp.company_address || '-')}</div>
            </div>

            <h4 style="margin:0 0 10px;font-size:14.5px;color:#0f172a;">ส่วนที่ 1: สรุปรายการนำส่งเงินสมทบ</h4>
            <table class="payslip-mini-table" style="margin-bottom:20px;">
                <thead>
                    <tr>
                        <th>รายการ</th>
                        <th style="text-align:right;width:180px;">จำนวน / ยอดเงิน (บาท)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td>1. จำนวนผู้ประกันตนที่ส่งเงินสมทบ (ทั้งหมดในงวด ${sum.total_employees} คน / ขึ้นสิทธิ์ ${sum.insured_employees} คน)</td>
                        <td style="text-align:right;font-weight:600;">${sum.insured_employees} คน</td>
                    </tr>
                    <tr>
                        <td>2. ค่าจ้างที่ใช้คำนวณเงินสมทบรวม (ฐานขั้นต่ำ ${fmtMoney(d.sso_min_wage)} - สูงสุด ${fmtMoney(d.sso_max_wage)} บาท)</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_insurable_wages)}</td>
                    </tr>
                    <tr>
                        <td>3. เงินสมทบส่วนของผู้ประกันตน (${d.sso_rate}%)</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_employee_contribution)}</td>
                    </tr>
                    <tr>
                        <td>4. เงินสมทบส่วนของนายจ้าง (${d.sso_rate}%)</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_employer_contribution)}</td>
                    </tr>
                    <tr style="background:#f0f9ff;font-weight:700;">
                        <td>5. รวมเงินสมทบที่ต้องนำส่งทั้งสิ้น <span style="font-weight:500;color:#475569;">(${totalThai})</span></td>
                        <td style="text-align:right;font-family:monospace;font-size:15px;color:#0284c7;">฿ ${fmtMoney(sum.total_remittance)}</td>
                    </tr>
                </tbody>
            </table>

            <h4 style="margin:0 0 10px;font-size:14.5px;color:#0f172a;">ส่วนที่ 2: รายละเอียดการนำส่งเงินสมทบรายบุคคล</h4>
            <table class="payslip-mini-table">
                <thead>
                    <tr>
                        <th style="width:46px;text-align:center;">ลำดับ</th>
                        <th style="width:155px;">เลขประจำตัวประชาชน</th>
                        <th>ชื่อ-นามสกุลผู้ประกันตน</th>
                        <th style="text-align:right;">ค่าจ้างจริง</th>
                        <th style="text-align:right;">ค่าจ้างคำนวณ สปส.</th>
                        <th style="text-align:right;">หักผู้ประกันตน</th>
                        <th style="text-align:right;">สมทบนายจ้าง</th>
                        <th style="text-align:right;">รวมนำส่ง</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(r => `
                        <tr>
                            <td style="text-align:center;">${r.seq}</td>
                            <td style="font-family:monospace;">${esc(r.id_card_no || '-')}</td>
                            <td>
                                <div>${esc(r.employee_name)}</div>
                                <div style="font-size:11px;color:#64748b;">${esc(r.employee_code)} ${r.is_insured ? '' : '• (ไม่ขึ้นสิทธิ์ประกันสังคม)'}</div>
                            </td>
                            <td style="text-align:right;font-family:monospace;">${fmtMoney(r.actual_wage)}</td>
                            <td style="text-align:right;font-family:monospace;">${fmtMoney(r.is_insured ? r.insurable_wage : 0)}</td>
                            <td style="text-align:right;font-family:monospace;">${fmtMoney(r.employee_contribution)}</td>
                            <td style="text-align:right;font-family:monospace;">${fmtMoney(r.employer_contribution)}</td>
                            <td style="text-align:right;font-family:monospace;font-weight:700;">${fmtMoney(r.total_contribution)}</td>
                        </tr>
                    `).join('')}
                </tbody>
                <tfoot>
                    <tr style="background:#f8fafc;font-weight:700;">
                        <td colspan="4" style="text-align:right;">รวมทั้งสิ้น</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_insurable_wages)}</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_employee_contribution)}</td>
                        <td style="text-align:right;font-family:monospace;">${fmtMoney(sum.total_employer_contribution)}</td>
                        <td style="text-align:right;font-family:monospace;color:#0284c7;">${fmtMoney(sum.total_remittance)}</td>
                    </tr>
                </tfoot>
            </table>

            <div class="payslip-footer-sig" style="margin-top:28px;">
                <div>
                    <div>ข้าพเจ้าขอรับรองว่ารายการที่แจ้งไว้ข้างต้นเป็นจริงทุกประการ</div>
                    <div style="font-size:11px;color:#64748b;">เอกสารจัดทำโดยระบบ MAM Payroll (สปส. 1-10)</div>
                </div>
                <div style="text-align:center;min-width:230px;">
                    <div style="border-bottom:1px solid #94a3b8;height:30px;margin-bottom:5px;"></div>
                    <div>ลงชื่อนายจ้าง / ผู้รับมอบอำนาจ</div>
                    <div style="font-size:11px;color:#64748b;">วันที่ ............ / ............ / ............</div>
                </div>
            </div>
        </div>
    `;
}

function downloadSsoCsv() {
    const payrollId = document.getElementById('ssoPayrollSelect')?.value;
    if (!payrollId) {
        alert('กรุณาเลือกงวดเงินเดือนก่อน');
        return;
    }
    window.location.href = `/api/payrolls/${payrollId}/sso-export?format=csv`;
}
