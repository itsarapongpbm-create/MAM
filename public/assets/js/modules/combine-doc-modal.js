/**
 * FlowAccount Advance Parity — Combined Billing Note / Combined Receipt & Quotation Split Method Modals
 * 1. window.openCombineDocModal('BILLING_NOTE' | 'RECEIPT', onCreated)
 *    รวมหลายใบกำกับภาษี (INV) ของลูกค้าเดียวกันเป็น ใบวางบิลรวม หรือ ใบเสร็จรับเงินรวม
 * 2. window.openQtSplitModal({ docNum, targetPage, targetLabel, grandTotal })
 *    เลือกวิธีแบ่งจ่ายจากใบเสนอราคาแบบ FlowAccount: ตามยอด/เปอร์เซ็นต์เอกสาร OR ตามจำนวนสินค้า
 */
(function () {
    function fmt(n) {
        return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function ensureCss() {
        if (!document.querySelector('link[href*="flowaccount-modals.css"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/assets/css/flowaccount-modals.css?v=4';
            document.head.appendChild(link);
        }
    }

    // -------------------------------------------------------------------------
    // 1. Quotation Split Method Chooser Modal (Exact FlowAccount 2-option modal)
    // -------------------------------------------------------------------------
    window.openQtSplitModal = function ({ docNum, targetPage, targetLabel }) {
        ensureCss();
        let overlay = document.getElementById('faQtSplitModalOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'faQtSplitModalOverlay';
            overlay.className = 'fa-modal-overlay';
            overlay.innerHTML = `
                <div class="fa-modal-card" style="max-width:520px;">
                    <div class="fa-modal-header">
                        <h3 id="faQtSplitTitle">แบ่งจ่ายเอกสาร</h3>
                        <button type="button" class="fa-modal-close" id="faQtSplitClose">&times;</button>
                    </div>
                    <div class="fa-modal-body">
                        <p id="faQtSplitDesc" style="margin:0 0 14px; color:#475569; font-size:13px;">กรุณาเลือกวิธีการแบ่งจ่าย เพื่อสร้างเอกสารแบ่งจ่ายจากใบเสนอราคา</p>
                        <label class="fa-radio-card selected" data-val="amount">
                            <input type="radio" name="faSplitMethod" value="amount" checked>
                            <div>
                                <strong>แบ่งจ่ายตามยอด / เปอร์เซ็นต์เอกสาร</strong>
                                <span>กำหนดสัดส่วนเป็นเปอร์เซ็นต์ (เช่น 30%, 50%) หรือระบุยอดเงินงวดที่ต้องการเรียกเก็บ</span>
                            </div>
                        </label>
                        <label class="fa-radio-card" data-val="qty">
                            <input type="radio" name="faSplitMethod" value="qty">
                            <div>
                                <strong>แบ่งจ่ายตามจำนวนสินค้า</strong>
                                <span>รองรับกรณีทยอยส่งสินค้าและแบ่งจำนวนในแต่ละรายการ (รองรับส่วนลดแบบเปอร์เซ็นต์)</span>
                            </div>
                        </label>
                    </div>
                    <div class="fa-modal-footer">
                        <button type="button" class="fa-btn-secondary" id="faQtSplitCancel">ยกเลิก</button>
                        <button type="button" class="fa-btn-primary" id="faQtSplitConfirm">สร้างเอกสาร</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            overlay.querySelectorAll('.fa-radio-card').forEach(card => {
                card.addEventListener('click', () => {
                    overlay.querySelectorAll('.fa-radio-card').forEach(c => c.classList.remove('selected'));
                    card.classList.add('selected');
                    card.querySelector('input').checked = true;
                });
            });
            overlay.querySelector('#faQtSplitClose').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.querySelector('#faQtSplitCancel').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('open'); });
        }

        document.getElementById('faQtSplitTitle').textContent = `แบ่งจ่าย${targetLabel || 'เอกสาร'}`;
        document.getElementById('faQtSplitDesc').textContent = `กรุณาเลือกวิธีการแบ่งจ่าย เพื่อสร้างเอกสารแบ่งจ่าย${targetLabel || ''} จากใบเสนอราคา ${docNum}`;
        const confirmBtn = document.getElementById('faQtSplitConfirm');
        confirmBtn.onclick = () => {
            const method = overlay.querySelector('input[name="faSplitMethod"]:checked')?.value || 'amount';
            overlay.classList.remove('open');
            window.location.href = `${targetPage}?ref=${encodeURIComponent(docNum)}&split=true&splitMode=${method}`;
        };
        overlay.classList.add('open');
    };

    // -------------------------------------------------------------------------
    // 2. Combined Billing Note / Combined Receipt Modal
    // -------------------------------------------------------------------------
    window.openCombineDocModal = async function (targetType = 'BILLING_NOTE', onCreated) {
        ensureCss();
        const isReceipt = targetType === 'RECEIPT';
        let overlay = document.getElementById('faCombineModalOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'faCombineModalOverlay';
            overlay.className = 'fa-modal-overlay';
            overlay.innerHTML = `
                <div class="fa-modal-card" style="max-width:720px;">
                    <div class="fa-modal-header">
                        <h3 id="faCombineTitle">สร้างใบวางบิลรวม</h3>
                        <button type="button" class="fa-modal-close" id="faCombineClose">&times;</button>
                    </div>
                    <div class="fa-modal-body">
                        <div style="display:grid; grid-template-columns:1.5fr 1fr; gap:12px; margin-bottom:14px;">
                            <div class="fa-field">
                                <label>เลือกลูกค้า (ที่มีใบกำกับภาษีรอเก็บเงิน)</label>
                                <select id="faCombineCustomer"></select>
                            </div>
                            <div class="fa-field">
                                <label>วันที่ออกเอกสาร</label>
                                <input type="date" id="faCombineDate">
                            </div>
                        </div>
                        <div style="border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; margin-bottom:14px; max-height:280px; overflow-y:auto;">
                            <table class="fa-pay-table">
                                <thead>
                                    <tr>
                                        <th style="width:36px; text-align:center;"><input type="checkbox" id="faCombineCheckAll"></th>
                                        <th>เลขที่ใบกำกับภาษี</th>
                                        <th>วันที่ออก</th>
                                        <th>ครบกำหนด</th>
                                        <th style="text-align:right;">ยอดค้างชำระ</th>
                                    </tr>
                                </thead>
                                <tbody id="faCombineTbody"></tbody>
                            </table>
                        </div>
                        <div id="faCombinePayNowWrap" style="display:none; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:12px 14px; margin-bottom:12px;">
                            <label style="display:flex; align-items:center; gap:8px; font-weight:700; color:#065f46; cursor:pointer; margin-bottom:8px;">
                                <input type="checkbox" id="faCombinePayNow" checked style="width:16px; height:16px; accent-color:#059669;">
                                <span>บันทึกรับชำระเงินและปิดยอดใบกำกับภาษีทุกใบที่เลือกทันที</span>
                            </label>
                            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                                <div class="fa-field">
                                    <label>ช่องทางรับชำระ</label>
                                    <select id="faCombinePayMethod">
                                        <option value="TRANSFER">โอนเงินผ่านธนาคาร</option>
                                        <option value="CASH">เงินสด</option>
                                        <option value="CHEQUE">เช็ค</option>
                                    </select>
                                </div>
                                <div class="fa-field">
                                    <label>เลขที่อ้างอิง / สลิป</label>
                                    <input type="text" id="faCombinePayRef" placeholder="เลขที่อ้างอิง">
                                </div>
                            </div>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; background:#f8fafc; padding:12px 16px; border-radius:10px; border:1px solid #e2e8f0;">
                            <span style="font-weight:600; color:#334155;">เลือกแล้ว <strong id="faCombineCount">0</strong> ฉบับ</span>
                            <div style="text-align:right;">
                                <span style="font-size:12px; color:#64748b;">ยอดรวมทั้งสิ้น</span>
                                <div style="font-size:18px; font-weight:700; color:#059669;" id="faCombineTotal">฿ 0.00</div>
                            </div>
                        </div>
                    </div>
                    <div class="fa-modal-footer">
                        <button type="button" class="fa-btn-secondary" id="faCombineCancel">ยกเลิก</button>
                        <button type="button" class="fa-btn-primary" id="faCombineSubmit">สร้างเอกสารรวม</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            overlay.querySelector('#faCombineClose').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.querySelector('#faCombineCancel').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('open'); });
        }

        document.getElementById('faCombineTitle').textContent = isReceipt
            ? 'สร้างใบเสร็จรับเงินรวม (รับชำระหลายใบกำกับภาษี)'
            : 'สร้างใบวางบิลรวม (รวมหลายใบกำกับภาษี)';
        document.getElementById('faCombineSubmit').textContent = isReceipt ? 'สร้างใบเสร็จรับเงินรวม' : 'สร้างใบวางบิลรวม';
        document.getElementById('faCombinePayNowWrap').style.display = isReceipt ? 'block' : 'none';
        document.getElementById('faCombineDate').value = new Date().toISOString().split('T')[0];

        // Load open Tax Invoices
        const tbody = document.getElementById('faCombineTbody');
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#64748b;">กำลังโหลดใบกำกับภาษีค้างชำระ...</td></tr>';
        overlay.classList.add('open');

        let openInvoices = [];
        try {
            const res = await fetch('/api/documents?doc_type=TAX_INVOICE');
            if (res.ok) {
                const all = await res.json();
                openInvoices = (all || []).filter(d => ['ISSUED', 'PARTIAL_PAID', 'OVERDUE', 'WAITING'].includes(d.status));
            }
        } catch (_) {}

        const custSelect = document.getElementById('faCombineCustomer');
        const customers = [...new Set(openInvoices.map(d => d.customer_name).filter(Boolean))];
        custSelect.innerHTML = customers.length
            ? customers.map(c => `<option value="${esc(c)}">${esc(c)} (${openInvoices.filter(d => d.customer_name === c).length} ฉบับ)</option>`).join('')
            : '<option value="">-- ไม่พบใบกำกับภาษีรอเก็บเงิน --</option>';

        function renderRows() {
            const selCust = custSelect.value;
            const list = openInvoices.filter(d => d.customer_name === selCust);
            if (list.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#94a3b8;">ไม่มีใบกำกับภาษีรอเก็บเงินสำหรับลูกค้านี้</td></tr>';
                updateSum();
                return;
            }
            tbody.innerHTML = list.map(d => {
                const bal = Number(d.balance_due) > 0 ? Number(d.balance_due) : Number(d.grand_total || 0);
                return `
                    <tr>
                        <td style="text-align:center;"><input type="checkbox" class="fa-comb-chk" value="${d.id}" data-amt="${bal}" checked></td>
                        <td><strong>${esc(d.doc_number || '#' + d.id)}</strong></td>
                        <td>${esc(d.issue_date || '-')}</td>
                        <td>${esc(d.due_date || '-')}</td>
                        <td style="text-align:right; font-weight:600; color:#059669;">฿ ${fmt(bal)}</td>
                    </tr>
                `;
            }).join('');
            document.getElementById('faCombineCheckAll').checked = true;
            tbody.querySelectorAll('.fa-comb-chk').forEach(cb => cb.addEventListener('change', updateSum));
            updateSum();
        }

        function updateSum() {
            const checked = Array.from(tbody.querySelectorAll('.fa-comb-chk:checked'));
            const total = checked.reduce((s, cb) => s + (parseFloat(cb.dataset.amt) || 0), 0);
            document.getElementById('faCombineCount').textContent = checked.length;
            document.getElementById('faCombineTotal').textContent = `฿ ${fmt(total)}`;
        }

        custSelect.onchange = renderRows;
        document.getElementById('faCombineCheckAll').onchange = (e) => {
            tbody.querySelectorAll('.fa-comb-chk').forEach(cb => { cb.checked = e.target.checked; });
            updateSum();
        };
        renderRows();

        document.getElementById('faCombineSubmit').onclick = async () => {
            const ids = Array.from(tbody.querySelectorAll('.fa-comb-chk:checked')).map(cb => Number(cb.value));
            if (ids.length === 0) {
                if (window.showToast) window.showToast('แจ้งเตือน', 'กรุณาเลือกอย่างน้อย 1 ใบกำกับภาษี', 'warning');
                return;
            }
            const btn = document.getElementById('faCombineSubmit');
            btn.disabled = true;
            try {
                const payNow = isReceipt && document.getElementById('faCombinePayNow').checked;
                const res = await fetch('/api/documents/combine', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        target_type: targetType,
                        source_ids: ids,
                        issue_date: document.getElementById('faCombineDate').value,
                        record_payment: payNow,
                        payment: payNow ? {
                            paid_date: document.getElementById('faCombineDate').value,
                            method: document.getElementById('faCombinePayMethod').value,
                            ref_no: document.getElementById('faCombinePayRef').value.trim()
                        } : null
                    })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'สร้างเอกสารรวมไม่สำเร็จ');
                if (window.showToast) window.showToast('สร้างเอกสารรวมสำเร็จ', data.message, 'success');
                overlay.classList.remove('open');
                if (typeof onCreated === 'function') onCreated(data.document);
            } catch (err) {
                if (window.showToast) window.showToast('เกิดข้อผิดพลาด', err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        };
    };
})();
