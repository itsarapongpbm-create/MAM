/**
 * FlowAccount Advance Parity — Credit Notes (CN) & Debit Notes (DN) List Controller
 * รองรับทั้ง ใบลดหนี้/ใบกำกับภาษี (CREDIT_NOTE) และ ใบเพิ่มหนี้/ใบกำกับภาษี (DEBIT_NOTE)
 */
document.addEventListener('DOMContentLoaded', () => {
    const DOC_TYPE = window.NOTE_DOC_TYPE || 'CREDIT_NOTE';
    const isCN = DOC_TYPE === 'CREDIT_NOTE';
    const EDITOR_PAGE = isCN ? 'credit-note-new.html' : 'debit-note-new.html';
    const DOC_LABEL = isCN ? 'ใบลดหนี้' : 'ใบเพิ่มหนี้';

    const tbody = document.querySelector('.data-table tbody');
    const searchInput = document.querySelector('.doc-search-box input');
    const tabBtns = document.querySelectorAll('.doc-tab-btn');

    let allDocs = [];
    let currentFilter = 'ALL';

    const fmt = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    async function loadDocs() {
        if (!tbody) return;
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:32px; color:#64748b;">กำลังโหลดรายการ${DOC_LABEL}...</td></tr>`;
        try {
            const res = await fetch(`/api/documents?doc_type=${DOC_TYPE}`);
            if (!res.ok) throw new Error('โหลดข้อมูลไม่สำเร็จ');
            allDocs = await res.json();
            updateKpis();
            renderTable();
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:32px; color:#dc2626;">${esc(err.message)}</td></tr>`;
        }
    }

    function updateKpis() {
        const active = allDocs.filter(d => d.status !== 'CANCELLED');
        const waiting = allDocs.filter(d => ['ISSUED', 'PARTIAL_PAID', 'WAITING'].includes(d.status));
        const settled = allDocs.filter(d => ['PAID', 'REFUNDED'].includes(d.status));
        const draft = allDocs.filter(d => d.status === 'DRAFT');
        const cancelled = allDocs.filter(d => d.status === 'CANCELLED');

        const sum = (arr) => arr.reduce((s, d) => s + (Number(d.grand_total) || 0), 0);
        const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

        setTxt('kpiTotalCount', `${active.length} รายการ`);
        setTxt('kpiTotalAmount', `รวมมูลค่า ฿ ${fmt(sum(active))}`);
        setTxt('kpiWaitingCount', `${waiting.length} รายการ`);
        setTxt('kpiWaitingAmount', `฿ ${fmt(sum(waiting))}`);
        setTxt('kpiSettledCount', `${settled.length} รายการ`);
        setTxt('kpiSettledAmount', `฿ ${fmt(sum(settled))}`);
        setTxt('kpiDraftCount', `${draft.length} รายการ`);
        setTxt('kpiDraftAmount', `฿ ${fmt(sum(draft))}`);

        tabBtns.forEach(btn => {
            const f = btn.dataset.filter;
            if (f === 'ALL') btn.textContent = `ทั้งหมด (${allDocs.length})`;
            else if (f === 'DRAFT') btn.textContent = `ฉบับร่าง (${draft.length})`;
            else if (f === 'WAITING') btn.textContent = `${isCN ? 'รอคืนเงิน' : 'รอเก็บเงิน'} (${waiting.length})`;
            else if (f === 'SETTLED') btn.textContent = `${isCN ? 'คืนเงินแล้ว' : 'เก็บเงินแล้ว'} (${settled.length})`;
            else if (f === 'CANCELLED') btn.textContent = `ยกเลิก (${cancelled.length})`;
        });
    }

    function renderTable() {
        const q = (searchInput?.value || '').trim().toLowerCase();
        const filtered = allDocs.filter(d => {
            if (currentFilter === 'DRAFT' && d.status !== 'DRAFT') return false;
            if (currentFilter === 'WAITING' && !['ISSUED', 'PARTIAL_PAID', 'WAITING'].includes(d.status)) return false;
            if (currentFilter === 'SETTLED' && !['PAID', 'REFUNDED'].includes(d.status)) return false;
            if (currentFilter === 'CANCELLED' && d.status !== 'CANCELLED') return false;
            if (q) {
                const hay = `${d.doc_number || ''} ${d.customer_name || ''} ${d.ref_doc_number || ''} ${d.reason_text || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:42px; color:#94a3b8;">ยังไม่มีรายการ${DOC_LABEL} — คลิก "+ สร้าง${DOC_LABEL}ใหม่" เพื่อเริ่มต้น</td></tr>`;
            return;
        }

        tbody.innerHTML = filtered.map((d, idx) => {
            const isBottom = filtered.length > 2 && idx >= filtered.length - 2;
            const docNum = d.doc_number || '(ฉบับร่าง)';
            const isSettled = ['PAID', 'REFUNDED'].includes(d.status);
            const isCancelled = d.status === 'CANCELLED';
            const isDraft = d.status === 'DRAFT';

            let btnClass = 'split-waiting';
            let btnText = isCN ? 'รอคืนเงิน' : 'รอเก็บเงิน';
            if (isSettled) { btnClass = 'split-approved'; btnText = isCN ? 'คืนเงินแล้ว' : 'เก็บเงินแล้ว'; }
            else if (isCancelled) { btnClass = 'split-rejected'; btnText = 'ยกเลิก'; }
            else if (isDraft) { btnClass = 'split-draft'; btnText = 'ฉบับร่าง'; }
            else if (d.status === 'PARTIAL_PAID') { btnText = 'แบ่งจ่าย'; }

            let menuItems = '';
            if (isDraft) {
                menuItems = `
                    <button type="button" class="status-menu-item text-success btn-note-action" data-action="issue" data-id="${d.id}" data-num="${esc(docNum)}">ออก${DOC_LABEL}จริง</button>
                `;
            } else if (!isCancelled && !isSettled) {
                menuItems = `
                    <button type="button" class="status-menu-item text-success btn-note-pay" data-id="${d.id}">${isCN ? 'บันทึกการคืนเงิน' : 'บันทึกรับชำระเงิน'}</button>
                    <div class="status-menu-divider"></div>
                    <button type="button" class="status-menu-item text-danger btn-note-action" data-action="cancel" data-id="${d.id}" data-num="${esc(docNum)}" data-customer="${esc(d.customer_name)}" data-total="${d.grand_total || 0}">ยกเลิกเอกสาร</button>
                `;
            } else {
                menuItems = `
                    <button type="button" class="status-menu-item btn-note-reset" data-id="${d.id}" data-num="${esc(docNum)}">รีเซ็ตสถานะ</button>
                    ${!isCancelled ? `<button type="button" class="status-menu-item text-danger btn-note-action" data-action="cancel" data-id="${d.id}" data-num="${esc(docNum)}" data-customer="${esc(d.customer_name)}" data-total="${d.grand_total || 0}">ยกเลิกเอกสาร</button>` : ''}
                `;
            }

            return `
                <tr>
                    <td class="text-center"><input type="checkbox"></td>
                    <td>
                        <div class="doc-number-cell" style="display:flex; align-items:center; gap:6px;">
                            <a href="${EDITOR_PAGE}?id=${d.id}" class="doc-link" style="font-weight:700; color:${isCancelled ? '#94a3b8' : '#7D0A0A'}; ${isCancelled ? 'text-decoration:line-through;' : ''}">${esc(docNum)}</a>
                            <button type="button" class="btn-related-doc btn-open-hist" data-id="${d.id}" title="ดูประวัติเอกสารและสายโซ่เชื่อมโยง">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                            </button>
                        </div>
                        ${d.reason_text ? `<div style="font-size:11px; color:#64748b; max-width:200px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${esc(d.reason_text)}">${esc(d.reason_text)}</div>` : ''}
                    </td>
                    <td>${esc(d.issue_date || '-')}</td>
                    <td>
                        ${d.ref_doc_number
                            ? `<a href="invoice-new.html?id=${encodeURIComponent(d.ref_doc_number)}" style="font-size:12px; color:#1e40af; background:#eff6ff; padding:2px 7px; border-radius:4px; text-decoration:none; font-weight:600;">${esc(d.ref_doc_number)}</a>`
                            : '<span style="color:#94a3b8;">-</span>'}
                    </td>
                    <td><strong style="color:#1e293b;">${esc(d.customer_name || '-')}</strong></td>
                    <td class="text-right" style="text-align:right; padding-right:16px;">
                        <strong style="color:${isCN ? '#dc2626' : '#059669'};">฿ ${fmt(d.grand_total)}</strong>
                    </td>
                    <td class="text-center">
                        <div class="status-split-btn-group ${btnClass}">
                            <button type="button" class="status-split-main" onclick="toggleSmartDropdown(this, event)"><span>${btnText}</span></button>
                            <button type="button" class="status-split-toggle" onclick="toggleSmartDropdown(this, event)">
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                            </button>
                            <div class="status-dropdown-menu ${isBottom ? 'dropup' : ''}" style="display:none;">${menuItems}</div>
                        </div>
                    </td>
                    <td class="text-center">
                        <div class="action-dropdown-container">
                            <button type="button" class="btn-action-more" onclick="toggleSmartDropdown(this, event, '.action-menu-dropdown', '.action-dropdown-container')">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="2.5"></circle><circle cx="19" cy="12" r="2.5"></circle><circle cx="5" cy="12" r="2.5"></circle></svg>
                            </button>
                            <div class="action-menu-dropdown ${isBottom ? 'dropup' : ''}" style="display:none;">
                                <a href="${EDITOR_PAGE}?id=${d.id}" class="action-menu-item">แก้ไข</a>
                                <a href="print.html?id=${d.id}" target="_blank" class="action-menu-item">พิมพ์ (A4)</a>
                                <a href="print.html?id=${d.id}&download=true" target="_blank" class="action-menu-item">ดาวน์โหลด PDF</a>
                                <a href="print.html?id=${d.id}&envelope=true" target="_blank" class="action-menu-item">พิมพ์จ่าหน้าซอง</a>
                                <button type="button" class="action-menu-item btn-open-hist" data-id="${d.id}">ประวัติเอกสาร</button>
                                <a href="${EDITOR_PAGE}?copy=${d.id}" class="action-menu-item">สร้างซ้ำ</a>
                                <div class="action-menu-divider"></div>
                                <button type="button" class="action-menu-item text-danger btn-note-delete" data-id="${d.id}" data-num="${esc(docNum)}" data-status="${d.status}">ลบเอกสาร</button>
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        // Bind events
        tbody.querySelectorAll('.btn-open-hist').forEach(btn => btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof window.openDocHistoryDrawer === 'function') window.openDocHistoryDrawer(btn.dataset.id, 'document');
        }));
        tbody.querySelectorAll('.btn-note-pay').forEach(btn => btn.addEventListener('click', () => {
            const doc = allDocs.find(x => String(x.id) === String(btn.dataset.id));
            if (!doc || typeof window.openFlowPaymentModal !== 'function') return;
            window.openFlowPaymentModal({
                mode: 'sales',
                id: doc.id,
                docType: DOC_TYPE,
                docNumber: doc.doc_number || `#${doc.id}`,
                partyName: doc.customer_name,
                subtotal: doc.subtotal,
                grandTotal: doc.grand_total,
                balanceDue: doc.balance_due > 0 ? doc.balance_due : doc.grand_total,
                onSuccess: () => loadDocs()
            });
        }));
        tbody.querySelectorAll('.btn-note-reset').forEach(btn => btn.addEventListener('click', async () => {
            const res = await fetch(`/api/documents/${btn.dataset.id}/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('รีเซ็ตสำเร็จ', `รีเซ็ต ${btn.dataset.num} แล้ว`, 'info'); loadDocs(); }
            else window.showToast?.('เกิดข้อผิดพลาด', data.error || 'ไม่สามารถรีเซ็ตสถานะได้', 'error');
        }));
        tbody.querySelectorAll('.btn-note-action').forEach(btn => btn.addEventListener('click', async () => {
            const act = btn.dataset.action;
            let reason = '';
            if (act === 'cancel' && typeof window.openActionDialog === 'function') {
                const dlg = await window.openActionDialog({
                    action: 'cancel', docNum: btn.dataset.num, customerName: btn.dataset.customer,
                    grandTotal: Number(btn.dataset.total || 0), docTypeLabel: DOC_LABEL
                });
                if (!dlg.confirmed) return;
                reason = dlg.reason;
            }
            const res = await fetch(`/api/documents/${btn.dataset.id}/actions/${act}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('ดำเนินการสำเร็จ', data.message || 'อัปเดตสถานะเรียบร้อย', 'success'); loadDocs(); }
            else window.showToast?.('เกิดข้อผิดพลาด', data.error || 'ไม่สามารถดำเนินการได้', 'error');
        }));
        tbody.querySelectorAll('.btn-note-delete').forEach(btn => btn.addEventListener('click', async () => {
            if (!confirm(`ต้องการลบ ${btn.dataset.num} ใช่หรือไม่?`)) return;
            const res = await fetch(`/api/documents/${btn.dataset.id}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('ลบสำเร็จ', 'ลบเอกสารเรียบร้อยแล้ว', 'info'); loadDocs(); }
            else window.showToast?.('ลบไม่สำเร็จ', data.error || 'ไม่สามารถลบได้ (กรุณายกเลิกก่อน)', 'error');
        }));
    }

    tabBtns.forEach(btn => btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        tabBtns.forEach(b => b.classList.toggle('active', b === btn));
        renderTable();
    }));
    searchInput?.addEventListener('input', renderTable);
    document.addEventListener('click', () => {
        document.querySelectorAll('.status-dropdown-menu, .action-menu-dropdown').forEach(m => { m.classList.remove('active'); m.style.display = 'none'; });
    });

    loadDocs();
});
