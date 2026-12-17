/**
 * Customer Public Document Viewer & Online Quotation Approval
 */
document.addEventListener('DOMContentLoaded', async () => {
    const params = new URLSearchParams(window.location.search);
    const token = (params.get('token') || '').trim();
    const container = document.getElementById('sharedContainer');
    const topbar = document.getElementById('sharedTopbar');
    const topDocTitle = document.getElementById('topDocTitle');

    const esc = (s) => String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const fmt = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const TYPE_LABELS = {
        QUOTATION: 'ใบเสนอราคา (Quotation)',
        BILLING_NOTE: 'ใบวางบิล (Billing Note)',
        TAX_INVOICE: 'ใบแจ้งหนี้ / ใบกำกับภาษี (Tax Invoice)',
        RECEIPT: 'ใบเสร็จรับเงิน (Receipt)',
        CASH_SALE: 'ใบเสร็จรับเงิน / ขายสด',
        CREDIT_NOTE: 'ใบลดหนี้ (Credit Note)',
        DEBIT_NOTE: 'ใบเพิ่มหนี้ (Debit Note)',
        PURCHASE_ORDER: 'ใบสั่งซื้อ (Purchase Order)'
    };

    if (!token) {
        container.innerHTML = '<div class="error-box"><h3>ไม่พบรหัสเอกสาร</h3><p>ลิงก์เอกสารไม่ครบถ้วน กรุณาติดต่อผู้ขาย</p></div>';
        return;
    }

    try {
        const res = await fetch(`/api/public/documents/${encodeURIComponent(token)}`);
        const data = await res.json();
        if (!res.ok) {
            container.innerHTML = `<div class="error-box"><h3>ไม่สามารถเปิดเอกสารได้</h3><p>${esc(data.error || 'ลิงก์ไม่ถูกต้องหรือหมดอายุ')}</p></div>`;
            return;
        }

        const { company, document: doc, items, share } = data;
        const typeLabel = TYPE_LABELS[doc.doc_type] || doc.doc_type;
        if (topbar) topbar.style.display = 'flex';
        if (topDocTitle) topDocTitle.textContent = `${typeLabel} · ${doc.doc_number || ''}`;
        document.title = `${doc.doc_number || typeLabel} | ${company.name || 'MAM'}`;

        const rowsHtml = (items || []).map((it, idx) => `
            <tr>
                <td>${idx + 1}</td>
                <td><strong>${esc(it.item_name)}</strong>${it.description ? `<div class="muted">${esc(it.description)}</div>` : ''}</td>
                <td class="num">${Number(it.quantity || 0).toLocaleString('th-TH')}</td>
                <td>${esc(it.unit || 'ชิ้น')}</td>
                <td class="num">${fmt(it.unit_price)}</td>
                <td class="num">${fmt(it.total_amount)}</td>
            </tr>
        `).join('');

        const approveSection = share.can_approve ? `
            <div class="approve-box no-print" id="approveBox">
                <strong style="color:#065f46;">ยืนยันอนุมัติใบเสนอราคานี้ทางออนไลน์</strong>
                <div class="muted" style="color:#047857;">หากตรวจสอบรายการและราคาเรียบร้อยแล้ว กรุณาระบุชื่อผู้อนุมัติแล้วกดยืนยัน</div>
                <div class="approve-row">
                    <input type="text" id="approverName" class="input" placeholder="ชื่อ-นามสกุล ผู้อนุมัติ">
                    <input type="text" id="approverNote" class="input" placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)">
                    <button type="button" id="btnApproveOnline" class="btn btn-success">✓ ยืนยันอนุมัติใบเสนอราคา</button>
                </div>
                <div id="approveMsg" style="margin-top:8px;font-size:13px;"></div>
            </div>
        ` : (share.customer_approved_at ? `
            <div class="approve-box no-print">
                <strong style="color:#065f46;">✓ ใบเสนอราคานี้ได้รับการอนุมัติแล้ว</strong>
                <div class="muted" style="color:#047857;">อนุมัติโดย ${esc(share.customer_approver_name || '-')} เมื่อ ${esc(share.customer_approved_at)}</div>
            </div>
        ` : '');

        container.innerHTML = `
            <div class="paper">
                <div class="doc-head">
                    <div>
                        <div class="company-name">${esc(company.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด')}</div>
                        <div class="muted">${esc(company.address || '')}<br>เลขประจำตัวผู้เสียภาษี: ${esc(company.tax_id || '-')} · โทร: ${esc(company.phone || '-')}</div>
                    </div>
                    <div>
                        <div class="doc-badge">${esc(typeLabel)}</div>
                        <div class="muted" style="text-align:right;">เลขที่: <strong>${esc(doc.doc_number || 'ร่าง')}</strong><br>วันที่: ${esc(doc.issue_date || '-')} ${doc.due_date ? `· ครบกำหนด: ${esc(doc.due_date)}` : ''}</div>
                    </div>
                </div>

                <div class="meta-grid">
                    <div>
                        <div class="muted"><strong>ลูกค้า / ผู้รับเอกสาร</strong></div>
                        <div><strong>${esc(doc.customer_name || '-')}</strong></div>
                        <div class="muted">${esc(doc.customer_address || '')}${doc.customer_tax_id ? `<br>เลขผู้เสียภาษี: ${esc(doc.customer_tax_id)}` : ''}</div>
                    </div>
                    <div style="text-align:right;">
                        <div class="muted">สถานะ: <strong>${esc(doc.status)}</strong></div>
                        ${doc.project_name ? `<div class="muted">โครงการ: ${esc(doc.project_name)}</div>` : ''}
                        ${doc.credit_terms ? `<div class="muted">เงื่อนไขชำระ: ${esc(doc.credit_terms)}</div>` : ''}
                    </div>
                </div>

                <table>
                    <thead>
                        <tr>
                            <th style="width:42px;">#</th>
                            <th>รายการ</th>
                            <th class="num" style="width:80px;">จำนวน</th>
                            <th style="width:70px;">หน่วย</th>
                            <th class="num" style="width:110px;">ราคา/หน่วย</th>
                            <th class="num" style="width:120px;">จำนวนเงิน</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml || '<tr><td colspan="6" style="text-align:center;color:#94a3b8;">ไม่มีรายการสินค้า</td></tr>'}</tbody>
                </table>

                <div class="totals">
                    <div class="totals-row"><span>รวมเป็นเงิน (Subtotal)</span><span>฿${fmt(doc.subtotal)}</span></div>
                    ${Number(doc.discount_amount) > 0 ? `<div class="totals-row"><span>ส่วนลด</span><span>-฿${fmt(doc.discount_amount)}</span></div>` : ''}
                    <div class="totals-row"><span>ภาษีมูลค่าเพิ่ม (VAT 7%)</span><span>฿${fmt(doc.vat_amount)}</span></div>
                    <div class="totals-row grand"><span>จำนวนเงินรวมทั้งสิ้น</span><span>฿${fmt(doc.grand_total)}</span></div>
                </div>

                ${doc.remarks ? `<div class="muted" style="margin-top:20px;"><strong>หมายเหตุ:</strong> ${esc(doc.remarks)}</div>` : ''}
            </div>
            ${approveSection}
        `;

        document.getElementById('btnApproveOnline')?.addEventListener('click', async () => {
            const name = document.getElementById('approverName')?.value.trim();
            const note = document.getElementById('approverNote')?.value.trim();
            const msgEl = document.getElementById('approveMsg');
            if (!name) {
                if (msgEl) msgEl.innerHTML = '<span style="color:#dc2626;">กรุณากรอกชื่อผู้อนุมัติ</span>';
                return;
            }
            const r = await fetch(`/api/public/documents/${encodeURIComponent(token)}/approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ approver_name: name, note })
            });
            const j = await r.json();
            if (!r.ok) {
                if (msgEl) msgEl.innerHTML = `<span style="color:#dc2626;">${esc(j.error || 'ไม่สามารถอนุมัติได้')}</span>`;
                return;
            }
            const box = document.getElementById('approveBox');
            if (box) {
                box.innerHTML = `<strong style="color:#065f46;">✓ ${esc(j.message)}</strong>`;
            }
        });
    } catch (err) {
        container.innerHTML = `<div class="error-box"><h3>เกิดข้อผิดพลาด</h3><p>${esc(err.message)}</p></div>`;
    }
});
