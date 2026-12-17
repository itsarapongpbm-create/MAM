/**
 * FlowAccount Advance Parity — Unified Multi-Channel Payment Modal
 * รองรับทั้ง:
 *  - เอกสารการขาย (INV, BN, RE, CS, CN คืนเงิน, DN) -> POST /api/documents/:id/payments
 *  - ค่าใช้จ่าย (EXP) -> POST /api/expenses/:id/pay (รองรับแบ่งจ่าย + ออก 50 ทวิอัตโนมัติ)
 *  - ใบเตรียมจ่าย / ใบสำคัญจ่าย (PV) -> POST /api/payment-vouchers/:id/pay
 * คุณสมบัติครบตาม FlowAccount: แบ่งหลายช่องทาง (+ เพิ่มช่องทาง), เลือกบัญชีธนาคารจริง,
 * เช็ค (วันที่หน้าเช็ค/เลขที่เช็ค/วันที่ฝาก), บัตรเครดิต, เงินสดย่อย, EDC/POS/Online,
 * รายการปรับลด/ปรับเพิ่ม, หัก ณ ที่จ่าย (0.5%-15%), ยอดเงินขาด/เกิน+สาเหตุ, แนบสลิป
 */
(function () {
    let cachedAccounts = null;
    let activeOptions = null;
    let channelRows = [];
    let uploadedSlipUrl = '';

    const WHT_RATES = [
        { val: 'custom', label: 'ระบุจำนวนเงิน' },
        { val: '0.5', label: '0.5%' },
        { val: '0.75', label: '0.75%' },
        { val: '1', label: '1%' },
        { val: '1.5', label: '1.5%' },
        { val: '2', label: '2%' },
        { val: '3', label: '3%' },
        { val: '5', label: '5%' },
        { val: '10', label: '10%' },
        { val: '15', label: '15%' }
    ];

    const ADJUSTMENT_TYPES = [
        'ส่วนลดพิเศษ',
        'ค่านายหน้า/ส่วนแบ่งการขาย',
        'ค่าดำเนินการ',
        'เงินประกันผลงาน',
        'ปัดเศษลง',
        'ปัดเศษขึ้น'
    ];

    const OTHER_TYPES = [
        'เครื่องรูดบัตรเครดิต (EDC)',
        'เครื่องบันทึกเงินสด (POS)',
        'ช่องทางรับชำระออนไลน์ (Online Payment Gateway)',
        'ร้านค้าออนไลน์ (Online shop/E-Commerce)'
    ];

    function fmt(n) {
        return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    async function loadBankAccounts() {
        if (cachedAccounts) return cachedAccounts;
        try {
            const res = await fetch('/api/banking/accounts');
            if (res.ok) {
                const data = await res.json();
                cachedAccounts = Array.isArray(data) ? data : (data.accounts || []);
                return cachedAccounts;
            }
        } catch (_) {}
        cachedAccounts = [];
        return cachedAccounts;
    }

    function ensureModalCss() {
        if (!document.querySelector('link[href*="flowaccount-modals.css"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/assets/css/flowaccount-modals.css?v=4';
            document.head.appendChild(link);
        }
    }

    function ensureModalDom() {
        ensureModalCss();
        if (document.getElementById('faPaymentModalOverlay')) return;
        const el = document.createElement('div');
        el.id = 'faPaymentModalOverlay';
        el.className = 'fa-modal-overlay';
        el.innerHTML = `
            <div class="fa-modal-card">
                <div class="fa-modal-header">
                    <h3 id="faPayModalTitle">บันทึกการรับชำระเงิน</h3>
                    <button type="button" class="fa-modal-close" id="faPayCloseBtn">&times;</button>
                </div>
                <div class="fa-modal-body">
                    <div class="fa-summary-strip">
                        <div class="fa-summary-doc">
                            <span id="faPayDocNum">-</span>
                            <small id="faPayPartyName">-</small>
                        </div>
                        <div class="fa-summary-amount">
                            <span id="faPayTargetLabel">ยอดที่ต้องชำระ</span>
                            <strong id="faPayTargetAmt">฿ 0.00</strong>
                        </div>
                    </div>

                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;">
                        <div class="fa-field">
                            <label id="faPayDateLabel">วันที่รับชำระ</label>
                            <input type="date" id="faPayDate">
                        </div>
                        <div class="fa-field">
                            <label>แนบไฟล์หลักฐานการเงิน (สลิป / เช็ค)</label>
                            <div style="display:flex; gap:6px; align-items:center;">
                                <input type="file" id="faPaySlipFile" accept="image/*,.pdf" style="padding:5px;">
                                <span id="faPaySlipBadge" style="font-size:11.5px; color:#059669; white-space:nowrap;"></span>
                            </div>
                        </div>
                    </div>

                    <div id="faPayChannelsContainer"></div>
                    <button type="button" class="fa-btn-add-channel" id="faAddChannelBtn">+ เพิ่มช่องทางการชำระเงิน</button>

                    <div class="fa-toggle-row" id="faAdjRow">
                        <label class="fa-chk"><input type="checkbox" id="faAdjEnabled"> รายการปรับลด/เพิ่ม:</label>
                        <select id="faAdjType" disabled style="flex:1; min-width:160px;">
                            ${ADJUSTMENT_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}
                        </select>
                        <input type="number" id="faAdjAmount" step="0.01" value="0" disabled style="width:120px; text-align:right;">
                    </div>

                    <div class="fa-toggle-row">
                        <label class="fa-chk"><input type="checkbox" id="faWhtEnabled"> หักภาษี ณ ที่จ่าย:</label>
                        <select id="faWhtRate" disabled style="width:130px;">
                            ${WHT_RATES.map(r => `<option value="${r.val}" ${r.val === '3' ? 'selected' : ''}>${r.label}</option>`).join('')}
                        </select>
                        <input type="number" id="faWhtAmount" step="0.01" value="0" disabled style="width:130px; text-align:right;">
                    </div>

                    <div class="fa-totals-box">
                        <div class="fa-totals-line">
                            <span>ยอดรวมทุกช่องทาง</span>
                            <strong id="faSumChannels">฿ 0.00</strong>
                        </div>
                        <div class="fa-totals-line" id="faSumWhtRow" style="display:none; color:#b45309;">
                            <span>ภาษีหัก ณ ที่จ่าย</span>
                            <span id="faSumWht">฿ 0.00</span>
                        </div>
                        <div class="fa-totals-line" id="faSumAdjRow" style="display:none; color:#6d28d9;">
                            <span>รายการปรับลด/เพิ่ม</span>
                            <span id="faSumAdj">฿ 0.00</span>
                        </div>
                        <div class="fa-totals-line net">
                            <span id="faNetLabel">ยอดรับสุทธิ (ตัดยอดเอกสาร)</span>
                            <span id="faNetTotal">฿ 0.00</span>
                        </div>
                        <div class="fa-totals-line" style="font-size:12.5px; color:#475569;">
                            <span>ยอดคงค้างหลังรายการนี้</span>
                            <strong id="faRemainAfter">฿ 0.00</strong>
                        </div>
                    </div>

                    <div class="fa-diff-warn" id="faDiffBox" style="display:none;">
                        <div style="display:flex; justify-content:space-between; font-size:12.5px; font-weight:600; color:#92400e; margin-bottom:6px;">
                            <span id="faDiffLabel">ยอดเงินขาด/เกิน (หรือแบ่งรับชำระบางส่วน)</span>
                            <span id="faDiffVal">฿ 0.00</span>
                        </div>
                        <select id="faDiffReason" style="width:100%; padding:6px 9px; border:1px solid #fcd34d; border-radius:6px; font-size:12.5px;">
                            <option value="">-- เลือกสาเหตุ (เว้นว่างได้หากเป็นการแบ่งชำระงวด) --</option>
                            <option value="แบ่งชำระบางส่วนตามงวด">แบ่งชำระบางส่วนตามงวด (Partial Payment)</option>
                            <option value="ค่าธรรมเนียมธนาคาร">ค่าธรรมเนียมธนาคาร</option>
                            <option value="ส่วนลดเงินสด/ส่วนลดรับ">ส่วนลดเงินสด / ส่วนลดรับ</option>
                            <option value="เงินขาด/เงินเกิน (ปัดเศษ)">เงินขาด/เงินเกิน (ปัดเศษ)</option>
                        </select>
                    </div>

                    <div id="faAutoReceiptWrap" style="margin-bottom:10px; display:none;">
                        <label style="display:inline-flex; align-items:center; gap:8px; font-weight:600; color:#065f46; cursor:pointer;">
                            <input type="checkbox" id="faAutoReceiptChk" checked style="width:16px; height:16px; accent-color:#059669;">
                            <span>ออกใบเสร็จรับเงิน (RE) เชื่อมโยงอัตโนมัติ</span>
                        </label>
                    </div>

                    <div id="faAutoWhtWrap" style="margin-bottom:10px; display:none;">
                        <label style="display:inline-flex; align-items:center; gap:8px; font-weight:600; color:#b45309; cursor:pointer;">
                            <input type="checkbox" id="faAutoWhtChk" style="width:16px; height:16px; accent-color:#b45309;">
                            <span>ออกหนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ) อัตโนมัติหลังบันทึก</span>
                        </label>
                    </div>

                    <div class="fa-field">
                        <label>หมายเหตุการชำระเงิน</label>
                        <textarea id="faPayNotes" rows="2" placeholder="ระบุรายละเอียดเพิ่มเติม (ถ้ามี)..."></textarea>
                    </div>
                </div>
                <div class="fa-modal-footer">
                    <button type="button" class="fa-btn-secondary" id="faPayCancelBtn">ยกเลิก</button>
                    <button type="button" class="fa-btn-primary" id="faPaySubmitBtn">บันทึกการรับชำระเงิน</button>
                </div>
            </div>
        `;
        document.body.appendChild(el);

        document.getElementById('faPayCloseBtn').addEventListener('click', closeModal);
        document.getElementById('faPayCancelBtn').addEventListener('click', closeModal);
        el.addEventListener('click', (e) => { if (e.target === el) closeModal(); });

        document.getElementById('faAddChannelBtn').addEventListener('click', () => {
            const rem = Math.max(0, getTargetAmount() - sumChannels());
            channelRows.push({ method: 'TRANSFER', amount: rem > 0 ? Number(rem.toFixed(2)) : 0 });
            renderChannels();
            recalc();
        });

        document.getElementById('faAdjEnabled').addEventListener('change', (e) => {
            document.getElementById('faAdjType').disabled = !e.target.checked;
            document.getElementById('faAdjAmount').disabled = !e.target.checked;
            if (!e.target.checked) document.getElementById('faAdjAmount').value = '0';
            recalc();
        });
        document.getElementById('faAdjType').addEventListener('change', recalc);
        document.getElementById('faAdjAmount').addEventListener('input', recalc);

        document.getElementById('faWhtEnabled').addEventListener('change', (e) => {
            const on = e.target.checked;
            document.getElementById('faWhtRate').disabled = !on;
            document.getElementById('faWhtAmount').disabled = !on;
            if (on) autoCalcWhtFromRate();
            else document.getElementById('faWhtAmount').value = '0';
            updateAutoWhtVisibility();
            recalc();
        });
        document.getElementById('faWhtRate').addEventListener('change', () => { autoCalcWhtFromRate(); recalc(); });
        document.getElementById('faWhtAmount').addEventListener('input', recalc);

        document.getElementById('faPaySlipFile').addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const badge = document.getElementById('faPaySlipBadge');
            badge.textContent = 'กำลังอัปโหลด...';
            try {
                const fd = new FormData();
                fd.append('file', file);
                fd.append('prefix', 'slips');
                const res = await fetch('/api/upload', { method: 'POST', body: fd });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'อัปโหลดไม่สำเร็จ');
                uploadedSlipUrl = data.publicUrl || data.url || data.fileUrl || '';
                badge.style.color = '#059669';
                badge.textContent = 'แนบไฟล์แล้ว';
            } catch (err) {
                badge.textContent = 'อัปโหลดไม่สำเร็จ';
                badge.style.color = '#dc2626';
            }
        });

        document.getElementById('faPaySubmitBtn').addEventListener('click', submitPayment);
    }

    function getTargetAmount() {
        return Number(activeOptions?.balanceDue ?? activeOptions?.grandTotal ?? 0);
    }

    function getBaseForWht() {
        // WHT is calculated on pre-VAT base if provided, else target / 1.07 when VAT exists, else target
        if (activeOptions?.subtotal > 0) return Number(activeOptions.subtotal);
        return getTargetAmount();
    }

    function isExpensePreDeductedWht() {
        return activeOptions?.mode === 'expense' && Number(activeOptions?.whtAmount || 0) > 0;
    }

    function autoCalcWhtFromRate() {
        const rateVal = document.getElementById('faWhtRate').value;
        if (rateVal === 'custom') return;
        const rate = parseFloat(rateVal) || 0;
        const wht = Math.round(getBaseForWht() * rate) / 100;
        document.getElementById('faWhtAmount').value = wht.toFixed(2);
        // Auto adjust first channel if still matching full target (skip if expense net_total already deducted WHT)
        if (channelRows.length === 1 && !isExpensePreDeductedWht()) {
            const netCash = Math.max(0, getTargetAmount() - wht);
            channelRows[0].amount = Number(netCash.toFixed(2));
            renderChannels();
        }
    }

    function updateAutoWhtVisibility() {
        const wrap = document.getElementById('faAutoWhtWrap');
        if (!wrap) return;
        const show = activeOptions?.mode === 'expense' && document.getElementById('faWhtEnabled').checked;
        wrap.style.display = show ? 'block' : 'none';
    }

    function sumChannels() {
        return channelRows.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
    }

    function accountOptionsHtml(selectedId, filterPetty = false) {
        const list = (cachedAccounts || []).filter(a => !filterPetty || a.account_type === 'PETTY_CASH');
        const effective = list.length ? list : (cachedAccounts || []);
        const opts = effective.map(a => {
            const label = `${a.account_name}${a.account_number ? ' (' + a.account_number + ')' : ''} · คงเหลือ ฿${fmt(a.current_balance)}`;
            return `<option value="${a.id}" data-name="${esc(a.account_name)}" ${String(a.id) === String(selectedId) ? 'selected' : ''}>${esc(label)}</option>`;
        });
        return `<option value="">-- ไม่ผูกบัญชีธนาคาร --</option>${opts.join('')}`;
    }

    function renderChannels() {
        const container = document.getElementById('faPayChannelsContainer');
        const isExpense = activeOptions?.mode === 'expense' || activeOptions?.mode === 'voucher';
        const methodOptions = isExpense
            ? [
                { v: 'TRANSFER', l: 'โอนเงิน (ธนาคาร)' },
                { v: 'CASH', l: 'เงินสด' },
                { v: 'CHEQUE', l: 'เช็คจ่าย' },
                { v: 'CREDIT_CARD', l: 'บัตรเครดิต' },
                { v: 'PETTY_CASH', l: 'เงินสดย่อย' },
                { v: 'OTHER', l: 'ช่องทางอื่นๆ (EDC / POS / ออนไลน์)' }
            ]
            : [
                { v: 'TRANSFER', l: 'โอนเงิน (ธนาคาร)' },
                { v: 'CASH', l: 'เงินสด' },
                { v: 'CHEQUE', l: 'เช็ค' },
                { v: 'CREDIT_CARD', l: 'บัตรเครดิต' },
                { v: 'OTHER', l: 'ช่องทางอื่นๆ (EDC / POS / ออนไลน์)' }
            ];

        container.innerHTML = channelRows.map((ch, idx) => {
            let subHtml = '';
            if (ch.method === 'TRANSFER') {
                subHtml = `
                    <div class="fa-channel-sub">
                        <div class="fa-field">
                            <label>${isExpense ? 'บัญชีโอนเงินออก' : 'บัญชีรับเงินเข้า'}</label>
                            <select class="fa-ch-acc" data-idx="${idx}">${accountOptionsHtml(ch.bank_account_id)}</select>
                        </div>
                        <div class="fa-field">
                            <label>เลขที่อ้างอิง / ค่าธรรมเนียม</label>
                            <div style="display:flex; gap:6px;">
                                <input type="text" class="fa-ch-ref" data-idx="${idx}" value="${esc(ch.ref_no)}" placeholder="เลขที่สลิป / อ้างอิง">
                                <input type="number" step="0.01" class="fa-ch-fee" data-idx="${idx}" value="${ch.fee_amount || ''}" placeholder="ค่าธรรมเนียม" style="width:105px;">
                            </div>
                        </div>
                    </div>`;
            } else if (ch.method === 'CHEQUE') {
                subHtml = `
                    <div class="fa-channel-sub">
                        <div class="fa-field">
                            <label>${isExpense ? 'บัญชีเช็คจ่าย' : 'บัญชีที่ฝากเช็ค'}</label>
                            <select class="fa-ch-acc" data-idx="${idx}">${accountOptionsHtml(ch.bank_account_id)}</select>
                        </div>
                        <div class="fa-field">
                            <label>ธนาคารหน้าเช็ค</label>
                            <input type="text" class="fa-ch-cq-bank" data-idx="${idx}" value="${esc(ch.cheque_bank)}" placeholder="เช่น กสิกรไทย / ไทยพาณิชย์">
                        </div>
                        <div class="fa-field">
                            <label>เลขที่เช็ค</label>
                            <input type="text" class="fa-ch-cq-no" data-idx="${idx}" value="${esc(ch.cheque_no)}" placeholder="เลขที่เช็ค">
                        </div>
                        <div class="fa-field">
                            <label>วันที่หน้าเช็ค</label>
                            <input type="date" class="fa-ch-cq-date" data-idx="${idx}" value="${esc(ch.cheque_date)}">
                        </div>
                        <div class="fa-field">
                            <label>${isExpense ? 'วันที่ถูกตัดบัญชี' : 'วันที่ฝากเช็ค'}</label>
                            <input type="date" class="fa-ch-cq-dep" data-idx="${idx}" value="${esc(ch.cheque_deposit_date)}">
                        </div>
                        <div class="fa-field">
                            <label>ค่าธรรมเนียมเช็ค (บาท)</label>
                            <input type="number" step="0.01" class="fa-ch-fee" data-idx="${idx}" value="${ch.fee_amount || ''}" placeholder="0.00">
                        </div>
                    </div>`;
            } else if (ch.method === 'PETTY_CASH') {
                subHtml = `
                    <div class="fa-channel-sub">
                        <div class="fa-field">
                            <label>วงเงินสดย่อย</label>
                            <select class="fa-ch-acc" data-idx="${idx}">${accountOptionsHtml(ch.bank_account_id, true)}</select>
                        </div>
                        <div class="fa-field">
                            <label>เลขที่อ้างอิง</label>
                            <input type="text" class="fa-ch-ref" data-idx="${idx}" value="${esc(ch.ref_no)}" placeholder="เลขที่ใบเบิกเงินสดย่อย">
                        </div>
                    </div>`;
            } else if (ch.method === 'CREDIT_CARD') {
                subHtml = `
                    <div class="fa-channel-sub">
                        <div class="fa-field">
                            <label>บัตรเครดิต / ผูกบัญชี</label>
                            <input type="text" class="fa-ch-ref" data-idx="${idx}" value="${esc(ch.ref_no)}" placeholder="เช่น KTC ****1234 / เลขที่อนุมัติ">
                        </div>
                        <div class="fa-field">
                            <label>ค่าธรรมเนียม (บาท)</label>
                            <input type="number" step="0.01" class="fa-ch-fee" data-idx="${idx}" value="${ch.fee_amount || ''}" placeholder="0.00">
                        </div>
                    </div>`;
            } else if (ch.method === 'OTHER') {
                subHtml = `
                    <div class="fa-channel-sub">
                        <div class="fa-field">
                            <label>ประเภทช่องทาง</label>
                            <select class="fa-ch-otype" data-idx="${idx}">
                                ${OTHER_TYPES.map(t => `<option value="${t}" ${ch.other_type === t ? 'selected' : ''}>${t}</option>`).join('')}
                            </select>
                        </div>
                        <div class="fa-field">
                            <label>ชื่อช่องทาง / เลขที่อ้างอิง</label>
                            <input type="text" class="fa-ch-ref" data-idx="${idx}" value="${esc(ch.ref_no)}" placeholder="เช่น PromptPay QR / Shopee / Omise">
                        </div>
                    </div>`;
            }

            return `
                <div class="fa-channel-card">
                    <div class="fa-channel-top">
                        <div class="fa-field">
                            <label>ช่องทาง #${idx + 1}</label>
                            <select class="fa-ch-method" data-idx="${idx}">
                                ${methodOptions.map(m => `<option value="${m.v}" ${ch.method === m.v ? 'selected' : ''}>${m.l}</option>`).join('')}
                            </select>
                        </div>
                        <div class="fa-field">
                            <label>จำนวนเงิน (บาท)</label>
                            <input type="number" step="0.01" class="fa-ch-amt" data-idx="${idx}" value="${ch.amount !== undefined ? ch.amount : 0}" style="text-align:right; font-weight:700; color:#059669;">
                        </div>
                        ${channelRows.length > 1
                            ? `<button type="button" class="fa-btn-remove-ch" data-idx="${idx}" title="ลบช่องทางนี้">ลบ</button>`
                            : '<div></div>'}
                    </div>
                    ${subHtml}
                </div>
            `;
        }).join('');

        container.querySelectorAll('.fa-ch-method').forEach(sel => sel.addEventListener('change', (e) => {
            const i = Number(e.target.dataset.idx);
            channelRows[i].method = e.target.value;
            renderChannels();
            recalc();
        }));
        container.querySelectorAll('.fa-ch-amt').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].amount = parseFloat(e.target.value) || 0;
            recalc();
        }));
        container.querySelectorAll('.fa-ch-acc').forEach(sel => sel.addEventListener('change', (e) => {
            const i = Number(e.target.dataset.idx);
            channelRows[i].bank_account_id = e.target.value ? Number(e.target.value) : null;
            const opt = e.target.selectedOptions[0];
            channelRows[i].bank_name = opt?.dataset?.name || '';
        }));
        container.querySelectorAll('.fa-ch-ref').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].ref_no = e.target.value;
        }));
        container.querySelectorAll('.fa-ch-fee').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].fee_amount = parseFloat(e.target.value) || 0;
        }));
        container.querySelectorAll('.fa-ch-cq-bank').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].cheque_bank = e.target.value;
        }));
        container.querySelectorAll('.fa-ch-cq-no').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].cheque_no = e.target.value;
        }));
        container.querySelectorAll('.fa-ch-cq-date').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].cheque_date = e.target.value;
        }));
        container.querySelectorAll('.fa-ch-cq-dep').forEach(inp => inp.addEventListener('input', (e) => {
            channelRows[Number(e.target.dataset.idx)].cheque_deposit_date = e.target.value;
        }));
        container.querySelectorAll('.fa-ch-otype').forEach(sel => sel.addEventListener('change', (e) => {
            channelRows[Number(e.target.dataset.idx)].other_type = e.target.value;
        }));
        container.querySelectorAll('.fa-btn-remove-ch').forEach(btn => btn.addEventListener('click', (e) => {
            channelRows.splice(Number(e.target.dataset.idx), 1);
            renderChannels();
            recalc();
        }));
    }

    function recalc() {
        const chSum = sumChannels();
        const whtOn = document.getElementById('faWhtEnabled').checked;
        const whtAmt = whtOn ? (parseFloat(document.getElementById('faWhtAmount').value) || 0) : 0;
        const adjOn = document.getElementById('faAdjEnabled').checked;
        const adjType = document.getElementById('faAdjType').value;
        const rawAdj = adjOn ? (parseFloat(document.getElementById('faAdjAmount').value) || 0) : 0;
        const signedAdj = adjType === 'ปัดเศษขึ้น' ? rawAdj : -rawAdj;

        const target = getTargetAmount();
        const effectiveWhtCredit = isExpensePreDeductedWht() ? 0 : whtAmt;
        const settled = Math.round((chSum + effectiveWhtCredit - signedAdj) * 100) / 100;
        const remain = Math.max(0, Math.round((target - settled) * 100) / 100);
        const diff = Math.round((settled - target) * 100) / 100;

        document.getElementById('faSumChannels').textContent = `฿ ${fmt(chSum)}`;
        document.getElementById('faSumWhtRow').style.display = whtOn && whtAmt > 0 ? 'flex' : 'none';
        document.getElementById('faSumWht').textContent = `฿ ${fmt(whtAmt)}`;
        document.getElementById('faSumAdjRow').style.display = adjOn && rawAdj !== 0 ? 'flex' : 'none';
        document.getElementById('faSumAdj').textContent = `${signedAdj < 0 ? '-' : '+'} ฿ ${fmt(Math.abs(signedAdj))}`;
        document.getElementById('faNetTotal').textContent = `฿ ${fmt(settled)}`;
        document.getElementById('faRemainAfter').textContent = `฿ ${fmt(remain)}`;

        const diffBox = document.getElementById('faDiffBox');
        if (Math.abs(diff) >= 0.01) {
            diffBox.style.display = 'block';
            document.getElementById('faDiffLabel').textContent = diff < 0 ? 'ยอดเงินน้อยกว่ายอดค้าง (แบ่งจ่าย / เงินขาด)' : 'ยอดเงินเกินกว่ายอดค้าง';
            document.getElementById('faDiffVal').textContent = `${diff > 0 ? '+' : ''}฿ ${fmt(diff)}`;
        } else {
            diffBox.style.display = 'none';
        }
    }

    async function submitPayment() {
        if (!activeOptions) return;
        const btn = document.getElementById('faPaySubmitBtn');
        const chSum = sumChannels();
        const whtOn = document.getElementById('faWhtEnabled').checked;
        const whtRateVal = document.getElementById('faWhtRate').value;
        const whtRate = whtOn && whtRateVal !== 'custom' ? (parseFloat(whtRateVal) || 0) : 0;
        const whtAmt = whtOn ? (parseFloat(document.getElementById('faWhtAmount').value) || 0) : 0;

        if (!(chSum > 0) && !(whtAmt > 0)) {
            if (window.showToast) window.showToast('แจ้งเตือน', 'กรุณาระบุจำนวนเงินอย่างน้อย 1 ช่องทาง', 'warning');
            return;
        }

        const adjOn = document.getElementById('faAdjEnabled').checked;
        const adjType = adjOn ? document.getElementById('faAdjType').value : null;
        const rawAdj = adjOn ? (parseFloat(document.getElementById('faAdjAmount').value) || 0) : 0;
        const signedAdj = adjType === 'ปัดเศษขึ้น' ? rawAdj : -rawAdj;
        const effectiveWhtCredit = isExpensePreDeductedWht() ? 0 : whtAmt;
        const diff = Math.round(((chSum + effectiveWhtCredit - signedAdj) - getTargetAmount()) * 100) / 100;

        const payload = {
            paid_date: document.getElementById('faPayDate').value || new Date().toISOString().split('T')[0],
            channels: channelRows.filter(c => (parseFloat(c.amount) || 0) > 0),
            amount: chSum,
            wht_rate: whtRate,
            wht_amount: whtAmt,
            adjustment_type: adjType,
            adjustment_amount: signedAdj,
            under_over_amount: Math.abs(diff) >= 0.01 ? diff : 0,
            under_over_reason: document.getElementById('faDiffReason').value || null,
            slip_url: uploadedSlipUrl || null,
            notes: document.getElementById('faPayNotes').value.trim() || null,
            auto_create_receipt: document.getElementById('faAutoReceiptChk').checked
        };

        let endpoint = `/api/documents/${activeOptions.id}/payments`;
        if (activeOptions.mode === 'expense') endpoint = `/api/expenses/${activeOptions.id}/pay`;
        else if (activeOptions.mode === 'voucher') endpoint = `/api/payment-vouchers/${activeOptions.id}/pay`;

        btn.disabled = true;
        btn.textContent = 'กำลังบันทึก...';
        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');

            // Optional auto 50 ทวิ for Expense
            if (activeOptions.mode === 'expense' && whtOn && whtAmt > 0 && document.getElementById('faAutoWhtChk').checked) {
                try {
                    await fetch(`/api/expenses/${activeOptions.id}/create-wht`, { method: 'POST' });
                } catch (_) {}
            }

            if (window.showToast) {
                const extra = data.receipt ? ` (ออกใบเสร็จ ${data.receipt.doc_number} อัตโนมัติ)` : '';
                window.showToast('บันทึกสำเร็จ', (data.message || 'บันทึกการชำระเงินเรียบร้อยแล้ว') + extra, 'success');
            }
            const cb = activeOptions.onSuccess;
            closeModal();
            if (typeof cb === 'function') cb(data);
        } catch (err) {
            if (window.showToast) window.showToast('เกิดข้อผิดพลาด', err.message, 'error');
            else alert(err.message);
        } finally {
            btn.disabled = false;
            btn.textContent = activeOptions?.submitLabel || 'บันทึกการรับชำระเงิน';
        }
    }

    function closeModal() {
        const el = document.getElementById('faPaymentModalOverlay');
        if (el) el.classList.remove('open');
        activeOptions = null;
    }

    window.openFlowPaymentModal = async function (opts) {
        ensureModalDom();
        await loadBankAccounts();
        activeOptions = opts || {};
        uploadedSlipUrl = '';

        const isExpense = opts.mode === 'expense' || opts.mode === 'voucher';
        const isRefund = opts.docType === 'CREDIT_NOTE';
        const defaultAmt = Number(opts.balanceDue !== undefined ? opts.balanceDue : (opts.grandTotal || 0));
        const initAmt = opts.partialDefault ? Math.round(defaultAmt * 50) / 100 : defaultAmt;

        const titleText = isRefund
            ? 'บันทึกการคืนเงิน (ใบลดหนี้)'
            : (isExpense ? 'บันทึกการชำระเงิน (ค่าใช้จ่าย)' : 'บันทึกการรับชำระเงิน');
        document.getElementById('faPayModalTitle').textContent = opts.title || titleText;
        document.getElementById('faPayDocNum').textContent = opts.docNumber || '-';
        document.getElementById('faPayPartyName').textContent = opts.partyName || '-';
        document.getElementById('faPayTargetLabel').textContent = isRefund ? 'ยอดที่ต้องคืน' : 'ยอดที่ต้องชำระ';
        document.getElementById('faPayTargetAmt').textContent = `฿ ${fmt(defaultAmt)}`;
        document.getElementById('faPayDateLabel').textContent = isExpense ? 'วันที่ชำระเงิน' : (isRefund ? 'วันที่คืนเงิน' : 'วันที่รับชำระ');
        document.getElementById('faNetLabel').textContent = isExpense ? 'ยอดจ่ายสุทธิ (ตัดยอดเอกสาร)' : 'ยอดรับสุทธิ (ตัดยอดเอกสาร)';
        document.getElementById('faPaySubmitBtn').textContent = opts.submitLabel || (isExpense ? 'บันทึกการชำระเงิน' : (isRefund ? 'บันทึกการคืนเงิน' : 'บันทึกการรับชำระเงิน'));

        document.getElementById('faPayDate').value = opts.defaultDate || new Date().toISOString().split('T')[0];
        document.getElementById('faPaySlipFile').value = '';
        document.getElementById('faPaySlipBadge').textContent = '';
        document.getElementById('faPayNotes').value = '';
        document.getElementById('faDiffReason').value = '';

        // Adjustment row (sales only)
        document.getElementById('faAdjRow').style.display = isExpense ? 'none' : 'flex';
        document.getElementById('faAdjEnabled').checked = false;
        document.getElementById('faAdjType').disabled = true;
        document.getElementById('faAdjAmount').disabled = true;
        document.getElementById('faAdjAmount').value = '0';

        // WHT defaults
        const preWhtRate = Number(opts.whtRate || 0);
        const whtChk = document.getElementById('faWhtEnabled');
        whtChk.checked = preWhtRate > 0;
        document.getElementById('faWhtRate').disabled = !whtChk.checked;
        document.getElementById('faWhtAmount').disabled = !whtChk.checked;
        if (preWhtRate > 0) {
            const matched = WHT_RATES.find(r => r.val === String(preWhtRate));
            document.getElementById('faWhtRate').value = matched ? matched.val : 'custom';
            document.getElementById('faWhtAmount').value = Number(opts.whtAmount || 0).toFixed(2);
        } else {
            document.getElementById('faWhtRate').value = '3';
            document.getElementById('faWhtAmount').value = '0';
        }

        // Auto receipt checkbox (INV, BN, DN only)
        const showAutoReceipt = !isExpense && ['TAX_INVOICE', 'BILLING_NOTE', 'DEBIT_NOTE'].includes(opts.docType);
        document.getElementById('faAutoReceiptWrap').style.display = showAutoReceipt ? 'block' : 'none';
        document.getElementById('faAutoReceiptChk').checked = showAutoReceipt;
        updateAutoWhtVisibility();

        const defaultBank = (cachedAccounts || []).find(a => a.is_default) || (cachedAccounts || [])[0];
        const deductWhtFromChannel = whtChk.checked && !isExpensePreDeductedWht();
        channelRows = [{
            method: 'TRANSFER',
            amount: Number(Math.max(0, initAmt - (deductWhtFromChannel ? (Number(opts.whtAmount) || 0) : 0)).toFixed(2)),
            bank_account_id: defaultBank ? defaultBank.id : null,
            bank_name: defaultBank ? defaultBank.account_name : '',
            ref_no: ''
        }];

        renderChannels();
        recalc();
        document.getElementById('faPaymentModalOverlay').classList.add('open');
    };
})();
