/**
 * MAM DESIGN AND SERVICE - Payrolls Management Frontend
 * Handles Payroll runs list, Create/Edit payrolls, Employee adjustments,
 * Salary payments (+ Bank sync), Printable Payslips, and SSO 1-10 export.
 */

let allPayrolls = [];
let allEmployees = [];
let bankAccounts = [];
let payrollSettings = {};
let companyInfo = {};
let currentFilter = 'ALL';
let searchQuery = '';

let activePayroll = null; // { id, payroll_no, items: [], payments: [] }

document.addEventListener('DOMContentLoaded', () => {
    initPayrollsPage();
});

async function initPayrollsPage() {
    setupListEventListeners();
    await Promise.all([loadSettingsAndCompany(), loadEmployees(), loadBankAccounts(), loadPayrolls()]);

    const urlParams = new URLSearchParams(window.location.search);
    const editId = urlParams.get('id');
    if (editId) {
        openEditPayroll(editId);
    }
}

function setupListEventListeners() {
    document.querySelectorAll('.doc-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.doc-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFilter = btn.dataset.filter || 'ALL';
            renderPayrollsTable();
        });
    });

    const searchInput = document.getElementById('payrollSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            searchQuery = e.target.value.trim().toLowerCase();
            renderPayrollsTable();
        });
    }
}

function notify(type, title, message) {
    if (typeof window.showToast === 'function') {
        window.showToast({ type, title, message, duration: 3500 });
    } else {
        alert(`${title}: ${message}`);
    }
}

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

function fmtDate(d) {
    if (!d) return '-';
    const dt = new Date(`${d}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
}

async function loadSettingsAndCompany() {
    try {
        const res = await fetch('/api/payrolls/settings');
        if (res.ok) {
            const data = await res.json();
            payrollSettings = data.settings || {};
            companyInfo = data.company || {};
        }
    } catch (_) {}
}

async function loadEmployees() {
    try {
        const res = await fetch('/api/payrolls/employees');
        if (res.ok) allEmployees = await res.json();
    } catch (_) {}
}

async function loadBankAccounts() {
    try {
        const res = await fetch('/api/banking/accounts');
        if (res.ok) {
            const data = await res.json();
            bankAccounts = Array.isArray(data) ? data : (data.accounts || []);
        }
    } catch (_) {}
}

async function loadPayrolls() {
    const tbody = document.getElementById('payrollsTableBody');
    if (tbody) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center" style="padding:30px;color:#64748b;">กำลังโหลดข้อมูล...</td></tr>';
    }
    try {
        const res = await fetch('/api/payrolls');
        if (!res.ok) throw new Error('โหลดรายการเงินเดือนไม่สำเร็จ');
        allPayrolls = await res.json();
        updateListKpis();
        renderPayrollsTable();
    } catch (err) {
        if (tbody) tbody.innerHTML = `<tr><td colspan="8" class="text-center text-danger" style="padding:30px;">${esc(err.message)}</td></tr>`;
    }
}

function updateListKpis() {
    const totalRuns = allPayrolls.length;
    const monthlyCount = allPayrolls.filter(p => p.employment_type === 'MONTHLY').length;
    const dailyCount = allPayrolls.filter(p => p.employment_type === 'DAILY').length;
    const totalExpense = allPayrolls.reduce((s, p) => s + (Number(p.total_expense) || 0), 0);
    const totalNet = allPayrolls.reduce((s, p) => s + (Number(p.total_net_pay) || 0), 0);
    const pendingRuns = allPayrolls.filter(p => p.status !== 'PAID').length;

    document.getElementById('kpiTotalRuns').textContent = `${totalRuns} งวด`;
    document.getElementById('kpiTotalExpense').textContent = `฿ ${fmtMoney(totalExpense)}`;
    document.getElementById('kpiTotalNet').textContent = `฿ ${fmtMoney(totalNet)}`;
    document.getElementById('kpiPendingRuns').textContent = `${pendingRuns} งวด`;

    document.getElementById('tabCountAll').textContent = totalRuns;
    document.getElementById('tabCountMonthly').textContent = monthlyCount;
    document.getElementById('tabCountDaily').textContent = dailyCount;
}

function getFilteredPayrolls() {
    return allPayrolls.filter(p => {
        if (currentFilter !== 'ALL' && p.employment_type !== currentFilter) return false;
        if (searchQuery) {
            const hay = `${p.payroll_no || ''} ${p.period_start || ''} ${p.period_end || ''} ${p.notes || ''}`.toLowerCase();
            if (!hay.includes(searchQuery)) return false;
        }
        return true;
    });
}

function renderStatusBadge(p) {
    const chLabel = p.payment_method === 'CASH' ? 'เงินสด' : 'เงินโอน';
    let badge = '<span class="payroll-status-badge payroll-status-pending">รอดำเนินการ</span>';
    if (p.status === 'PAID') badge = '<span class="payroll-status-badge payroll-status-paid">ชำระเงินแล้ว</span>';
    else if (p.status === 'PARTIAL') badge = '<span class="payroll-status-badge payroll-status-partial">ชำระบางส่วน</span>';
    else if (p.status === 'DRAFT') badge = '<span class="payroll-status-badge payroll-status-draft">ร่าง</span>';
    return `${badge}<div class="payroll-channel-sub">${chLabel}</div>`;
}

function renderPayrollsTable() {
    const tbody = document.getElementById('payrollsTableBody');
    if (!tbody) return;
    const list = getFilteredPayrolls();

    if (list.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center" style="padding:44px;color:#94a3b8;">
                    <div style="font-size:15px;font-weight:600;color:#475569;">ยังไม่มีรายการเงินเดือน / ค่าจ้าง</div>
                    <div style="font-size:13px;margin-top:4px;">กดปุ่ม <strong>"+ สร้างใหม่"</strong> เพื่อสร้างงวดเงินเดือนและออกสลิปเงินเดือน</div>
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = list.map(p => `
        <tr>
            <td><span class="emp-code-pill">${esc(p.payroll_no)}</span></td>
            <td>
                <div style="font-weight:600;color:#0f172a;">${fmtDate(p.period_start)} – ${fmtDate(p.period_end)}</div>
                <div style="font-size:11.5px;color:#64748b;">${p.employment_type === 'DAILY' ? 'ค่าจ้างรายวัน' : 'เงินเดือนรายเดือน'}</div>
            </td>
            <td>${fmtDate(p.payment_date)}</td>
            <td style="text-align:center;">${p.total_employees || 0} คน</td>
            <td class="text-right" style="font-family:monospace;font-weight:600;">${fmtMoney(p.total_expense)}</td>
            <td class="text-right" style="font-family:monospace;font-weight:700;color:#0284c7;">${fmtMoney(p.total_net_pay)}</td>
            <td>${renderStatusBadge(p)}</td>
            <td style="text-align:center;white-space:nowrap;">
                <div style="display:inline-flex;gap:5px;flex-wrap:wrap;justify-content:center;">
                    <button type="button" class="payroll-action-btn primary" onclick="openEditPayroll(${p.id})">แก้ไข / จ่ายเงิน</button>
                    <button type="button" class="payroll-action-btn" onclick="printPayrollSlipsById(${p.id})" title="ออกสลิปเงินเดือนทั้งหมด">สลิปเงินเดือน</button>
                    <a href="sso.html?payroll_id=${p.id}" class="payroll-action-btn success" style="text-decoration:none;" title="แบบฟอร์มประกันสังคม สปส. 1-10">ประกันสังคม</a>
                    <button type="button" class="payroll-action-btn" onclick="duplicatePayroll(${p.id})" title="สร้างซ้ำงวดใหม่">สร้างซ้ำ</button>
                    <button type="button" class="payroll-action-btn danger" onclick="deletePayroll(${p.id}, '${esc(p.payroll_no)}')" title="ลบ">ลบ</button>
                </div>
            </td>
        </tr>
    `).join('');
}

// ============================================================================
// Step A Create Modal -> Payroll Editor
// ============================================================================
function openCreatePayrollModal() {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    document.getElementById('newPeriodStart').value = `${ym}-01`;
    document.getElementById('newPeriodEnd').value = `${ym}-${String(lastDay).padStart(2, '0')}`;
    document.getElementById('createPayrollModal').style.display = 'flex';
}

function confirmStartNewPayroll() {
    const empType = document.querySelector('input[name="newPayrollEmpType"]:checked')?.value || 'MONTHLY';
    const method = document.querySelector('input[name="newPayrollMethod"]:checked')?.value || 'TRANSFER';
    const pStart = document.getElementById('newPeriodStart').value;
    const pEnd = document.getElementById('newPeriodEnd').value;
    const today = new Date().toISOString().slice(0, 10);

    const eligibleEmps = allEmployees.filter(e =>
        (e.status === 'ACTIVE' || e.status === 'PROBATION') &&
        (e.employment_type || 'MONTHLY') === empType
    );

    const ssoRate = Number(payrollSettings.default_sso_rate || 5);
    const items = eligibleEmps.map(e => buildItemFromEmployee(e, ssoRate));

    activePayroll = {
        id: null,
        payroll_no: '',
        employment_type: empType,
        payment_method: method,
        transaction_date: today,
        period_start: pStart || `${today.slice(0, 7)}-01`,
        period_end: pEnd || today,
        payment_date: pEnd || today,
        sso_rate: ssoRate,
        paid_amount: 0,
        status: 'PENDING',
        notes: '',
        items,
        payments: []
    };

    closeModal('createPayrollModal');
    openEditorView();
}

function buildItemFromEmployee(emp, ssoRate) {
    const baseSalary = Number(emp.base_salary) || 0;
    const ssoEnrolled = Boolean(emp.sso_enrolled);
    const ssoAmount = ssoEnrolled
        ? (emp.sso_fixed_amount !== null && emp.sso_fixed_amount !== undefined && emp.sso_fixed_amount !== ''
            ? Number(emp.sso_fixed_amount)
            : calcSsoAmount(baseSalary, ssoRate, true))
        : 0;
    const wht401 = Number(emp.wht_monthly_amount) || 0;
    const netPay = Math.max(0, baseSalary - ssoAmount - wht401);

    return {
        employee_id: emp.id,
        employee_code: emp.code || '',
        employee_name: [emp.prefix_th, emp.first_name_th, emp.last_name_th].filter(Boolean).join(' '),
        department: emp.department || '',
        position: emp.position || '',
        id_card_no: emp.id_card_no || '',
        payment_channel: emp.payment_channel || 'TRANSFER',
        bank_name: emp.bank_name || '',
        bank_account_no: emp.bank_account_no || '',
        base_salary: baseSalary,
        overtime_amount: 0,
        commission_amount: 0,
        other_additions_json: '[]',
        total_additions: 0,
        absence_deduction: 0,
        other_deductions_json: '[]',
        total_deductions: 0,
        sso_auto: ssoEnrolled ? 1 : 0,
        sso_amount: ssoAmount,
        sso_employer_amount: ssoAmount,
        wht_40_1: wht401,
        wht_40_2: 0,
        net_pay: netPay,
        payslip_note: '',
        status: 'PENDING'
    };
}

function calcSsoAmount(salary, ratePercent, ssoEnrolled = true) {
    if (!ssoEnrolled || !(Number(salary) > 0) || !(Number(ratePercent) > 0)) return 0;
    const minW = Number(payrollSettings.sso_min_wage) || 1650;
    const maxW = Number(payrollSettings.sso_max_wage) || 15000;
    const capped = Math.min(Math.max(Number(salary), minW), maxW);
    return Math.round((capped * Number(ratePercent)) / 100);
}

async function openEditPayroll(id) {
    try {
        const res = await fetch(`/api/payrolls/${id}`);
        if (!res.ok) throw new Error('ไม่พบงวดเงินเดือนที่ต้องการ');
        activePayroll = await res.json();
        openEditorView();
    } catch (err) {
        notify('error', 'โหลดข้อมูลไม่สำเร็จ', err.message);
    }
}

function openEditorView() {
    document.getElementById('payrollListView').style.display = 'none';
    document.getElementById('payrollEditorView').style.display = 'block';

    document.getElementById('editorPageTitle').textContent = activePayroll.id
        ? `แก้ไขรายการเงินเดือน (${activePayroll.payroll_no})`
        : 'สร้างรายการเงินเดือนใหม่';
    document.getElementById('edTransactionDate').value = activePayroll.transaction_date || '';
    document.getElementById('edPeriodStart').value = activePayroll.period_start || '';
    document.getElementById('edPeriodEnd').value = activePayroll.period_end || '';
    document.getElementById('edPaymentDate').value = activePayroll.payment_date || '';
    document.getElementById('edSsoRate').value = String(activePayroll.sso_rate ?? 5);
    document.getElementById('edEmpType').value = activePayroll.employment_type || 'MONTHLY';
    document.getElementById('edPayMethod').value = activePayroll.payment_method || 'TRANSFER';
    document.getElementById('edNotes').value = activePayroll.notes || '';

    const hasId = Boolean(activePayroll.id);
    document.getElementById('btnEditorPayslipsAll').style.display = hasId ? 'inline-flex' : 'none';
    document.getElementById('btnEditorSsoForm').style.display = hasId ? 'inline-flex' : 'none';
    document.getElementById('btnEditorBankCsv').style.display = hasId ? 'inline-flex' : 'none';

    updatePeriodSubtitle();
    populateAddEmployeeDropdown();
    renderEditorItems();
    renderEditorPayments();
}

function closePayrollEditor() {
    activePayroll = null;
    document.getElementById('payrollEditorView').style.display = 'none';
    document.getElementById('payrollListView').style.display = 'block';
    loadPayrolls();
}

function updatePeriodSubtitle() {
    const s = document.getElementById('edPeriodStart').value;
    const e = document.getElementById('edPeriodEnd').value;
    document.getElementById('editorPeriodSubtitle').textContent = `${fmtDate(s)} – ${fmtDate(e)}`;
}

function populateAddEmployeeDropdown() {
    const sel = document.getElementById('addEmployeeSelect');
    if (!sel) return;
    const existingIds = new Set((activePayroll?.items || []).map(it => Number(it.employee_id)));
    const avail = allEmployees.filter(e => !existingIds.has(Number(e.id)));
    sel.innerHTML = '<option value="">-- เลือกพนักงานเพื่อเพิ่มเข้างวด --</option>' +
        avail.map(e => {
            const name = [e.prefix_th, e.first_name_th, e.last_name_th].filter(Boolean).join(' ');
            return `<option value="${e.id}">${esc(e.code)} — ${esc(name)} (฿${fmtMoney(e.base_salary)})</option>`;
        }).join('');
}

function addSelectedEmployeeToPayroll() {
    const sel = document.getElementById('addEmployeeSelect');
    const empId = Number(sel?.value);
    if (!empId) return;
    const emp = allEmployees.find(e => Number(e.id) === empId);
    if (!emp) return;
    const ssoRate = Number(document.getElementById('edSsoRate').value || 5);
    activePayroll.items.push(buildItemFromEmployee(emp, ssoRate));
    populateAddEmployeeDropdown();
    renderEditorItems();
}

function recalculateAllItemsSso() {
    if (!activePayroll) return;
    const ssoRate = Number(document.getElementById('edSsoRate').value || 5);
    activePayroll.sso_rate = ssoRate;
    activePayroll.items.forEach(it => {
        if (it.sso_auto) {
            const emp = allEmployees.find(e => Number(e.id) === Number(it.employee_id));
            const enrolled = emp ? Boolean(emp.sso_enrolled) : true;
            it.sso_amount = calcSsoAmount(it.base_salary, ssoRate, enrolled);
            it.sso_employer_amount = it.sso_amount;
        }
        recomputeItemNet(it);
    });
    renderEditorItems();
}

function recomputeItemNet(it) {
    const otherAdds = safeJsonArr(it.other_additions_json);
    const otherDeds = safeJsonArr(it.other_deductions_json);
    it.total_additions = (Number(it.overtime_amount) || 0) + (Number(it.commission_amount) || 0) +
        otherAdds.reduce((s, a) => s + (Number(a.amount) || 0), 0);
    it.total_deductions = (Number(it.absence_deduction) || 0) +
        otherDeds.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    it.net_pay = Math.max(0,
        (Number(it.base_salary) || 0) + it.total_additions - it.total_deductions -
        (Number(it.sso_amount) || 0) - (Number(it.wht_40_1) || 0) - (Number(it.wht_40_2) || 0)
    );
}

function safeJsonArr(v) {
    if (Array.isArray(v)) return v;
    try {
        const p = JSON.parse(v || '[]');
        return Array.isArray(p) ? p : [];
    } catch (_) {
        return [];
    }
}

function renderEditorItems() {
    const tbody = document.getElementById('edItemsTableBody');
    const items = activePayroll?.items || [];
    document.getElementById('edEmpCount').textContent = items.length;

    const totalBase = items.reduce((s, i) => s + (Number(i.base_salary) || 0), 0);
    const totalAdds = items.reduce((s, i) => s + (Number(i.total_additions) || 0), 0);
    const totalDeds = items.reduce((s, i) => s + (Number(i.total_deductions) || 0), 0);
    const totalSsoEmp = items.reduce((s, i) => s + (Number(i.sso_amount) || 0), 0);
    const totalSsoEr = items.reduce((s, i) => s + (Number(i.sso_employer_amount) || 0), 0);
    const totalNet = items.reduce((s, i) => s + (Number(i.net_pay) || 0), 0);
    const totalExp = totalBase + totalAdds - totalDeds + totalSsoEr;
    const paidAmt = Number(activePayroll?.paid_amount) || 0;
    const balanceDue = Math.max(0, totalNet - paidAmt);

    document.getElementById('edTotalNetPay').textContent = `฿ ${fmtMoney(totalNet)}`;
    document.getElementById('edTotalExpense').textContent = `฿ ${fmtMoney(totalExp)}`;
    document.getElementById('edTotalSso').textContent = `฿ ${fmtMoney(totalSsoEmp)} / ฿ ${fmtMoney(totalSsoEr)}`;
    document.getElementById('edBalanceDue').textContent = `฿ ${fmtMoney(balanceDue)}`;

    if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center" style="padding:28px;color:#94a3b8;">ยังไม่มีพนักงานในงวดนี้ กรุณาเลือกพนักงานด้านบน</td></tr>';
        return;
    }

    tbody.innerHTML = items.map((it, idx) => {
        const bankLine = it.payment_channel === 'CASH'
            ? '<span style="color:#64748b;">เงินสด</span>'
            : `<div>${esc(it.bank_account_no || '-')}</div><div style="font-size:11px;color:#64748b;">${esc(it.bank_name || '')}</div>`;
        const whtTotal = (Number(it.wht_40_1) || 0) + (Number(it.wht_40_2) || 0);
        return `
            <tr>
                <td style="text-align:center;">${idx + 1}</td>
                <td>
                    <div style="font-weight:600;color:#0f172a;">${esc(it.employee_name)}</div>
                    <div style="font-size:11.5px;color:#64748b;">${esc(it.employee_code)} ${it.position ? `• ${esc(it.position)}` : ''}</div>
                </td>
                <td style="font-size:12.5px;">${bankLine}</td>
                <td class="text-right" style="font-family:monospace;">${fmtMoney(it.base_salary)}</td>
                <td class="text-right">
                    <div class="adj-tag-plus">+${fmtMoney(it.total_additions)}</div>
                    <div class="adj-tag-minus">-${fmtMoney(it.total_deductions)}</div>
                </td>
                <td class="text-right" style="font-family:monospace;">${fmtMoney(it.sso_amount)}</td>
                <td class="text-right" style="font-family:monospace;">${fmtMoney(whtTotal)}</td>
                <td class="text-right" style="font-family:monospace;font-weight:700;color:#0284c7;">${fmtMoney(it.net_pay)}</td>
                <td style="text-align:center;white-space:nowrap;">
                    <div style="display:inline-flex;gap:5px;">
                        <button type="button" class="payroll-action-btn primary" onclick="openAdjustmentModal(${idx})">ปรับเพิ่ม/ลด</button>
                        <button type="button" class="payroll-action-btn" onclick="printSinglePayslip(${idx})">สลิป</button>
                        <button type="button" class="payroll-action-btn danger" onclick="removePayrollItem(${idx})">ลบ</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

function removePayrollItem(idx) {
    activePayroll.items.splice(idx, 1);
    populateAddEmployeeDropdown();
    renderEditorItems();
}

// ============================================================================
// Adjustment Modal
// ============================================================================
function openAdjustmentModal(idx) {
    const it = activePayroll.items[idx];
    if (!it) return;
    document.getElementById('adjItemIndex').value = idx;
    document.getElementById('adjModalTitle').textContent = `แก้ไขรายการปรับเพิ่ม/ลด: ${it.employee_name}`;
    document.getElementById('adjModalSub').textContent = `แผนก: ${it.department || '-'} | ตำแหน่ง: ${it.position || '-'}`;
    document.getElementById('adjBaseSalary').value = it.base_salary || 0;
    document.getElementById('adjSsoAuto').checked = Boolean(it.sso_auto);
    document.getElementById('adjSsoAmount').value = it.sso_amount || 0;
    document.getElementById('adjWht401').value = it.wht_40_1 || 0;
    document.getElementById('adjWht402').value = it.wht_40_2 || 0;
    document.getElementById('adjOvertime').value = it.overtime_amount || 0;
    document.getElementById('adjCommission').value = it.commission_amount || 0;
    document.getElementById('adjAbsence').value = it.absence_deduction || 0;
    document.getElementById('adjPayslipNote').value = it.payslip_note || '';

    const addWrap = document.getElementById('adjOtherAdditionsList');
    addWrap.innerHTML = '';
    safeJsonArr(it.other_additions_json).forEach(a => addCustomAdjRow('addition', a.label, a.amount));

    const dedWrap = document.getElementById('adjOtherDeductionsList');
    dedWrap.innerHTML = '';
    safeJsonArr(it.other_deductions_json).forEach(d => addCustomAdjRow('deduction', d.label, d.amount));

    recalcAdjustmentModal();
    document.getElementById('adjustmentModal').style.display = 'flex';
}

function addCustomAdjRow(kind, label = '', amount = 0) {
    const container = document.getElementById(kind === 'addition' ? 'adjOtherAdditionsList' : 'adjOtherDeductionsList');
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:1fr 140px 40px;gap:8px;align-items:center;';
    row.innerHTML = `
        <input type="text" class="adj-custom-label" placeholder="${kind === 'addition' ? 'ชื่อรายการเพิ่ม เช่น ค่าเดินทาง' : 'ชื่อรายการหัก เช่น เบิกล่วงหน้า'}" value="${esc(label)}" style="height:34px;border:1px solid #cbd5e1;border-radius:6px;padding:0 10px;font-size:13px;">
        <input type="number" class="adj-custom-amount" step="0.01" min="0" value="${Number(amount) || 0}" oninput="recalcAdjustmentModal()" style="height:34px;border:1px solid #cbd5e1;border-radius:6px;padding:0 10px;font-size:13px;text-align:right;">
        <button type="button" onclick="this.parentElement.remove();recalcAdjustmentModal();" style="height:34px;border:1px solid #fecaca;background:#fff5f5;color:#dc2626;border-radius:6px;cursor:pointer;">&times;</button>
    `;
    container.appendChild(row);
}

function readCustomAdjRows(containerId) {
    return Array.from(document.querySelectorAll(`#${containerId} > div`)).map(row => ({
        label: row.querySelector('.adj-custom-label')?.value.trim() || '',
        amount: parseFloat(row.querySelector('.adj-custom-amount')?.value) || 0,
        tax_section: '40(1)'
    })).filter(r => r.label || r.amount > 0);
}

function recalcAdjustmentModal() {
    const idx = parseInt(document.getElementById('adjItemIndex').value, 10);
    const it = activePayroll.items[idx];
    const base = parseFloat(document.getElementById('adjBaseSalary').value) || 0;
    const ssoAuto = document.getElementById('adjSsoAuto').checked;
    const ssoInput = document.getElementById('adjSsoAmount');
    if (ssoAuto) {
        const emp = it ? allEmployees.find(e => Number(e.id) === Number(it.employee_id)) : null;
        const enrolled = emp ? Boolean(emp.sso_enrolled) : true;
        const rate = Number(document.getElementById('edSsoRate').value || 5);
        ssoInput.value = calcSsoAmount(base, rate, enrolled);
        ssoInput.readOnly = true;
        ssoInput.style.background = '#f1f5f9';
    } else {
        ssoInput.readOnly = false;
        ssoInput.style.background = '#ffffff';
    }
    const sso = parseFloat(ssoInput.value) || 0;
    const wht1 = parseFloat(document.getElementById('adjWht401').value) || 0;
    const wht2 = parseFloat(document.getElementById('adjWht402').value) || 0;
    const ot = parseFloat(document.getElementById('adjOvertime').value) || 0;
    const comm = parseFloat(document.getElementById('adjCommission').value) || 0;
    const abs = parseFloat(document.getElementById('adjAbsence').value) || 0;
    const otherAdds = readCustomAdjRows('adjOtherAdditionsList').reduce((s, r) => s + r.amount, 0);
    const otherDeds = readCustomAdjRows('adjOtherDeductionsList').reduce((s, r) => s + r.amount, 0);

    const net = Math.max(0, base + ot + comm + otherAdds - abs - otherDeds - sso - wht1 - wht2);
    document.getElementById('adjNetPayPreview').textContent = `฿ ${fmtMoney(net)}`;
}

function saveAdjustmentModal() {
    const idx = parseInt(document.getElementById('adjItemIndex').value, 10);
    const it = activePayroll.items[idx];
    if (!it) return;

    it.base_salary = parseFloat(document.getElementById('adjBaseSalary').value) || 0;
    it.sso_auto = document.getElementById('adjSsoAuto').checked ? 1 : 0;
    it.sso_amount = parseFloat(document.getElementById('adjSsoAmount').value) || 0;
    it.sso_employer_amount = it.sso_amount;
    it.wht_40_1 = parseFloat(document.getElementById('adjWht401').value) || 0;
    it.wht_40_2 = parseFloat(document.getElementById('adjWht402').value) || 0;
    it.overtime_amount = parseFloat(document.getElementById('adjOvertime').value) || 0;
    it.commission_amount = parseFloat(document.getElementById('adjCommission').value) || 0;
    it.absence_deduction = parseFloat(document.getElementById('adjAbsence').value) || 0;
    it.other_additions_json = JSON.stringify(readCustomAdjRows('adjOtherAdditionsList'));
    it.other_deductions_json = JSON.stringify(readCustomAdjRows('adjOtherDeductionsList'));
    it.payslip_note = document.getElementById('adjPayslipNote').value.trim();

    recomputeItemNet(it);
    closeModal('adjustmentModal');
    renderEditorItems();
}

// ============================================================================
// Save Payroll & Payment Recording
// ============================================================================
async function savePayroll(closeAfter = false) {
    if (!activePayroll) return null;
    if (!activePayroll.items.length) {
        notify('warning', 'กรุณาเพิ่มพนักงาน', 'ต้องมีรายชื่อพนักงานอย่างน้อย 1 คนในงวดเงินเดือน');
        return null;
    }

    const payload = {
        employment_type: document.getElementById('edEmpType').value,
        payment_method: document.getElementById('edPayMethod').value,
        transaction_date: document.getElementById('edTransactionDate').value,
        period_start: document.getElementById('edPeriodStart').value,
        period_end: document.getElementById('edPeriodEnd').value,
        payment_date: document.getElementById('edPaymentDate').value,
        sso_rate: Number(document.getElementById('edSsoRate').value || 5),
        notes: document.getElementById('edNotes').value.trim(),
        items: activePayroll.items
    };

    try {
        const isEdit = Boolean(activePayroll.id);
        const res = await fetch(isEdit ? `/api/payrolls/${activePayroll.id}` : '/api/payrolls', {
            method: isEdit ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');
        activePayroll = data;
        notify('success', 'บันทึกสำเร็จ', `บันทึกงวดเงินเดือน ${data.payroll_no} เรียบร้อยแล้ว`);
        if (closeAfter) {
            closePayrollEditor();
        } else {
            openEditorView();
        }
        return data;
    } catch (err) {
        notify('error', 'บันทึกไม่สำเร็จ', err.message);
        return null;
    }
}

function renderEditorPayments() {
    const wrap = document.getElementById('edPaymentHistoryWrap');
    const payments = activePayroll?.payments || [];
    if (!activePayroll?.id) {
        wrap.innerHTML = '<div style="font-size:13px;color:#64748b;">กรุณาบันทึกงวดเงินเดือนก่อน หรือกด "+ เพิ่มการชำระเงิน" ระบบจะบันทึกงวดให้อัตโนมัติ</div>';
        return;
    }
    if (payments.length === 0) {
        wrap.innerHTML = '<div style="font-size:13px;color:#64748b;">ยังไม่มีประวัติการชำระเงินในงวดนี้</div>';
        return;
    }

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>วันที่ชำระ</th>
                    <th>ช่องทาง</th>
                    <th>บัญชีธนาคาร</th>
                    <th>อ้างอิง</th>
                    <th class="text-right">จำนวนเงิน</th>
                    <th style="text-align:center;">จัดการ</th>
                </tr>
            </thead>
            <tbody>
                ${payments.map(p => `
                    <tr>
                        <td>${fmtDate(p.payment_date)}</td>
                        <td>${p.method === 'CASH' ? 'เงินสด' : 'โอนเงิน'}</td>
                        <td>${esc(p.bank_name || '-')}</td>
                        <td>${esc(p.ref_no || '-')}</td>
                        <td class="text-right" style="font-family:monospace;font-weight:700;color:#059669;">฿ ${fmtMoney(p.amount)}</td>
                        <td style="text-align:center;">
                            <button type="button" class="payroll-action-btn danger" onclick="deleteSalaryPayment(${p.id})">ยกเลิกการชำระ</button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

async function openRecordPaymentModal() {
    if (!activePayroll) return;
    if (!activePayroll.id) {
        const saved = await savePayroll(false);
        if (!saved) return;
    }

    const totalNet = (activePayroll.items || []).reduce((s, i) => s + (Number(i.net_pay) || 0), 0);
    const remaining = Math.max(0, totalNet - (Number(activePayroll.paid_amount) || 0));

    document.getElementById('payModalDate').value = document.getElementById('edPaymentDate').value || new Date().toISOString().slice(0, 10);
    document.getElementById('payModalAmount').value = remaining.toFixed(2);
    document.getElementById('payModalMethod').value = document.getElementById('edPayMethod').value || 'TRANSFER';
    document.getElementById('payModalRef').value = activePayroll.payroll_no || '';
    document.getElementById('payModalNotes').value = '';

    const bankSel = document.getElementById('payModalBankAccount');
    bankSel.innerHTML = '<option value="">-- ไม่ระบุบัญชี (บันทึกเฉพาะสถานะจ่ายเงินเดือน) --</option>' +
        bankAccounts.filter(a => a.status !== 'INACTIVE').map(a =>
            `<option value="${a.id}">${esc(a.account_name)} (${esc(a.bank_code)} ${esc(a.account_number || '')}) — คงเหลือ ฿${fmtMoney(a.current_balance)}</option>`
        ).join('');
    if (payrollSettings.company_bank_account_id) {
        bankSel.value = String(payrollSettings.company_bank_account_id);
    }

    document.getElementById('recordPaymentModal').style.display = 'flex';
}

async function submitSalaryPayment() {
    if (!activePayroll?.id) return;
    const sel = document.getElementById('payModalBankAccount');
    const selectedText = sel.selectedIndex > 0 ? sel.options[sel.selectedIndex].text.split('—')[0].trim() : '';
    const payload = {
        payment_date: document.getElementById('payModalDate').value,
        amount: parseFloat(document.getElementById('payModalAmount').value) || 0,
        method: document.getElementById('payModalMethod').value,
        bank_account_id: sel.value ? Number(sel.value) : null,
        bank_name: selectedText,
        ref_no: document.getElementById('payModalRef').value.trim(),
        notes: document.getElementById('payModalNotes').value.trim()
    };

    try {
        const res = await fetch(`/api/payrolls/${activePayroll.id}/payments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกการจ่ายเงินไม่สำเร็จ');
        activePayroll = data;
        closeModal('recordPaymentModal');
        notify('success', 'บันทึกการจ่ายเงินสำเร็จ', `อัปเดตสถานะการจ่ายเงินเดือน ${data.payroll_no} เรียบร้อยแล้ว`);
        await loadBankAccounts();
        openEditorView();
    } catch (err) {
        notify('error', 'บันทึกไม่สำเร็จ', err.message);
    }
}

async function deleteSalaryPayment(paymentId) {
    if (!activePayroll?.id || !confirm('ยืนยันยกเลิกรายการจ่ายเงินเดือนนี้? (ยอดบัญชีธนาคารที่ผูกไว้จะถูกคืนยอดกลับ)')) return;
    try {
        const res = await fetch(`/api/payrolls/${activePayroll.id}/payments/${paymentId}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'ลบรายการไม่สำเร็จ');
        activePayroll = data;
        notify('success', 'ยกเลิกการชำระเงินแล้ว', 'อัปเดตยอดคงค้างเรียบร้อย');
        await loadBankAccounts();
        openEditorView();
    } catch (err) {
        notify('error', 'ดำเนินการไม่สำเร็จ', err.message);
    }
}

// ============================================================================
// Payslips, SSO Form, Bank CSV, Duplicate, Delete
// ============================================================================
function printSinglePayslip(idx) {
    if (!activePayroll) return;
    const it = activePayroll.items[idx];
    if (!it) return;
    const previewPayroll = {
        ...activePayroll,
        payroll_no: activePayroll.payroll_no || 'DRAFT',
        period_start: document.getElementById('edPeriodStart').value,
        period_end: document.getElementById('edPeriodEnd').value,
        payment_date: document.getElementById('edPaymentDate').value,
        sso_rate: document.getElementById('edSsoRate').value
    };
    window.PayrollPayslip.openPayslipPreview(previewPayroll, [it], companyInfo, payrollSettings);
}

function printAllPayslips() {
    if (!activePayroll?.items?.length) return;
    window.PayrollPayslip.openPayslipPreview(activePayroll, activePayroll.items, companyInfo, payrollSettings);
}

async function printPayrollSlipsById(id) {
    try {
        const res = await fetch(`/api/payrolls/${id}`);
        if (!res.ok) throw new Error('ไม่พบข้อมูลงวดเงินเดือน');
        const detail = await res.json();
        window.PayrollPayslip.openPayslipPreview(detail, detail.items || [], companyInfo, payrollSettings);
    } catch (err) {
        notify('error', 'ออกสลิปไม่สำเร็จ', err.message);
    }
}

function openEditorSsoForm() {
    if (!activePayroll?.id) return;
    window.location.href = `sso.html?payroll_id=${activePayroll.id}`;
}

function downloadBankCsv() {
    if (!activePayroll?.id) return;
    window.location.href = `/api/payrolls/${activePayroll.id}/bank-export`;
}

async function duplicatePayroll(id) {
    try {
        const res = await fetch(`/api/payrolls/${id}/duplicate`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'สร้างซ้ำไม่สำเร็จ');
        notify('success', 'สร้างซ้ำเรียบร้อย', `สร้างงวด ${data.payroll_no} สำเร็จ`);
        await loadPayrolls();
    } catch (err) {
        notify('error', 'สร้างซ้ำไม่สำเร็จ', err.message);
    }
}

async function deletePayroll(id, no) {
    if (!confirm(`ยืนยันการลบงวดเงินเดือน ${no} หรือไม่?`)) return;
    try {
        const res = await fetch(`/api/payrolls/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('ลบข้อมูลไม่สำเร็จ');
        notify('success', 'ลบงวดเงินเดือนแล้ว', `ลบ ${no} ออกจากระบบเรียบร้อย`);
        await loadPayrolls();
    } catch (err) {
        notify('error', 'ลบไม่สำเร็จ', err.message);
    }
}

// ============================================================================
// Payroll & SSO Settings Modal
// ============================================================================
function openPayrollSettingsModal() {
    document.getElementById('setEmployerSsoNo').value = payrollSettings.employer_sso_no || '';
    document.getElementById('setEmployerBranchNo').value = payrollSettings.employer_branch_no || '000000';
    document.getElementById('setSsoOffice').value = payrollSettings.sso_office || '';
    document.getElementById('setDefaultSsoRate').value = payrollSettings.default_sso_rate ?? 5;
    document.getElementById('setSsoMinWage').value = payrollSettings.sso_min_wage ?? 1650;
    document.getElementById('setSsoMaxWage').value = payrollSettings.sso_max_wage ?? 15000;
    document.getElementById('setSignerName').value = payrollSettings.payslip_signer_name || '';
    document.getElementById('setSignerPos').value = payrollSettings.payslip_signer_position || 'ผู้มีอำนาจลงนาม';
    document.getElementById('setShowLogo').checked = payrollSettings.payslip_show_logo !== 0;
    document.getElementById('setShowCode').checked = payrollSettings.payslip_show_code !== 0;
    document.getElementById('setShowDept').checked = payrollSettings.payslip_show_department !== 0;
    document.getElementById('setShowPos').checked = payrollSettings.payslip_show_position !== 0;
    document.getElementById('setShowBank').checked = payrollSettings.payslip_show_bank !== 0;
    document.getElementById('setShowSig').checked = payrollSettings.payslip_show_signature !== 0;
    document.getElementById('payrollSettingsModal').style.display = 'flex';
}

async function savePayrollSettings() {
    const payload = {
        employer_sso_no: document.getElementById('setEmployerSsoNo').value.trim(),
        employer_branch_no: document.getElementById('setEmployerBranchNo').value.trim(),
        sso_office: document.getElementById('setSsoOffice').value.trim(),
        default_sso_rate: parseFloat(document.getElementById('setDefaultSsoRate').value) || 5,
        sso_min_wage: parseFloat(document.getElementById('setSsoMinWage').value) || 1650,
        sso_max_wage: parseFloat(document.getElementById('setSsoMaxWage').value) || 15000,
        payslip_signer_name: document.getElementById('setSignerName').value.trim(),
        payslip_signer_position: document.getElementById('setSignerPos').value.trim(),
        payslip_show_logo: document.getElementById('setShowLogo').checked,
        payslip_show_code: document.getElementById('setShowCode').checked,
        payslip_show_department: document.getElementById('setShowDept').checked,
        payslip_show_position: document.getElementById('setShowPos').checked,
        payslip_show_bank: document.getElementById('setShowBank').checked,
        payslip_show_signature: document.getElementById('setShowSig').checked
    };
    try {
        const res = await fetch('/api/payrolls/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกการตั้งค่าไม่สำเร็จ');
        payrollSettings = data.settings || {};
        closeModal('payrollSettingsModal');
        notify('success', 'บันทึกการตั้งค่าแล้ว', 'อัปเดตข้อมูลประกันสังคมและสลิปเงินเดือนเรียบร้อย');
    } catch (err) {
        notify('error', 'บันทึกไม่สำเร็จ', err.message);
    }
}
