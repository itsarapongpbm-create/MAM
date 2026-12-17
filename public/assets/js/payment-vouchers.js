/**
 * FlowAccount Advance Parity — Payment Vouchers / Payment Slips (เตรียมจ่ายเงิน / ใบสำคัญจ่าย)
 * รวมหลายรายการค่าใช้จ่ายที่ค้างชำระมาสร้างใบเตรียมจ่าย 1 ใบ และบันทึกจ่ายเงินทั้งชุดพร้อมตัดยอดบัญชีธนาคาร
 */
document.addEventListener('DOMContentLoaded', () => {
    const tbody = document.getElementById('pvTableBody');
    const searchInput = document.getElementById('pvSearchInput');
    const tabBtns = document.querySelectorAll('.doc-tab-btn');
    const createModal = document.getElementById('createPvModal');

    let allVouchers = [];
    let unpaidExpenses = [];
    let currentFilter = 'ALL';

    const fmt = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    async function loadVouchers() {
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:#64748b;">กำลังโหลดรายการใบเตรียมจ่าย...</td></tr>';
        try {
            const res = await fetch('/api/payment-vouchers');
            if (!res.ok) throw new Error('โหลดข้อมูลไม่สำเร็จ');
            allVouchers = await res.json();
            updateKpis();
            renderTable();
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:32px; color:#dc2626;">${esc(err.message)}</td></tr>`;
        }
    }

    function updateKpis() {
        const waiting = allVouchers.filter(v => v.status === 'WAITING');
        const paid = allVouchers.filter(v => v.status === 'PAID');
        const cancelled = allVouchers.filter(v => v.status === 'CANCELLED');
        const active = allVouchers.filter(v => v.status !== 'CANCELLED');
        const sum = (arr) => arr.reduce((s, v) => s + (Number(v.net_pay_amount) || 0), 0);

        const set = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        set('kpiTotalCount', `${active.length} รายการ`);
        set('kpiTotalAmount', `รวม ฿ ${fmt(sum(active))}`);
        set('kpiWaitingCount', `${waiting.length} รายการ`);
        set('kpiWaitingAmount', `฿ ${fmt(sum(waiting))}`);
        set('kpiPaidCount', `${paid.length} รายการ`);
        set('kpiPaidAmount', `฿ ${fmt(sum(paid))}`);

        tabBtns.forEach(b => {
            const f = b.dataset.filter;
            if (f === 'ALL') b.textContent = `ทั้งหมด (${allVouchers.length})`;
            else if (f === 'WAITING') b.textContent = `รอชำระเงิน (${waiting.length})`;
            else if (f === 'PAID') b.textContent = `ชำระเงินแล้ว (${paid.length})`;
            else if (f === 'CANCELLED') b.textContent = `ยกเลิก (${cancelled.length})`;
        });
    }

    function renderTable() {
        const q = (searchInput?.value || '').trim().toLowerCase();
        const list = allVouchers.filter(v => {
            if (currentFilter !== 'ALL' && v.status !== currentFilter) return false;
            if (q && !`${v.doc_number} ${v.vendor_name} ${v.remarks || ''}`.toLowerCase().includes(q)) return false;
            return true;
        });

        if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:42px; color:#94a3b8;">ยังไม่มีใบเตรียมจ่าย — คลิก "+ สร้างใบเตรียมจ่าย" เพื่อรวมบิลค่าใช้จ่ายที่รอชำระ</td></tr>';
            return;
        }

        tbody.innerHTML = list.map((v, idx) => {
            const isBottom = list.length > 2 && idx >= list.length - 2;
            const isPaid = v.status === 'PAID';
            const isCancelled = v.status === 'CANCELLED';
            const btnClass = isPaid ? 'split-approved' : (isCancelled ? 'split-rejected' : 'split-waiting');
            const btnText = isPaid ? 'ชำระเงินแล้ว' : (isCancelled ? 'ยกเลิก' : 'รอชำระเงิน');
            const expNumbers = (v.items || []).map(i => i.expense_doc_number).filter(Boolean).join(', ');

            const statusMenu = (!isPaid && !isCancelled)
                ? `
                    <button type="button" class="status-menu-item text-success btn-pv-pay" data-id="${v.id}">บันทึกการชำระเงิน (ปิดยอดทุกบิล)</button>
                    <div class="status-menu-divider"></div>
                    <button type="button" class="status-menu-item text-danger btn-pv-cancel" data-id="${v.id}" data-num="${esc(v.doc_number)}">ยกเลิกใบเตรียมจ่าย</button>
                `
                : `<div style="padding:8px 14px; font-size:12px; color:#64748b;">${isPaid ? `ชำระเมื่อ ${esc(v.paid_date || '-')} (${esc(v.payment_method || '-')})` : 'เอกสารถูกยกเลิกแล้ว'}</div>`;

            return `
                <tr>
                    <td>${esc(v.pay_before_date || v.issue_date)}</td>
                    <td>
                        <strong style="color:${isCancelled ? '#94a3b8' : '#7D0A0A'}; ${isCancelled ? 'text-decoration:line-through;' : ''}">${esc(v.doc_number)}</strong>
                        <div style="font-size:11px; color:#64748b;">รวม ${v.item_count || 0} บิล: ${esc(expNumbers)}</div>
                    </td>
                    <td><strong style="color:#1e293b;">${esc(v.vendor_name)}</strong></td>
                    <td style="text-align:right; padding-right:16px;"><strong style="color:#059669;">฿ ${fmt(v.net_pay_amount)}</strong></td>
                    <td style="font-size:12.5px; color:#475569;">${esc(v.payment_method || '-')}</td>
                    <td class="text-center">
                        <div class="status-split-btn-group ${btnClass}">
                            <button type="button" class="status-split-main" onclick="toggleSmartDropdown(this, event)"><span>${btnText}</span></button>
                            <button type="button" class="status-split-toggle" onclick="toggleSmartDropdown(this, event)">
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                            </button>
                            <div class="status-dropdown-menu ${isBottom ? 'dropup' : ''}" style="display:none;">${statusMenu}</div>
                        </div>
                    </td>
                    <td class="text-center">
                        <div class="action-dropdown-container">
                            <button type="button" class="btn-action-more" onclick="toggleSmartDropdown(this, event, '.action-menu-dropdown', '.action-dropdown-container')">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="2.5"></circle><circle cx="19" cy="12" r="2.5"></circle><circle cx="5" cy="12" r="2.5"></circle></svg>
                            </button>
                            <div class="action-menu-dropdown ${isBottom ? 'dropup' : ''}" style="display:none;">
                                <a href="../documents/print.html?id=${v.id}&type=payment_voucher_batch" target="_blank" class="action-menu-item">พิมพ์ใบสำคัญจ่าย (A4)</a>
                                ${!isPaid && !isCancelled ? `<button type="button" class="action-menu-item text-success btn-pv-pay" data-id="${v.id}">บันทึกจ่ายเงิน</button>` : ''}
                                <button type="button" class="action-menu-item text-danger btn-pv-del" data-id="${v.id}" data-num="${esc(v.doc_number)}">ลบรายการ</button>
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.btn-pv-pay').forEach(btn => btn.addEventListener('click', () => {
            const v = allVouchers.find(x => String(x.id) === String(btn.dataset.id));
            if (!v || typeof window.openFlowPaymentModal !== 'function') return;
            window.openFlowPaymentModal({
                mode: 'voucher',
                id: v.id,
                docNumber: v.doc_number,
                partyName: `${v.vendor_name} (${v.item_count} บิล)`,
                grandTotal: v.net_pay_amount,
                balanceDue: v.net_pay_amount,
                submitLabel: 'ยืนยันจ่ายเงินทั้งชุด',
                onSuccess: () => loadVouchers()
            });
        }));
        tbody.querySelectorAll('.btn-pv-cancel').forEach(btn => btn.addEventListener('click', async () => {
            if (!confirm(`ยืนยันยกเลิกใบเตรียมจ่าย ${btn.dataset.num}?`)) return;
            const res = await fetch(`/api/payment-vouchers/${btn.dataset.id}/cancel`, { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('ยกเลิกสำเร็จ', `ยกเลิก ${btn.dataset.num} แล้ว`, 'warning'); loadVouchers(); }
            else window.showToast?.('ยกเลิกไม่สำเร็จ', data.error || 'ไม่สามารถยกเลิกใบเตรียมจ่ายได้', 'error');
        }));
        tbody.querySelectorAll('.btn-pv-del').forEach(btn => btn.addEventListener('click', async () => {
            if (!confirm(`ยืนยันลบใบเตรียมจ่าย ${btn.dataset.num}?`)) return;
            const res = await fetch(`/api/payment-vouchers/${btn.dataset.id}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('ลบสำเร็จ', `ลบ ${btn.dataset.num} แล้ว`, 'info'); loadVouchers(); }
            else window.showToast?.('ลบไม่สำเร็จ', data.error || 'ไม่สามารถลบใบเตรียมจ่ายได้', 'error');
        }));
    }

    // Create Payment Voucher Modal Logic
    async function openCreateModal() {
        if (!createModal) return;
        document.getElementById('pvIssueDate').value = new Date().toISOString().split('T')[0];
        document.getElementById('pvPayBeforeDate').value = new Date().toISOString().split('T')[0];
        document.getElementById('pvRemarks').value = '';
        createModal.classList.add('open');

        const listBody = document.getElementById('pvExpListBody');
        listBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#64748b;">กำลังโหลดค่าใช้จ่ายค้างชำระ...</td></tr>';

        try {
            const res = await fetch('/api/expenses?limit=200');
            const data = res.ok ? await res.json() : [];
            const rows = Array.isArray(data) ? data : (data.expenses || []);
            unpaidExpenses = rows.filter(e => !['PAID', 'CANCELLED'].includes(e.payment_status));
        } catch (_) { unpaidExpenses = []; }

        const vendorSel = document.getElementById('pvVendorFilter');
        const vendors = [...new Set(unpaidExpenses.map(e => e.vendor_name).filter(Boolean))];
        vendorSel.innerHTML = `<option value="ALL">ผู้จำหน่ายทั้งหมด (${unpaidExpenses.length} บิล)</option>`
            + vendors.map(v => `<option value="${esc(v)}">${esc(v)} (${unpaidExpenses.filter(e => e.vendor_name === v).length} บิล)</option>`).join('');

        renderExpensePicker();
    }

    function renderExpensePicker() {
        const listBody = document.getElementById('pvExpListBody');
        const filterVendor = document.getElementById('pvVendorFilter').value;
        const rows = filterVendor === 'ALL' ? unpaidExpenses : unpaidExpenses.filter(e => e.vendor_name === filterVendor);
        if (rows.length === 0) {
            listBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#94a3b8;">ไม่พบค่าใช้จ่ายที่รอชำระเงิน</td></tr>';
            updatePickerSum();
            return;
        }
        listBody.innerHTML = rows.map(e => {
            const amt = Number(e.balance_due) > 0 ? Number(e.balance_due) : Number(e.net_total || 0);
            return `
                <tr>
                    <td style="text-align:center;"><input type="checkbox" class="pv-exp-chk" value="${e.id}" data-amt="${amt}"></td>
                    <td><strong>${esc(e.doc_number)}</strong></td>
                    <td>${esc(e.vendor_name)}</td>
                    <td>${esc(e.due_date || e.transaction_date || '-')}</td>
                    <td style="text-align:right; font-weight:600; color:#059669;">฿ ${fmt(amt)}</td>
                </tr>
            `;
        }).join('');
        listBody.querySelectorAll('.pv-exp-chk').forEach(cb => cb.addEventListener('change', updatePickerSum));
        updatePickerSum();
    }

    function updatePickerSum() {
        const checked = Array.from(document.querySelectorAll('.pv-exp-chk:checked'));
        const sum = checked.reduce((s, c) => s + (parseFloat(c.dataset.amt) || 0), 0);
        document.getElementById('pvSelectedCount').textContent = checked.length;
        document.getElementById('pvSelectedTotal').textContent = `฿ ${fmt(sum)}`;
    }

    document.getElementById('btnOpenCreatePv')?.addEventListener('click', openCreateModal);
    document.getElementById('btnCloseCreatePv')?.addEventListener('click', () => createModal?.classList.remove('open'));
    document.getElementById('btnCancelCreatePv')?.addEventListener('click', () => createModal?.classList.remove('open'));
    document.getElementById('pvVendorFilter')?.addEventListener('change', renderExpensePicker);

    document.getElementById('btnSubmitCreatePv')?.addEventListener('click', async () => {
        const ids = Array.from(document.querySelectorAll('.pv-exp-chk:checked')).map(c => Number(c.value));
        if (ids.length === 0) {
            window.showToast?.('แจ้งเตือน', 'กรุณาเลือกรายการค่าใช้จ่ายอย่างน้อย 1 รายการ', 'warning');
            return;
        }
        const btn = document.getElementById('btnSubmitCreatePv');
        btn.disabled = true;
        try {
            const res = await fetch('/api/payment-vouchers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    issue_date: document.getElementById('pvIssueDate').value,
                    pay_before_date: document.getElementById('pvPayBeforeDate').value,
                    expense_ids: ids,
                    remarks: document.getElementById('pvRemarks').value.trim()
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'สร้างใบเตรียมจ่ายไม่สำเร็จ');
            window.showToast?.('สร้างสำเร็จ', data.message, 'success');
            createModal.classList.remove('open');
            loadVouchers();
        } catch (err) {
            window.showToast?.('เกิดข้อผิดพลาด', err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    tabBtns.forEach(b => b.addEventListener('click', () => {
        currentFilter = b.dataset.filter;
        tabBtns.forEach(x => x.classList.toggle('active', x === b));
        renderTable();
    }));
    searchInput?.addEventListener('input', renderTable);
    document.addEventListener('click', () => {
        document.querySelectorAll('.status-dropdown-menu, .action-menu-dropdown').forEach(m => { m.classList.remove('active'); m.style.display = 'none'; });
    });

    loadVouchers();
});
