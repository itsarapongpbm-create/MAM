/**
 * FlowAccount Advance Parity — Slide-Over Document History & Linked Chain Drawer
 * แสดงสายโซ่เอกสารเชื่อมโยงทั้งหมด (QT -> BN -> INV -> RE / CN / DN หรือ PO -> EXP -> PV / WHT)
 * พร้อมประวัติการรับ/จ่ายเงิน (ลบ/คืนยอดได้) และประวัติสถานะ (2 แท็บ: ข้อมูลเอกสาร / ข้อมูลภาษี)
 */
(function () {
    let activeTab = 'doc';
    let currentData = null;
    let currentMode = 'document';

    const TYPE_MAP = {
        QUOTATION: { badge: 'QT', label: 'ใบเสนอราคา', page: '/documents/quotation-new.html' },
        BILLING_NOTE: { badge: 'BN', label: 'ใบวางบิล', page: '/documents/billing-note-new.html' },
        TAX_INVOICE: { badge: 'INV', label: 'ใบกำกับภาษี', page: '/documents/invoice-new.html' },
        RECEIPT: { badge: 'RE', label: 'ใบเสร็จรับเงิน', page: '/documents/cash-invoice-new.html' },
        CASH_SALE: { badge: 'CS', label: 'ขายเงินสด', page: '/documents/cash-sale-new.html' },
        CREDIT_NOTE: { badge: 'CN', label: 'ใบลดหนี้', page: '/documents/credit-note-new.html' },
        DEBIT_NOTE: { badge: 'DN', label: 'ใบเพิ่มหนี้', page: '/documents/debit-note-new.html' },
        PURCHASE_ORDER: { badge: 'PO', label: 'ใบสั่งซื้อ', page: '/documents/purchase-order-new.html' }
    };

    const STATUS_TH = {
        DRAFT: 'ฉบับร่าง',
        WAITING_APPROVAL: 'รออนุมัติ',
        WAITING: 'รอดำเนินการ',
        APPROVED: 'อนุมัติแล้ว',
        ISSUED: 'รอชำระ',
        UNPAID: 'รอชำระเงิน',
        PARTIAL_PAID: 'แบ่งจ่าย',
        PAID: 'ชำระแล้ว',
        REFUNDED: 'คืนเงินแล้ว',
        COMPLETED: 'ดำเนินการแล้ว',
        REJECTED: 'ไม่อนุมัติ',
        CANCELLED: 'ยกเลิก'
    };

    function fmt(n) {
        return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function ensureDom() {
        if (!document.querySelector('link[href*="flowaccount-modals.css"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/assets/css/flowaccount-modals.css?v=1';
            document.head.appendChild(link);
        }
        if (document.getElementById('faHistoryDrawerBackdrop')) return;
        const wrap = document.createElement('div');
        wrap.id = 'faHistoryDrawerBackdrop';
        wrap.className = 'fa-drawer-backdrop';
        wrap.innerHTML = `
            <div class="fa-drawer-panel">
                <div class="fa-drawer-header">
                    <h3 style="margin:0; font-size:15.5px; font-weight:700; color:#0f172a;">ประวัติเอกสารและการเชื่อมโยง</h3>
                    <button type="button" class="fa-modal-close" id="faHistCloseBtn">&times;</button>
                </div>
                <div class="fa-drawer-tabs">
                    <button type="button" class="fa-drawer-tab active" data-tab="doc">ข้อมูลเอกสาร</button>
                    <button type="button" class="fa-drawer-tab" data-tab="tax">ข้อมูลภาษี</button>
                </div>
                <div class="fa-drawer-body" id="faHistDrawerBody">กำลังโหลด...</div>
            </div>
        `;
        document.body.appendChild(wrap);

        document.getElementById('faHistCloseBtn').addEventListener('click', closeDrawer);
        wrap.addEventListener('click', (e) => { if (e.target === wrap) closeDrawer(); });
        wrap.querySelectorAll('.fa-drawer-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                activeTab = btn.dataset.tab;
                wrap.querySelectorAll('.fa-drawer-tab').forEach(b => b.classList.toggle('active', b === btn));
                renderBody();
            });
        });
    }

    function closeDrawer() {
        document.getElementById('faHistoryDrawerBackdrop')?.classList.remove('open');
    }

    function renderBody() {
        const body = document.getElementById('faHistDrawerBody');
        if (!body || !currentData) return;

        if (currentMode === 'expense') {
            renderExpenseDrawer(body, currentData);
            return;
        }
        renderDocumentDrawer(body, currentData);
    }

    function renderDocumentDrawer(body, data) {
        const curNode = (data.nodes || []).find(n => n.is_current) || data.nodes?.[0];
        if (activeTab === 'tax') {
            const doc = data.detail || curNode || {};
            const isTax = ['TAX_INVOICE', 'CASH_SALE', 'CREDIT_NOTE', 'DEBIT_NOTE'].includes(doc.doc_type) || Number(doc.is_tax_invoice) === 1;
            body.innerHTML = `
                <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px; margin-bottom:14px;">
                    <div style="font-weight:700; color:#0f172a; margin-bottom:8px;">สถานะทางภาษีขาย (ภ.พ.30)</div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>ประเภทเอกสารภาษี:</span><strong>${isTax ? 'ใบกำกับภาษี (รวมในรายงานภาษีขาย)' : 'ไม่ใช่ใบกำกับภาษี'}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>มูลค่าก่อนภาษี:</span><strong>฿ ${fmt(doc.subtotal)}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>ภาษีมูลค่าเพิ่ม (VAT 7%):</span><strong style="color:#0284c7;">฿ ${fmt(doc.vat_amount)}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>ยอดรวมทั้งสิ้น:</span><strong style="color:#059669;">฿ ${fmt(doc.grand_total)}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0; border-top:1px dashed #cbd5e1; margin-top:6px; padding-top:8px;"><span>ถูกหัก ณ ที่จ่าย (WHT):</span><strong style="color:#b45309;">฿ ${fmt(doc.wht_amount)}</strong></div>
                </div>
                <div style="font-size:12.5px; color:#64748b;">
                    ${doc.reason_text ? `<p><strong>สาเหตุการออกใบลดหนี้/เพิ่มหนี้:</strong> ${esc(doc.reason_text)}</p>` : ''}
                    ${Number(doc.original_doc_total) > 0 ? `<p><strong>มูลค่าตามใบกำกับภาษีเดิม:</strong> ฿ ${fmt(doc.original_doc_total)}</p>` : ''}
                </div>
            `;
            return;
        }

        const chainHtml = (data.nodes || []).map(n => {
            const info = TYPE_MAP[n.doc_type] || { badge: 'DOC', label: n.doc_type, page: '/documents/quotation-new.html' };
            return `
                <a class="fa-chain-node ${n.is_current ? 'current' : ''}" href="${info.page}?id=${n.id}">
                    <div>
                        <span class="fa-doc-pill ${info.badge}">${info.badge}</span>
                        <strong>${esc(n.doc_number)}</strong>
                        ${n.is_current ? '<span style="font-size:11px; color:#0284c7; margin-left:4px;">(เอกสารนี้)</span>' : ''}
                        <div style="font-size:11.5px; color:#64748b; margin-top:2px;">${info.label} · ${esc(n.issue_date || '-')}</div>
                    </div>
                    <div style="text-align:right;">
                        <strong style="font-size:13px; color:#059669;">฿ ${fmt(n.grand_total)}</strong>
                        <div style="font-size:11px; color:#475569;">${STATUS_TH[n.status] || n.status}</div>
                    </div>
                </a>
            `;
        }).join('');

        const payHtml = (data.payments || []).length > 0
            ? data.payments.map(p => `
                <div style="padding:10px 12px; border:1px solid #d1fae5; background:#f0fdf4; border-radius:8px; margin-bottom:8px; font-size:12.5px;">
                    <div style="display:flex; justify-content:space-between; font-weight:700; color:#065f46;">
                        <span>${esc(p.paid_date)} · ${esc(p.method)}</span>
                        <span>฿ ${fmt(p.amount)}</span>
                    </div>
                    ${p.bank_name ? `<div style="color:#475569; margin-top:2px;">บัญชี: ${esc(p.bank_name)} ${p.ref_no ? `(${esc(p.ref_no)})` : ''}</div>` : ''}
                    ${Number(p.wht_amount) > 0 ? `<div style="color:#b45309;">หัก ณ ที่จ่าย: ฿ ${fmt(p.wht_amount)}</div>` : ''}
                    ${p.notes ? `<div style="color:#64748b;">หมายเหตุ: ${esc(p.notes)}</div>` : ''}
                </div>
            `).join('')
            : '<div style="font-size:12.5px; color:#94a3b8; margin-bottom:14px;">ยังไม่มีประวัติการรับชำระเงิน</div>';

        const logsHtml = (data.status_logs || []).length > 0
            ? `<div class="fa-timeline">${data.status_logs.map(l => `
                <div class="fa-timeline-item">
                    <div style="font-weight:600; color:#0f172a;">${esc(l.reason || l.action)}</div>
                    <div style="font-size:11.5px; color:#475569;">${l.from_status ? `${STATUS_TH[l.from_status] || l.from_status} → ` : ''}${STATUS_TH[l.to_status] || l.to_status || ''}</div>
                    <div class="fa-timeline-time">${esc(l.created_at || '')}</div>
                </div>
            `).join('')}</div>`
            : '<div style="font-size:12.5px; color:#94a3b8;">ยังไม่มีบันทึกประวัติการดำเนินการ</div>';

        body.innerHTML = `
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin-bottom:8px;">สายโซ่เอกสารที่เกี่ยวข้อง (${(data.nodes || []).length} เอกสาร)</div>
            <div class="fa-chain-list">${chainHtml}</div>
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin:14px 0 8px;">ประวัติการรับชำระเงิน (${(data.payments || []).length} รายการ)</div>
            ${payHtml}
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin:14px 0 8px;">ไทม์ไลน์ประวัติเอกสาร</div>
            ${logsHtml}
        `;
    }

    function renderExpenseDrawer(body, exp) {
        if (activeTab === 'tax') {
            body.innerHTML = `
                <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px; margin-bottom:14px;">
                    <div style="font-weight:700; color:#0f172a; margin-bottom:8px;">ข้อมูลใบกำกับภาษีซื้อ</div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>เลขที่ใบกำกับภาษี:</span><strong>${esc(exp.tax_invoice_no || 'ยังไม่ระบุ')}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>วันที่ใบกำกับภาษี:</span><strong>${esc(exp.tax_invoice_date || '-')}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>แบบฟอร์มภาษี:</span><strong>${esc(exp.tax_invoice_form || 'ภ.พ.30')}</strong></div>
                    <div style="display:flex; justify-content:space-between; padding:4px 0;"><span>ภาษีซื้อ (VAT):</span><strong style="color:#0284c7;">฿ ${fmt(exp.vat_amount)}</strong></div>
                </div>
                <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:14px;">
                    <div style="font-weight:700; color:#92400e; margin-bottom:8px;">หนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ)</div>
                    ${exp.linked_wht
                        ? `<a href="/withholding-tax/withholding-tax-new.html?id=${exp.linked_wht.id}" style="color:#b45309; font-weight:700;">${esc(exp.linked_wht.doc_number)} (${esc(exp.linked_wht.form_type)}) · ภาษีหัก ฿${fmt(exp.linked_wht.tax_amount)}</a>`
                        : `<div style="font-size:12.5px; color:#78350f;">ยังไม่ได้ออกหนังสือรับรอง 50 ทวิ (ยอดหัก ณ ที่จ่าย: ฿ ${fmt(exp.wht_amount)})</div>`
                    }
                </div>
            `;
            return;
        }

        const linkedCards = [];
        if (exp.ref_po_number) {
            linkedCards.push(`
                <a class="fa-chain-node" href="/documents/purchase-order-new.html?id=${encodeURIComponent(exp.ref_po_number)}">
                    <div><span class="fa-doc-pill">PO</span><strong>${esc(exp.ref_po_number)}</strong><div style="font-size:11.5px; color:#64748b;">ใบสั่งซื้อต้นทาง</div></div>
                    <span style="font-size:12px; color:#0284c7;">เปิดดู →</span>
                </a>
            `);
        }
        linkedCards.push(`
            <div class="fa-chain-node current">
                <div><span class="fa-doc-pill EXP">EXP</span><strong>${esc(exp.doc_number)}</strong> (เอกสารนี้)<div style="font-size:11.5px; color:#64748b;">${esc(exp.vendor_name)}</div></div>
                <div style="text-align:right;"><strong style="color:#059669;">฿ ${fmt(exp.net_total)}</strong><div style="font-size:11px;">${STATUS_TH[exp.payment_status] || exp.payment_status}</div></div>
            </div>
        `);
        if (exp.linked_wht) {
            linkedCards.push(`
                <a class="fa-chain-node" href="/withholding-tax/withholding-tax-new.html?id=${exp.linked_wht.id}">
                    <div><span class="fa-doc-pill WHT">WHT</span><strong>${esc(exp.linked_wht.doc_number)}</strong><div style="font-size:11.5px; color:#64748b;">หนังสือรับรอง 50 ทวิ (${esc(exp.linked_wht.form_type)})</div></div>
                    <strong style="color:#b45309;">฿ ${fmt(exp.linked_wht.tax_amount)}</strong>
                </a>
            `);
        }
        (exp.linked_vouchers || []).forEach(v => {
            linkedCards.push(`
                <a class="fa-chain-node" href="/expenses/payment-vouchers.html?highlight=${v.id}">
                    <div><span class="fa-doc-pill PV">PV</span><strong>${esc(v.doc_number)}</strong><div style="font-size:11.5px; color:#64748b;">ใบเตรียมจ่าย / ใบสำคัญจ่าย · ${esc(v.issue_date)}</div></div>
                    <strong style="color:#059669;">฿ ${fmt(v.pay_amount)}</strong>
                </a>
            `);
        });

        const payHtml = (exp.payments || []).length > 0
            ? exp.payments.map(p => `
                <div style="padding:10px 12px; border:1px solid #d1fae5; background:#f0fdf4; border-radius:8px; margin-bottom:8px; font-size:12.5px;">
                    <div style="display:flex; justify-content:space-between; font-weight:700; color:#065f46;">
                        <span>${esc(p.paid_date)} · ${esc(p.method)}</span>
                        <span>฿ ${fmt(p.amount)}</span>
                    </div>
                    ${p.bank_name ? `<div style="color:#475569;">บัญชี: ${esc(p.bank_name)} ${p.ref_no ? `(${esc(p.ref_no)})` : ''}</div>` : ''}
                    ${Number(p.wht_amount) > 0 ? `<div style="color:#b45309;">หัก ณ ที่จ่าย: ฿ ${fmt(p.wht_amount)}</div>` : ''}
                </div>
            `).join('')
            : '<div style="font-size:12.5px; color:#94a3b8; margin-bottom:14px;">ยังไม่มีประวัติการชำระเงิน</div>';

        const logsHtml = (exp.status_logs || []).length > 0
            ? `<div class="fa-timeline">${exp.status_logs.map(l => `
                <div class="fa-timeline-item">
                    <div style="font-weight:600; color:#0f172a;">${esc(l.reason || l.action)}</div>
                    <div class="fa-timeline-time">${esc(l.created_at || '')}</div>
                </div>
            `).join('')}</div>`
            : '<div style="font-size:12.5px; color:#94a3b8;">ยังไม่มีบันทึกประวัติการดำเนินการ</div>';

        body.innerHTML = `
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin-bottom:8px;">เอกสารเชื่อมโยง</div>
            <div class="fa-chain-list">${linkedCards.join('')}</div>
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin:14px 0 8px;">ประวัติการชำระเงิน (${(exp.payments || []).length} รายการ)</div>
            ${payHtml}
            <div style="font-size:12.5px; font-weight:700; color:#334155; margin:14px 0 8px;">ไทม์ไลน์ประวัติค่าใช้จ่าย</div>
            ${logsHtml}
        `;
    }

    window.openDocHistoryDrawer = async function (id, mode = 'document') {
        ensureDom();
        currentMode = mode;
        activeTab = 'doc';
        const backdrop = document.getElementById('faHistoryDrawerBackdrop');
        backdrop.querySelectorAll('.fa-drawer-tab').forEach((b, i) => b.classList.toggle('active', i === 0));
        document.getElementById('faHistDrawerBody').innerHTML = '<div style="padding:24px; text-align:center; color:#64748b;">กำลังโหลดประวัติเอกสาร...</div>';
        backdrop.classList.add('open');

        try {
            if (mode === 'expense') {
                const res = await fetch(`/api/expenses/${encodeURIComponent(id)}`);
                if (!res.ok) throw new Error('โหลดประวัติค่าใช้จ่ายไม่สำเร็จ');
                currentData = await res.json();
            } else {
                const [chainRes, docRes] = await Promise.all([
                    fetch(`/api/documents/${encodeURIComponent(id)}/chain`),
                    fetch(`/api/documents/${encodeURIComponent(id)}`)
                ]);
                if (!chainRes.ok) throw new Error('โหลดประวัติเอกสารไม่สำเร็จ');
                currentData = await chainRes.json();
                if (docRes.ok) currentData.detail = await docRes.json();
            }
            renderBody();
        } catch (err) {
            document.getElementById('faHistDrawerBody').innerHTML = `<div style="color:#dc2626; padding:16px;">${esc(err.message)}</div>`;
        }
    };
})();
