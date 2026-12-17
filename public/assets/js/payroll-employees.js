/**
 * MAM DESIGN AND SERVICE - Employees Directory Frontend
 * Handles Employees CRUD, Search/Tabs, 10-per-page pagination, and auto Thai PIT / SSO preview.
 */

let allEmployees = [];
let payrollSettings = {};
let currentFilter = 'ALL';
let searchQuery = '';
let currentPage = 1;
let rowsPerPage = 10;

document.addEventListener('DOMContentLoaded', () => {
    initEmployeesPage();
});

async function initEmployeesPage() {
    setupListeners();
    await Promise.all([loadSettings(), loadEmployees()]);
}

function setupListeners() {
    document.querySelectorAll('.doc-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.doc-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFilter = btn.dataset.filter || 'ALL';
            currentPage = 1;
            renderEmployeesTable();
        });
    });

    const searchInput = document.getElementById('empSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            searchQuery = e.target.value.trim().toLowerCase();
            currentPage = 1;
            renderEmployeesTable();
        });
    }

    const perPageSel = document.getElementById('rowsPerPageSelect');
    if (perPageSel) {
        perPageSel.addEventListener('change', (e) => {
            rowsPerPage = e.target.value === 'ALL' ? 'ALL' : (parseInt(e.target.value, 10) || 10);
            currentPage = 1;
            renderEmployeesTable();
        });
    }
}

function notify(type, title, message) {
    if (typeof window.showToast === 'function') {
        window.showToast({ type, title, message, duration: 3200 });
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

async function loadSettings() {
    try {
        const res = await fetch('/api/payrolls/settings');
        if (res.ok) {
            const data = await res.json();
            payrollSettings = data.settings || {};
        }
    } catch (_) {}
}

async function loadEmployees() {
    const tbody = document.getElementById('employeesTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="text-center" style="padding:30px;color:#64748b;">กำลังโหลดข้อมูล...</td></tr>';
    try {
        const res = await fetch('/api/payrolls/employees');
        if (!res.ok) throw new Error('โหลดรายชื่อพนักงานไม่สำเร็จ');
        allEmployees = await res.json();
        updateEmployeeKpis();
        renderEmployeesTable();
    } catch (err) {
        if (tbody) tbody.innerHTML = `<tr><td colspan="8" class="text-center text-danger" style="padding:30px;">${esc(err.message)}</td></tr>`;
    }
}

function updateEmployeeKpis() {
    const total = allEmployees.length;
    const active = allEmployees.filter(e => e.status === 'ACTIVE').length;
    const prob = allEmployees.filter(e => e.status === 'PROBATION').length;
    const resigned = allEmployees.filter(e => e.status === 'RESIGNED').length;
    const ssoCount = allEmployees.filter(e => e.sso_enrolled && e.status !== 'RESIGNED').length;
    const salarySum = allEmployees
        .filter(e => e.status === 'ACTIVE' || e.status === 'PROBATION')
        .reduce((s, e) => s + (Number(e.base_salary) || 0), 0);

    document.getElementById('empKpiTotal').textContent = `${total} คน`;
    document.getElementById('empKpiActive').textContent = `${active + prob} คน`;
    document.getElementById('empKpiSso').textContent = `${ssoCount} คน`;
    document.getElementById('empKpiSalary').textContent = `฿ ${fmtMoney(salarySum)}`;

    document.getElementById('empCountAll').textContent = total;
    document.getElementById('empCountActive').textContent = active;
    document.getElementById('empCountProb').textContent = prob;
    document.getElementById('empCountResigned').textContent = resigned;
}

function getFilteredEmployees() {
    return allEmployees.filter(e => {
        if (currentFilter !== 'ALL' && e.status !== currentFilter) return false;
        if (searchQuery) {
            const hay = `${e.code || ''} ${e.prefix_th || ''} ${e.first_name_th || ''} ${e.last_name_th || ''} ${e.department || ''} ${e.position || ''} ${e.email || ''} ${e.phone || ''}`.toLowerCase();
            if (!hay.includes(searchQuery)) return false;
        }
        return true;
    });
}

function statusBadgeHtml(status) {
    if (status === 'ACTIVE') return '<span class="payroll-status-badge payroll-status-paid">พนักงาน</span>';
    if (status === 'PROBATION') return '<span class="payroll-status-badge payroll-status-partial">ทดลองงาน</span>';
    if (status === 'WAITING') return '<span class="payroll-status-badge payroll-status-pending">รอเริ่มงาน</span>';
    return '<span class="payroll-status-badge payroll-status-draft">พ้นสภาพ</span>';
}

function renderEmployeesTable() {
    const tbody = document.getElementById('employeesTableBody');
    const footer = document.getElementById('contactsPaginationFooter');
    if (!tbody) return;

    const list = getFilteredEmployees();
    const totalItems = list.length;

    if (totalItems === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center" style="padding:44px;color:#94a3b8;">
                    <div style="font-size:15px;font-weight:600;color:#475569;">ยังไม่มีรายชื่อพนักงาน</div>
                    <div style="font-size:13px;margin-top:4px;">กดปุ่ม <strong>"+ เพิ่มพนักงานใหม่"</strong> ด้านบนเพื่อเพิ่มข้อมูลพนักงาน</div>
                </td>
            </tr>`;
        if (footer) footer.style.display = 'none';
        return;
    }

    if (footer) footer.style.display = 'flex';
    const perPage = rowsPerPage === 'ALL' ? totalItems : rowsPerPage;
    const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * perPage;
    const endIdx = Math.min(startIdx + perPage, totalItems);
    const slice = rowsPerPage === 'ALL' ? list : list.slice(startIdx, endIdx);

    const infoText = document.getElementById('paginationInfoText');
    if (infoText) infoText.textContent = `แสดง ${startIdx + 1} - ${endIdx} จากทั้งหมด ${totalItems} รายการ (หน้า ${currentPage}/${totalPages})`;
    renderPaginationControls(totalPages);

    tbody.innerHTML = slice.map(e => {
        const fullName = [e.prefix_th, e.first_name_th, e.last_name_th].filter(Boolean).join(' ');
        const ssoLabel = e.sso_enrolled ? 'ขึ้นสิทธิ์ ปกส.' : 'ไม่ขึ้นสิทธิ์ ปกส.';
        return `
            <tr>
                <td><span class="emp-code-pill">${esc(e.code)}</span></td>
                <td>
                    <div style="font-weight:600;color:#0f172a;">${esc(fullName)}</div>
                    <div style="font-size:11.5px;color:#64748b;">${esc(e.position || '-')} • ${e.employment_type === 'DAILY' ? 'รายวัน' : 'รายเดือน'}</div>
                </td>
                <td>${esc(e.department || '-')}</td>
                <td>
                    <div style="font-size:12.5px;color:#0284c7;">${esc(e.email || '-')}</div>
                    <div style="font-size:11.5px;color:#64748b;">${esc(e.phone || '')}</div>
                </td>
                <td class="text-right" style="font-family:monospace;font-weight:700;">฿ ${fmtMoney(e.base_salary)}</td>
                <td>
                    <div style="font-size:12px;color:${e.sso_enrolled ? '#059669' : '#64748b'};font-weight:600;">${ssoLabel}</div>
                    <div style="font-size:11px;color:#64748b;">หัก ณ ที่จ่าย: ฿${fmtMoney(e.wht_monthly_amount)}</div>
                </td>
                <td>${statusBadgeHtml(e.status)}</td>
                <td style="text-align:center;white-space:nowrap;">
                    <div style="display:inline-flex;gap:6px;">
                        <button type="button" class="payroll-action-btn primary" onclick="openEmployeeModal(${e.id})">แก้ไข</button>
                        <button type="button" class="payroll-action-btn danger" onclick="deleteEmployee(${e.id}, '${esc(fullName)}')">ลบ</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

function renderPaginationControls(totalPages) {
    const container = document.getElementById('paginationControls');
    if (!container) return;
    if (totalPages <= 1 || rowsPerPage === 'ALL') {
        container.innerHTML = '';
        return;
    }
    let html = `<button type="button" class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="goToPage(1)">&laquo;</button>`;
    html += `<button type="button" class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="goToPage(${currentPage - 1})">&lsaquo; ก่อนหน้า</button>`;

    let startP = Math.max(1, currentPage - 2);
    let endP = Math.min(totalPages, currentPage + 2);
    if (currentPage <= 3) endP = Math.min(totalPages, 5);
    if (currentPage >= totalPages - 2) startP = Math.max(1, totalPages - 4);
    for (let p = startP; p <= endP; p++) {
        html += `<button type="button" class="page-btn ${p === currentPage ? 'active' : ''}" onclick="goToPage(${p})">${p}</button>`;
    }
    html += `<button type="button" class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="goToPage(${currentPage + 1})">ถัดไป &rsaquo;</button>`;
    html += `<button type="button" class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="goToPage(${totalPages})">&raquo;</button>`;
    container.innerHTML = html;
}

window.goToPage = function(p) {
    currentPage = p;
    renderEmployeesTable();
    const wrap = document.getElementById('contactsTableWrapper');
    if (wrap) wrap.scrollTo({ top: 0, behavior: 'smooth' });
};

// ============================================================================
// Add / Edit Employee Modal
// ============================================================================
function openEmployeeModal(id = null) {
    const form = document.getElementById('employeeForm');
    form.reset();
    document.getElementById('empId').value = '';

    if (id) {
        const emp = allEmployees.find(e => Number(e.id) === Number(id));
        if (!emp) return;
        document.getElementById('empModalTitle').textContent = `แก้ไขข้อมูลพนักงาน: ${emp.code}`;
        document.getElementById('empId').value = emp.id;
        document.getElementById('empCode').value = emp.code || '';
        document.getElementById('empPrefixTh').value = emp.prefix_th || 'นาย';
        document.getElementById('empFirstNameTh').value = emp.first_name_th || '';
        document.getElementById('empLastNameTh').value = emp.last_name_th || '';
        document.getElementById('empNicknameTh').value = emp.nickname_th || '';
        document.getElementById('empPrefixEn').value = emp.prefix_en || 'Mr.';
        document.getElementById('empFirstNameEn').value = emp.first_name_en || '';
        document.getElementById('empLastNameEn').value = emp.last_name_en || '';
        document.getElementById('empIdCard').value = emp.id_card_no || '';
        document.getElementById('empNationality').value = emp.nationality || 'ไทย';
        document.getElementById('empDocLang').value = emp.doc_language || 'TH';
        document.getElementById('empPhone').value = emp.phone || '';
        document.getElementById('empEmail').value = emp.email || '';
        document.getElementById('empLineId').value = emp.line_id || '';
        document.getElementById('empEmergency').value = emp.emergency_contact_name || '';
        document.getElementById('empAddress').value = emp.address || '';
        document.getElementById('empDepartment').value = emp.department || 'จัดการทั่วไป';
        document.getElementById('empPosition').value = emp.position || '';
        document.getElementById('empHireDate').value = emp.hire_date || '';
        document.getElementById('empProbationDays').value = emp.probation_days ?? 90;
        document.getElementById('empProbationEnd').value = emp.probation_end_date || '';
        document.getElementById('empStatus').value = emp.status || 'ACTIVE';
        document.getElementById('empBirthDate').value = emp.birth_date || '';
        document.getElementById('empType').value = emp.employment_type || 'MONTHLY';
        document.getElementById('empBaseSalary').value = emp.base_salary || 0;
        document.getElementById('empSsoEnrolled').value = emp.sso_enrolled ? '1' : '0';
        document.getElementById('empSsoFixed').value = emp.sso_fixed_amount !== null && emp.sso_fixed_amount !== undefined ? emp.sso_fixed_amount : '';
        document.getElementById('empWhtCondition').value = emp.wht_condition || '1';
        document.getElementById('empWhtAuto').checked = Boolean(emp.wht_auto_calc);
        document.getElementById('empWhtMonthly').value = emp.wht_monthly_amount || 0;
        document.getElementById('empPayChannel').value = emp.payment_channel || 'TRANSFER';
        document.getElementById('empBankName').value = emp.bank_name || '';
        document.getElementById('empBankAccNo').value = emp.bank_account_no || '';
        document.getElementById('empBankAccType').value = emp.bank_account_type || 'SAVINGS';
        document.getElementById('empBankBranch').value = emp.bank_branch || '';
        document.getElementById('empNotes').value = emp.notes || '';
    } else {
        document.getElementById('empModalTitle').textContent = '+ เพิ่มพนักงานใหม่';
        document.getElementById('empHireDate').value = new Date().toISOString().slice(0, 10);
        document.getElementById('empProbationDays').value = '90';
        document.getElementById('empSsoEnrolled').value = '1';
        document.getElementById('empWhtAuto').checked = true;
        calcProbationEnd();
    }

    recalcEmpTaxAndSso();
    document.getElementById('employeeModal').style.display = 'flex';
}

function closeEmployeeModal() {
    document.getElementById('employeeModal').style.display = 'none';
}

function calcProbationEnd() {
    const hireDate = document.getElementById('empHireDate').value;
    const days = parseInt(document.getElementById('empProbationDays').value, 10) || 0;
    if (!hireDate || days <= 0) return;
    const d = new Date(`${hireDate}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return;
    d.setUTCDate(d.getUTCDate() + days);
    document.getElementById('empProbationEnd').value = d.toISOString().slice(0, 10);
}

let taxTimer = null;
function recalcEmpTaxAndSso() {
    const salary = parseFloat(document.getElementById('empBaseSalary').value) || 0;
    const ssoEnrolled = document.getElementById('empSsoEnrolled').value === '1';
    const fixedSsoStr = document.getElementById('empSsoFixed').value.trim();
    const whtAuto = document.getElementById('empWhtAuto').checked;
    const whtInput = document.getElementById('empWhtMonthly');
    whtInput.readOnly = whtAuto;
    whtInput.style.background = whtAuto ? '#f1f5f9' : '#ffffff';

    clearTimeout(taxTimer);
    taxTimer = setTimeout(async () => {
        try {
            const res = await fetch('/api/payrolls/employees/calculate-tax', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    base_salary: salary,
                    sso_enrolled: ssoEnrolled,
                    sso_amount: fixedSsoStr !== '' ? Number(fixedSsoStr) : ''
                })
            });
            if (!res.ok) return;
            const d = await res.json();
            document.getElementById('txAnnual').textContent = `฿ ${fmtMoney(d.annualIncome)}`;
            document.getElementById('txExpense').textContent = `฿ ${fmtMoney(d.expenseDeduction)}`;
            document.getElementById('txAllow').textContent = `฿ ${fmtMoney((d.personalAllowance || 60000) + (d.annualSso || 0))}`;
            document.getElementById('txNet').textContent = `฿ ${fmtMoney(d.netTaxableIncome)}`;
            if (whtAuto) {
                whtInput.value = Number(d.monthlyWht || 0).toFixed(2);
            }
            if (fixedSsoStr === '' && ssoEnrolled) {
                document.getElementById('empSsoFixed').placeholder = `อัตโนมัติ (฿${d.sso_monthly || 0}/เดือน)`;
            } else if (!ssoEnrolled) {
                document.getElementById('empSsoFixed').placeholder = 'ไม่ขึ้นสิทธิ์ (฿0)';
            }
        } catch (_) {}
    }, 120);
}

async function submitEmployeeForm() {
    const firstName = document.getElementById('empFirstNameTh').value.trim();
    if (!firstName) {
        notify('warning', 'ข้อมูลไม่ครบ', 'กรุณาระบุชื่อพนักงาน');
        document.getElementById('empFirstNameTh').focus();
        return;
    }

    const id = document.getElementById('empId').value;
    const fixedSsoVal = document.getElementById('empSsoFixed').value.trim();
    const payload = {
        code: document.getElementById('empCode').value.trim(),
        prefix_th: document.getElementById('empPrefixTh').value,
        first_name_th: firstName,
        last_name_th: document.getElementById('empLastNameTh').value.trim(),
        nickname_th: document.getElementById('empNicknameTh').value.trim(),
        prefix_en: document.getElementById('empPrefixEn').value,
        first_name_en: document.getElementById('empFirstNameEn').value.trim(),
        last_name_en: document.getElementById('empLastNameEn').value.trim(),
        id_card_no: document.getElementById('empIdCard').value.trim(),
        nationality: document.getElementById('empNationality').value.trim() || 'ไทย',
        doc_language: document.getElementById('empDocLang').value,
        phone: document.getElementById('empPhone').value.trim(),
        email: document.getElementById('empEmail').value.trim(),
        line_id: document.getElementById('empLineId').value.trim(),
        emergency_contact_name: document.getElementById('empEmergency').value.trim(),
        address: document.getElementById('empAddress').value.trim(),
        department: document.getElementById('empDepartment').value.trim() || 'จัดการทั่วไป',
        position: document.getElementById('empPosition').value.trim(),
        hire_date: document.getElementById('empHireDate').value,
        probation_days: parseInt(document.getElementById('empProbationDays').value, 10) || 0,
        probation_end_date: document.getElementById('empProbationEnd').value,
        status: document.getElementById('empStatus').value,
        birth_date: document.getElementById('empBirthDate').value,
        employment_type: document.getElementById('empType').value,
        base_salary: parseFloat(document.getElementById('empBaseSalary').value) || 0,
        sso_enrolled: document.getElementById('empSsoEnrolled').value === '1',
        sso_fixed_amount: fixedSsoVal !== '' ? parseFloat(fixedSsoVal) : null,
        wht_condition: document.getElementById('empWhtCondition').value,
        wht_auto_calc: document.getElementById('empWhtAuto').checked,
        wht_monthly_amount: parseFloat(document.getElementById('empWhtMonthly').value) || 0,
        payment_channel: document.getElementById('empPayChannel').value,
        bank_name: document.getElementById('empBankName').value,
        bank_account_no: document.getElementById('empBankAccNo').value.trim(),
        bank_account_type: document.getElementById('empBankAccType').value,
        bank_branch: document.getElementById('empBankBranch').value.trim(),
        notes: document.getElementById('empNotes').value.trim()
    };

    try {
        const res = await fetch(id ? `/api/payrolls/employees/${id}` : '/api/payrolls/employees', {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกข้อมูลพนักงานไม่สำเร็จ');
        closeEmployeeModal();
        notify('success', id ? 'แก้ไขข้อมูลสำเร็จ' : 'เพิ่มพนักงานสำเร็จ', `บันทึกข้อมูล ${data.code} เรียบร้อยแล้ว`);
        await loadEmployees();
    } catch (err) {
        notify('error', 'บันทึกไม่สำเร็จ', err.message);
    }
}

async function deleteEmployee(id, name) {
    if (!confirm(`ยืนยันการลบพนักงาน "${name}" ออกจากระบบหรือไม่?`)) return;
    try {
        const res = await fetch(`/api/payrolls/employees/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('ลบพนักงานไม่สำเร็จ');
        notify('success', 'ลบพนักงานเรียบร้อย', `ลบ ${name} แล้ว`);
        await loadEmployees();
    } catch (err) {
        notify('error', 'ลบไม่สำเร็จ', err.message);
    }
}
