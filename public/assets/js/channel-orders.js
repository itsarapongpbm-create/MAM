/**
 * MAM Omnichannel Online Orders Dashboard Controller
 * จัดการออเดอร์ออนไลน์ ตรวจสอบสลิป ตัดสต็อกจริง (สำเร็จรูป/BOM) ลิ้งค์เอกสารขายและบัญชีธนาคาร
 */
(function () {
    'use strict';

    const STATUS_LABELS = {
        PENDING_PAYMENT: 'รอชำระเงิน',
        SLIP_UPLOADED: 'รอตรวจสลิป',
        PAID: 'ชำระเงินแล้ว',
        PREPARING: 'กำลังจัดเตรียม',
        SHIPPED: 'จัดส่งแล้ว',
        COMPLETED: 'ส่งมอบสำเร็จ',
        CANCELLED: 'ยกเลิกแล้ว',
        EXPIRED: 'หมดเวลาชำระ'
    };

    const PAYMENT_METHOD_LABELS = {
        PROMPTPAY_MANUAL: 'พร้อมเพย์ (PromptPay)',
        BANK_TRANSFER: 'โอนผ่านบัญชีธนาคาร',
        MANUAL_TRANSFER: 'โอนเงินแนบสลิป',
        TRANSFER: 'โอนเงินผ่านธนาคาร'
    };

    const PAYMENT_STATUS_LABELS = {
        UNPAID: 'ยังไม่ชำระเงิน',
        VERIFYING: 'รอตรวจสอบสลิป',
        PAID: 'ชำระเงินแล้ว',
        REFUNDED: 'คืนเงิน / ยกเลิกแล้ว',
        CANCELLED: 'ยกเลิกแล้ว'
    };

    const STOCK_MODE_LABELS = {
        ASSEMBLED_ONLY: 'สต็อกสำเร็จรูป',
        ASSEMBLED_PLUS_BOM: 'สำเร็จรูป + BOM',
        PREORDER: 'Pre-order (สั่งทำ)'
    };

    const RESERVATION_STATUS_LABELS = {
        ACTIVE: 'กำลังจอง',
        COMMITTED: 'ตัดสต็อกแล้ว',
        RELEASED: 'คืน/ปล่อยสต็อกแล้ว',
        EXPIRED: 'หมดเวลาจอง'
    };

    const DOC_TYPE_LABELS = {
        TAX_INVOICE: 'ใบกำกับภาษี',
        CASH_SALE: 'บิลขายสด',
        RECEIPT: 'ใบเสร็จรับเงิน'
    };

    let currentChannel = 'ALL';
    let currentStatus = 'ALL';
    let currentSearch = '';
    let activeOrderId = null;
    let activeOrderNumber = null;
    let bankAccounts = [];

    function fmtMoney(n) {
        return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /**
     * แปลง timestamp (ทั้ง ISO UTC และ SQLite YYYY-MM-DD HH:MM:SS) เป็นเวลาประเทศไทย (Asia/Bangkok)
     */
    function formatDateTimeTh(val) {
        if (!val) return '-';
        let str = String(val).trim();
        if (!str) return '-';
        // SQLite CURRENT_TIMESTAMP เก็บเป็น UTC รูปแบบ "YYYY-MM-DD HH:MM:SS" ไม่มี Z
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(str)) {
            str = str.replace(' ', 'T') + 'Z';
        }
        const d = new Date(str);
        if (Number.isNaN(d.getTime())) return str;
        try {
            return d.toLocaleString('th-TH', {
                timeZone: 'Asia/Bangkok',
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
        } catch (_) {
            return str.slice(0, 16).replace('T', ' ');
        }
    }

    function formatDateOnlyTh(val) {
        if (!val) return '-';
        const str = String(val).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
            const parts = str.split('-');
            const months = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
            return `${parseInt(parts[2], 10)} ${months[parseInt(parts[1], 10)]} ${parseInt(parts[0], 10) + 543}`;
        }
        return str;
    }

    function showToast(msg, type = 'info') {
        const el = document.getElementById('ocToast');
        if (!el) return;
        el.className = `oc-toast show ${type}`;
        el.textContent = msg;
        clearTimeout(el._timer);
        el._timer = setTimeout(() => el.classList.remove('show'), 3800);
    }

    function getCurrentUserName() {
        try {
            if (typeof window.getCurrentUser === 'function') {
                const u = window.getCurrentUser();
                if (u) return u.name || u.fullName || u.username || 'ผู้ดูแลระบบ';
            }
            const raw = localStorage.getItem('flowUser') ||
                        sessionStorage.getItem('currentUser') ||
                        localStorage.getItem('user') ||
                        localStorage.getItem('flowaccount_user');
            if (!raw) return 'ผู้ดูแลระบบ';
            const u = JSON.parse(raw);
            return u.name || u.fullName || u.username || 'ผู้ดูแลระบบ';
        } catch (_) {
            return 'ผู้ดูแลระบบ';
        }
    }

    function getDocEditorUrl(docId, docType) {
        if (!docId) return '#';
        const idParam = encodeURIComponent(docId);
        if (docType === 'TAX_INVOICE') return `/documents/invoice-new.html?id=${idParam}`;
        if (docType === 'RECEIPT') return `/documents/cash-invoice-new.html?id=${idParam}`;
        return `/documents/cash-sale-new.html?id=${idParam}`;
    }

    function updateFilterUiState() {
        const isFiltered = currentChannel !== 'ALL' || currentStatus !== 'ALL' || currentSearch.trim() !== '';
        const btnReset = document.getElementById('btnResetFilters');
        if (btnReset) btnReset.style.display = isFiltered ? 'inline-flex' : 'none';

        document.querySelectorAll('.oc-kpi-card[data-kpi-status]').forEach(card => {
            const kpiSt = card.dataset.kpiStatus;
            const active = kpiSt !== 'ALL' && currentStatus === kpiSt;
            card.classList.toggle('kpi-active', active);
            card.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    async function loadBankAccounts() {
        try {
            const res = await fetch('/api/banking/accounts');
            if (!res.ok) return;
            bankAccounts = await res.json();
        } catch (_) {}
    }

    async function loadSummary() {
        try {
            const res = await fetch('/api/channel-orders/summary');
            if (!res.ok) return;
            const data = await res.json();
            const c = data.counts || {};
            const ch = data.byChannel || {};
            const integ = data.integration || {};

            document.getElementById('kpiSlipCount').textContent = c.SLIP_UPLOADED || 0;
            document.getElementById('kpiSlipAmt').textContent = `ยอดรอยืนยัน ฿${fmtMoney(data.pendingVerifyAmount)}`;
            document.getElementById('kpiPendingCount').textContent = c.PENDING_PAYMENT || 0;
            document.getElementById('kpiPaidCount').textContent = (c.PAID || 0) + (c.PREPARING || 0);
            document.getElementById('kpiPaidRevenue').textContent = `ยอดรับชำระรวม ฿${fmtMoney(data.paidRevenue)}`;
            document.getElementById('kpiShippedCount').textContent = (c.SHIPPED || 0) + (c.COMPLETED || 0);
            document.getElementById('kpiTotalCount').textContent = `ออเดอร์ทั้งหมด ${c.total || 0} รายการ`;

            ['ALL', 'WEB', 'LINE', 'SHOPEE', 'LAZADA', 'MANUAL'].forEach(key => {
                const el = document.getElementById(`tabCount${key}`);
                if (el) el.textContent = String(ch[key] ?? (key === 'ALL' ? (c.total || 0) : 0));
            });

            // Storefront integration health bar
            const pill = document.getElementById('syncApiStatusPill');
            const pillText = document.getElementById('syncApiStatusText');
            if (pill && pillText) {
                if (integ.apiKeyConfigured) {
                    pill.classList.remove('offline');
                    pillText.textContent = 'พร้อมเชื่อมต่อหน้าร้านออนไลน์ (API Key ตั้งค่าแล้ว)';
                } else {
                    pill.classList.add('offline');
                    pillText.textContent = 'ยังไม่ได้ตั้งค่า MAM_INTEGRATION_API_KEY';
                }
            }
            const gsEl = document.getElementById('syncGiftSetsCount');
            if (gsEl) gsEl.textContent = String(integ.giftSetsCount ?? 0);
            const resEl = document.getElementById('syncReservationsCount');
            if (resEl) resEl.textContent = String(integ.activeReservationsCount ?? 0);
            const bankEl = document.getElementById('syncBankCount');
            if (bankEl) bankEl.textContent = String(integ.activeBankAccountsCount ?? 0);

            const badge = document.getElementById('sidebarPendingSlipBadge');
            if (badge) {
                const pending = c.SLIP_UPLOADED || 0;
                badge.textContent = String(pending);
                badge.style.display = pending > 0 ? 'inline-block' : 'none';
            }
        } catch (err) {
            console.error('Failed to load order summary:', err);
        }
    }

    async function loadOrders() {
        const tbody = document.getElementById('ordersTableBody');
        if (!tbody) return;

        updateFilterUiState();

        const params = new URLSearchParams();
        if (currentChannel !== 'ALL') params.set('channel', currentChannel);
        if (currentStatus !== 'ALL') params.set('status', currentStatus);
        if (currentSearch.trim()) params.set('search', currentSearch.trim());

        try {
            const res = await fetch(`/api/channel-orders?${params.toString()}`);
            if (!res.ok) throw new Error('ไม่สามารถโหลดรายการออเดอร์ได้');
            const orders = await res.json();

            if (!orders || orders.length === 0) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="9" class="oc-empty-state">
                            <svg width="36" height="36" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" fill="none">
                                <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>
                                <line x1="3" y1="6" x2="21" y2="6"></line>
                                <path d="M16 10a4 4 0 0 1-8 0"></path>
                            </svg>
                            <div style="font-weight:600;color:#334155;margin-bottom:4px;">ไม่พบคำสั่งซื้อออนไลน์ตามเงื่อนไขที่เลือก</div>
                            <div style="font-size:12.5px;">เมื่อลูกค้าสั่งซื้อจากหน้าร้าน Giftoryth หรือช่องทางออนไลน์ รายการจะเข้ามาที่ศูนย์นี้โดยอัตโนมัติ</div>
                        </td>
                    </tr>
                `;
                return;
            }

            tbody.innerHTML = orders.map(o => {
                const statusLabel = STATUS_LABELS[o.status] || o.status;
                const isCancelled = o.status === 'CANCELLED';

                let docCellHtml = '<span style="color:#94a3b8;">ยังไม่ออกเอกสาร</span>';
                if (o.linked_document_id && o.linked_doc_number) {
                    docCellHtml = `
                        <div class="oc-doc-link-group">
                            <a href="/documents/print.html?id=${encodeURIComponent(o.linked_document_id)}" target="_blank" rel="noopener" class="oc-doc-pill ${isCancelled ? 'cancelled' : ''}" title="เปิดพิมพ์เอกสาร (A4)">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                                <span>${escapeHtml(o.linked_doc_number)}</span>
                            </a>
                        </div>
                    `;
                }

                const slipTag = o.slip_url
                    ? `<div class="oc-slip-indicator"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg> แนบสลิปแล้ว</div>`
                    : '';

                const deliverySub = o.delivery_method === 'pickup'
                    ? 'รับที่ Giftory Studio'
                    : (o.delivery_time_slot || (o.tracking_number ? `พัสดุ: ${o.tracking_number}` : 'จัดส่งถึงที่อยู่'));

                return `
                    <tr>
                        <td>
                            <button type="button" class="oc-order-num-btn" data-open-order="${o.id}">${escapeHtml(o.order_number)}</button>
                            <div class="oc-sub-text">${escapeHtml(formatDateTimeTh(o.created_at))}</div>
                        </td>
                        <td><span class="oc-ch-badge oc-ch-${escapeHtml(o.channel)}">${escapeHtml(o.channel)}</span></td>
                        <td>
                            <div style="font-weight:600;color:#0f172a;">${escapeHtml(o.customer_name)}</div>
                            <div class="oc-sub-text">ผู้รับ: ${escapeHtml(o.recipient_name || o.customer_name)}${o.customer_phone ? ' • ' + escapeHtml(o.customer_phone) : ''}</div>
                        </td>
                        <td>
                            <div style="font-weight:500;">${escapeHtml(formatDateOnlyTh(o.delivery_date))}</div>
                            <div class="oc-sub-text">${escapeHtml(deliverySub)}</div>
                        </td>
                        <td style="text-align:center;font-weight:600;">${o.total_qty || o.item_count || 0} ชุด</td>
                        <td style="text-align:right;" class="oc-money">฿${fmtMoney(o.grand_total)}</td>
                        <td>
                            <span class="oc-badge oc-status-${escapeHtml(o.status)}">${escapeHtml(statusLabel)}</span>
                            ${slipTag}
                        </td>
                        <td>${docCellHtml}</td>
                        <td style="text-align:right;">
                            <button type="button" class="oc-btn oc-btn-sm ${o.status === 'SLIP_UPLOADED' ? 'oc-btn-primary' : ''}" data-open-order="${o.id}">
                                ${o.status === 'SLIP_UPLOADED' ? 'ตรวจสลิป' : 'รายละเอียด'}
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');

            tbody.querySelectorAll('[data-open-order]').forEach(btn => {
                btn.addEventListener('click', () => openOrderModal(btn.dataset.openOrder));
            });
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:36px;color:#dc2626;">เกิดข้อผิดพลาด: ${escapeHtml(err.message)}</td></tr>`;
        }
    }

    async function openOrderModal(orderIdOrNumber) {
        const modal = document.getElementById('orderDetailModal');
        const body = document.getElementById('modalBodyContent');
        const footer = document.getElementById('modalFooterActions');
        modal.classList.add('open');
        body.innerHTML = '<div style="padding:36px;text-align:center;color:#64748b;">กำลังโหลดรายละเอียดออเดอร์...</div>';
        footer.innerHTML = '';

        try {
            const res = await fetch(`/api/channel-orders/${encodeURIComponent(orderIdOrNumber)}`);
            if (!res.ok) throw new Error('ไม่พบข้อมูลออเดอร์ที่ระบุ');
            const data = await res.json();
            activeOrderId = data.order ? data.order.id : null;
            activeOrderNumber = data.order ? data.order.order_number : null;
            renderOrderModal(data);
        } catch (err) {
            body.innerHTML = `<div style="padding:24px;color:#dc2626;text-align:center;">${escapeHtml(err.message)}</div>`;
        }
    }

    function renderOrderModal({ order, items, reservations, linkedDocument, linkedBankTransaction }) {
        document.getElementById('modalOrderNumber').textContent = order.order_number;
        const chEl = document.getElementById('modalOrderChannel');
        chEl.textContent = order.channel;
        chEl.className = `oc-ch-badge oc-ch-${order.channel}`;

        const stEl = document.getElementById('modalOrderStatus');
        stEl.textContent = STATUS_LABELS[order.status] || order.status;
        stEl.className = `oc-badge oc-status-${order.status}`;

        const mapLink = (order.pinned_lat && order.pinned_lng)
            ? `<a href="https://www.google.com/maps?q=${encodeURIComponent(order.pinned_lat)},${encodeURIComponent(order.pinned_lng)}" target="_blank" rel="noopener" style="color:#7D0A0A;text-decoration:underline;margin-left:6px;font-weight:600;">เปิดพิกัดบน Google Maps</a>`
            : '';

        const cardHtml = order.greeting_card && (order.greeting_card.to || order.greeting_card.message || order.greeting_card.from)
            ? `<div class="oc-panel">
                    <div class="oc-panel-head"><h3>การ์ดอวยพร (Greeting Card)</h3></div>
                    <dl class="oc-kv">
                        <dt>ถึง (To):</dt><dd>${escapeHtml(order.greeting_card.to || '-')}</dd>
                        <dt>ข้อความ:</dt><dd>${escapeHtml(order.greeting_card.message || '-')}</dd>
                        <dt>จาก (From):</dt><dd>${escapeHtml(order.greeting_card.from || '-')}</dd>
                    </dl>
               </div>`
            : '';

        const taxHtml = order.need_tax_invoice && order.tax_invoice
            ? `<div class="oc-panel">
                    <div class="oc-panel-head"><h3>ข้อมูลออกใบกำกับภาษี (Tax Invoice)</h3></div>
                    <dl class="oc-kv">
                        <dt>ชื่อผู้เสียภาษี:</dt><dd><strong>${escapeHtml(order.tax_invoice.companyName || '-')}</strong></dd>
                        <dt>เลขผู้เสียภาษี:</dt><dd style="font-family:monospace;">${escapeHtml(order.tax_invoice.taxId || '-')}</dd>
                        <dt>สาขา:</dt><dd>${escapeHtml(order.tax_invoice.branch || 'สำนักงานใหญ่')}</dd>
                        <dt>ที่อยู่:</dt><dd>${escapeHtml(order.tax_invoice.address || '-')}</dd>
                    </dl>
               </div>`
            : '';

        const itemsHtml = (items || []).map(it => `
            <tr>
                <td>
                    <div style="font-weight:600;color:#0f172a;">${escapeHtml(it.product_name)}</div>
                    <div class="oc-sub-text">
                        SKU: <span style="font-family:monospace;color:#7D0A0A;font-weight:600;">${escapeHtml(it.sku || 'ไม่ระบุ')}</span>
                        • โหมด: ${escapeHtml(STOCK_MODE_LABELS[it.stock_mode] || it.stock_mode)}
                    </div>
                </td>
                <td style="text-align:center;font-weight:600;">${it.quantity}</td>
                <td style="text-align:right;">฿${fmtMoney(it.unit_price)}</td>
                <td style="text-align:right;font-weight:700;">฿${fmtMoney(it.total_price)}</td>
            </tr>
        `).join('');

        const resHtml = (reservations || []).length > 0
            ? `<div class="oc-panel">
                    <div class="oc-panel-head">
                        <h3>สถานะการจองและตัดสต็อกในคลัง MAM</h3>
                        <a href="../inventory/inventory.html" class="oc-quick-link">เปิดคลังสินค้า</a>
                    </div>
                    <table class="oc-table" style="font-size:12px;">
                        <thead>
                            <tr>
                                <th>รหัส / ชื่อสินค้า</th>
                                <th>ประเภท</th>
                                <th style="text-align:right;">จำนวนจอง/ตัด</th>
                                <th style="text-align:right;">คงเหลือปัจจุบัน</th>
                                <th>สถานะ</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${reservations.map(r => `
                                <tr>
                                    <td>
                                        <span style="font-family:monospace;font-weight:700;color:#7D0A0A;">${escapeHtml(r.product_code || r.sku || '-')}</span>
                                        <span> ${escapeHtml(r.product_name || '')}</span>
                                    </td>
                                    <td>${r.reservation_type === 'BOM_RAW' ? 'วัตถุดิบ BOM' : 'กระเช้าสำเร็จรูป'}</td>
                                    <td style="text-align:right;font-weight:600;">${r.qty} ${escapeHtml(r.unit || 'ชิ้น')}</td>
                                    <td style="text-align:right;color:#475569;">${r.current_stock} ${escapeHtml(r.unit || 'ชิ้น')}</td>
                                    <td><strong>${escapeHtml(RESERVATION_STATUS_LABELS[r.status] || r.status)}</strong></td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
               </div>`
            : `<div class="oc-panel">
                    <div class="oc-panel-head">
                        <h3>สถานะการจองสต็อกใน MAM</h3>
                        <a href="../inventory/gift-sets.html" class="oc-quick-link">ดูชุดกระเช้า</a>
                    </div>
                    <div style="font-size:12.5px;color:#64748b;">ออเดอร์นี้เป็นโหมด Pre-order (สั่งทำตามออเดอร์) หรือไม่มีรายการจองสต็อกชั่วคราว</div>
               </div>`;

        const slipHtml = order.slip_url
            ? `<a href="${escapeHtml(order.slip_url)}" target="_blank" rel="noopener" title="คลิกเพื่อดูรูปสลิปขนาดเต็ม"><img src="${escapeHtml(order.slip_url)}" alt="Payment Slip"></a>`
            : `<div style="text-align:center;color:#94a3b8;padding:28px;">ยังไม่มีการแนบสลิปโอนเงิน</div>`;

        // Linked Accounting & Banking Section
        let linkedRecordsHtml = '';
        if (linkedDocument || linkedBankTransaction) {
            const docCard = linkedDocument ? `
                <div class="oc-link-card">
                    <div>
                        <div style="font-size:11.5px;color:#64748b;">เอกสารขาย (${escapeHtml(DOC_TYPE_LABELS[linkedDocument.doc_type] || linkedDocument.doc_type)})</div>
                        <div style="font-weight:700;font-family:monospace;color:${linkedDocument.status === 'CANCELLED' ? '#64748b' : '#166534'};">
                            ${escapeHtml(linkedDocument.doc_number)}
                            <span style="font-family:inherit;font-size:11px;font-weight:600;margin-left:4px;">(${escapeHtml(linkedDocument.status)})</span>
                        </div>
                    </div>
                    <div style="display:flex;gap:6px;">
                        <a href="/documents/print.html?id=${encodeURIComponent(linkedDocument.id)}" target="_blank" rel="noopener" class="oc-btn oc-btn-sm">พิมพ์ A4</a>
                        <a href="${getDocEditorUrl(linkedDocument.id, linkedDocument.doc_type)}" class="oc-btn oc-btn-sm">เปิดเอกสาร</a>
                    </div>
                </div>
            ` : '';

            const bankCard = linkedBankTransaction ? `
                <div class="oc-link-card">
                    <div>
                        <div style="font-size:11.5px;color:#64748b;">รายการบัญชีธนาคาร (${escapeHtml(linkedBankTransaction.bank_code || '-')})</div>
                        <div style="font-weight:600;color:#0f172a;font-size:12.5px;">${escapeHtml(linkedBankTransaction.account_name || '-')}</div>
                        <div class="oc-sub-text">+฿${fmtMoney(linkedBankTransaction.amount)} • ${escapeHtml(formatDateOnlyTh(linkedBankTransaction.transaction_date))} ${escapeHtml(linkedBankTransaction.transaction_time || '')}</div>
                    </div>
                    <a href="../banking/index.html" class="oc-btn oc-btn-sm">ดูสมุดบัญชี</a>
                </div>
            ` : '';

            linkedRecordsHtml = `
                <div class="oc-panel">
                    <div class="oc-panel-head"><h3>การเชื่อมโยงบัญชีและการเงิน</h3></div>
                    ${docCard}
                    ${bankCard}
                </div>
            `;
        }

        const bankOptions = (bankAccounts || [])
            .filter(a => a.account_type !== 'PETTY_CASH')
            .map(a => `<option value="${a.id}" ${a.is_default ? 'selected' : ''}>${escapeHtml(a.bank_code)} — ${escapeHtml(a.account_name)} (${escapeHtml(a.account_number || '-')})</option>`)
            .join('');

        const canConfirm = ['PENDING_PAYMENT', 'SLIP_UPLOADED'].includes(order.status);
        const canFulfill = ['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED'].includes(order.status);

        document.getElementById('modalBodyContent').innerHTML = `
            <div class="oc-detail-grid">
                <div>
                    <div class="oc-panel">
                        <div class="oc-panel-head"><h3>ข้อมูลลูกค้าและการจัดส่ง</h3></div>
                        <dl class="oc-kv">
                            <dt>ผู้สั่งซื้อ:</dt><dd><strong>${escapeHtml(order.customer_name)}</strong>${order.customer_phone ? ' (' + escapeHtml(order.customer_phone) + ')' : ''}</dd>
                            <dt>อีเมล:</dt><dd>${escapeHtml(order.customer_email || '-')}</dd>
                            <dt>ผู้รับมอบ:</dt><dd>${escapeHtml(order.recipient_name || '-')}${order.recipient_phone ? ' (' + escapeHtml(order.recipient_phone) + ')' : ''}</dd>
                            <dt>วิธีรับสินค้า:</dt><dd>${order.delivery_method === 'pickup' ? 'รับเองที่ Giftory Studio' : 'จัดส่งถึงที่อยู่'}</dd>
                            <dt>ที่อยู่จัดส่ง:</dt><dd>${escapeHtml(order.shipping_address || '-')} ${mapLink}</dd>
                            <dt>กำหนดส่งมอบ:</dt><dd>${escapeHtml(formatDateOnlyTh(order.delivery_date))} ${escapeHtml(order.delivery_time_slot || '')}</dd>
                            <dt>หมายเหตุลูกค้า:</dt><dd>${escapeHtml(order.delivery_instructions || '-')}</dd>
                            ${order.delivery_note ? `<dt>บันทึกฝ่ายจัดส่ง:</dt><dd style="color:#075985;font-weight:500;">${escapeHtml(order.delivery_note)}</dd>` : ''}
                        </dl>
                    </div>

                    <div class="oc-panel">
                        <div class="oc-panel-head"><h3>รายการสินค้าในออเดอร์</h3></div>
                        <table class="oc-table" style="font-size:12.5px;">
                            <thead>
                                <tr>
                                    <th>สินค้า</th>
                                    <th style="text-align:center;">จำนวน</th>
                                    <th style="text-align:right;">ราคา/หน่วย</th>
                                    <th style="text-align:right;">รวม</th>
                                </tr>
                            </thead>
                            <tbody>${itemsHtml}</tbody>
                        </table>
                        <div class="oc-summary-totals">
                            <div>ยอดรวมสินค้า: ฿${fmtMoney(order.subtotal)}</div>
                            ${order.discount_amount > 0 ? `<div style="color:#7D0A0A;">ส่วนลด${order.coupon_code ? ' (' + escapeHtml(order.coupon_code) + ')' : ''}: -฿${fmtMoney(order.discount_amount)}</div>` : ''}
                            <div>ค่าจัดส่ง: ${order.shipping_fee > 0 ? '฿' + fmtMoney(order.shipping_fee) : 'ฟรี'}</div>
                            <div class="oc-summary-grand">ยอดสุทธิที่ต้องชำระ: ฿${fmtMoney(order.grand_total)}</div>
                        </div>
                    </div>

                    ${cardHtml}
                    ${taxHtml}
                    ${resHtml}
                </div>

                <div>
                    <div class="oc-panel">
                        <div class="oc-panel-head"><h3>หลักฐานการโอนเงิน (Slip)</h3></div>
                        <div class="oc-slip-box">${slipHtml}</div>
                        <dl class="oc-kv" style="margin-top:12px;">
                            <dt>ช่องทางชำระ:</dt><dd>${escapeHtml(PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method)}</dd>
                            <dt>สถานะชำระ:</dt><dd><strong>${escapeHtml(PAYMENT_STATUS_LABELS[order.payment_status] || order.payment_status)}</strong></dd>
                            <dt>สั่งซื้อเมื่อ:</dt><dd>${escapeHtml(formatDateTimeTh(order.created_at))}</dd>
                            <dt>แนบสลิปเมื่อ:</dt><dd>${escapeHtml(formatDateTimeTh(order.slip_uploaded_at))}</dd>
                            <dt>จองสต็อกถึง:</dt><dd>${escapeHtml(formatDateTimeTh(order.reserved_until))}</dd>
                            ${order.paid_at ? `<dt>ยืนยันชำระเมื่อ:</dt><dd>${escapeHtml(formatDateTimeTh(order.paid_at))} (${escapeHtml(order.verified_by || '-')})</dd>` : ''}
                            ${order.cancel_reason ? `<dt>หมายเหตุ/เหตุผล:</dt><dd style="color:#b91c1c;font-weight:500;">${escapeHtml(order.cancel_reason)}</dd>` : ''}
                        </dl>
                    </div>

                    ${linkedRecordsHtml}

                    ${canConfirm ? `
                    <div class="oc-panel highlight">
                        <div class="oc-panel-head"><h3>ยืนยันรับชำระเงินและตัดสต็อก</h3></div>
                        <div style="margin-bottom:10px;">
                            <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;font-weight:600;">บัญชีธนาคารที่รับยอดโอน:</label>
                            <select class="oc-select" id="confirmBankAccountId" style="width:100%;">
                                <option value="">-- ใช้บัญชีหลักอัตโนมัติ --</option>
                                ${bankOptions}
                            </select>
                        </div>
                        <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-bottom:12px;cursor:pointer;color:#334155;">
                            <input type="checkbox" id="confirmCreateDoc" checked style="margin-top:3px;">
                            <span>สร้างเอกสารขาย (${order.need_tax_invoice ? 'ใบกำกับภาษี' : 'บิลขายสด'}) และลงบัญชีธนาคารอัตโนมัติ</span>
                        </label>
                        <button type="button" class="oc-btn oc-btn-primary" id="btnConfirmPayment" style="width:100%;">
                            ยืนยันรับชำระเงิน ฿${fmtMoney(order.grand_total)} และตัดสต็อกจริง
                        </button>
                    </div>
                    ` : ''}

                    ${canFulfill ? `
                    <div class="oc-panel">
                        <div class="oc-panel-head"><h3>อัปเดตสถานะจัดเตรียมและจัดส่ง</h3></div>
                        <div style="display:grid;gap:9px;">
                            <div>
                                <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;font-weight:600;">สถานะการจัดส่ง</label>
                                <select class="oc-select" id="fulfillStatus" style="width:100%;">
                                    <option value="PAID" ${order.status === 'PAID' ? 'selected' : ''}>ชำระเงินแล้ว (รอจัดเตรียม)</option>
                                    <option value="PREPARING" ${order.status === 'PREPARING' ? 'selected' : ''}>กำลังจัดเตรียมกระเช้า</option>
                                    <option value="SHIPPED" ${order.status === 'SHIPPED' ? 'selected' : ''}>จัดส่งสินค้าแล้ว</option>
                                    <option value="COMPLETED" ${order.status === 'COMPLETED' ? 'selected' : ''}>ส่งมอบสำเร็จ</option>
                                </select>
                            </div>
                            <div>
                                <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;font-weight:600;">เลขพัสดุ / ข้อมูลผู้ส่ง (Lalamove / Grab / Flash)</label>
                                <input type="text" class="oc-input" id="fulfillTracking" style="width:100%;" placeholder="เช่น TH0123456789 หรือ Lalamove ทะเบียน..." value="${escapeHtml(order.tracking_number || '')}">
                            </div>
                            <div>
                                <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;font-weight:600;">บันทึกการจัดส่งเพิ่มเติม</label>
                                <textarea class="oc-textarea" id="fulfillDeliveryNote" rows="2" style="width:100%;resize:vertical;" placeholder="หมายเหตุภายในสำหรับทีมจัดส่ง...">${escapeHtml(order.delivery_note || '')}</textarea>
                            </div>
                            <button type="button" class="oc-btn oc-btn-primary" id="btnSaveFulfillment">บันทึกสถานะจัดส่ง</button>
                        </div>
                    </div>
                    ` : ''}
                </div>
            </div>
        `;

        // Footer secondary actions
        const footerEl = document.getElementById('modalFooterActions');
        const leftActions = [];
        if (order.status === 'SLIP_UPLOADED') {
            leftActions.push('<button type="button" class="oc-btn oc-btn-warn" id="btnRejectSlip">ปฏิเสธสลิป (ให้แนบใหม่)</button>');
        }
        if (!['CANCELLED', 'EXPIRED'].includes(order.status)) {
            leftActions.push(`<button type="button" class="oc-btn oc-btn-danger" id="btnCancelOrder">${canFulfill ? 'ยกเลิกออเดอร์ คืนสต็อก และยกเลิกเอกสาร' : 'ยกเลิกออเดอร์ (ปล่อยสต็อกจอง)'}</button>`);
        }
        footerEl.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;">${leftActions.join('')}</div><div style="font-size:12px;color:#64748b;">ผู้ดำเนินการ: <strong style="color:#334155;">${escapeHtml(getCurrentUserName())}</strong></div>`;

        // Wire modal buttons
        const btnConfirm = document.getElementById('btnConfirmPayment');
        if (btnConfirm) {
            btnConfirm.addEventListener('click', async () => {
                if (!confirm(`ยืนยันรับชำระเงินยอด ฿${fmtMoney(order.grand_total)} และตัดสต็อกจริงสำหรับออเดอร์ ${order.order_number} หรือไม่?`)) return;
                btnConfirm.disabled = true;
                btnConfirm.textContent = 'กำลังบันทึกและตัดสต็อก...';
                try {
                    const bankId = document.getElementById('confirmBankAccountId')?.value || null;
                    const createDoc = document.getElementById('confirmCreateDoc')?.checked !== false;
                    const res = await fetch(`/api/channel-orders/${order.id}/confirm-payment`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            bank_account_id: bankId ? Number(bankId) : null,
                            verified_by: getCurrentUserName(),
                            create_document: createDoc
                        })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'ไม่สามารถยืนยันชำระเงินได้');
                    showToast(`ยืนยันสำเร็จ${data.createdDocNumber ? ' • ออกเอกสาร ' + data.createdDocNumber : ''}`, 'success');
                    await Promise.all([loadSummary(), loadOrders(), openOrderModal(order.id)]);
                } catch (err) {
                    showToast('เกิดข้อผิดพลาด: ' + err.message, 'error');
                    btnConfirm.disabled = false;
                    btnConfirm.textContent = `ยืนยันรับชำระเงิน ฿${fmtMoney(order.grand_total)} และตัดสต็อกจริง`;
                }
            });
        }

        const btnReject = document.getElementById('btnRejectSlip');
        if (btnReject) {
            btnReject.addEventListener('click', async () => {
                const reason = prompt('ระบุเหตุผลที่ปฏิเสธสลิป:', 'ยอดเงินหรือรูปสลิปไม่ชัดเจน กรุณาอัปโหลดใหม่อีกครั้ง');
                if (reason === null) return;
                try {
                    const res = await fetch(`/api/channel-orders/${order.id}/reject-slip`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ reason, verified_by: getCurrentUserName() })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'ไม่สำเร็จ');
                    showToast('ปฏิเสธสลิปและต่อเวลาจองสต็อกเรียบร้อยแล้ว', 'warning');
                    await Promise.all([loadSummary(), loadOrders(), openOrderModal(order.id)]);
                } catch (err) {
                    showToast('เกิดข้อผิดพลาด: ' + err.message, 'error');
                }
            });
        }

        const btnCancel = document.getElementById('btnCancelOrder');
        if (btnCancel) {
            btnCancel.addEventListener('click', async () => {
                const confirmIntro = canFulfill
                    ? 'ออเดอร์นี้ชำระเงินแล้ว การยกเลิกจะดำเนินการ:\n1. คืนสต็อกจริง (กระเช้าสำเร็จรูป / วัตถุดิบ BOM)\n2. ยกเลิกเอกสารขายที่ออกไว้โดยอัตโนมัติ\n3. บันทึกกลับรายการคืนเงินในบัญชีธนาคาร\n\nระบุเหตุผลในการยกเลิกออเดอร์:'
                    : 'ระบุเหตุผลในการยกเลิกออเดอร์ (ระบบจะปล่อยสต็อกจองทันที):';
                const reason = prompt(confirmIntro, 'ลูกค้าขอยกเลิก / ไม่ได้ชำระเงินตามกำหนด');
                if (reason === null) return;
                try {
                    const res = await fetch(`/api/channel-orders/${order.id}/cancel`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            reason,
                            user_name: getCurrentUserName(),
                            restock_if_paid: canFulfill,
                            cancel_linked_document: true,
                            reverse_bank_transaction: true
                        })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'ไม่สำเร็จ');
                    const extras = [];
                    if (data.restockedCount > 0) extras.push(`คืนสต็อก ${data.restockedCount} รายการ`);
                    if (data.cancelledDocumentId) extras.push('ยกเลิกเอกสารขายแล้ว');
                    if (data.reversedBankTxId) extras.push('กลับยอดบัญชีธนาคารแล้ว');
                    showToast(`ยกเลิกออเดอร์สำเร็จ${extras.length ? ' • ' + extras.join(', ') : ''}`, 'success');
                    await Promise.all([loadSummary(), loadOrders(), openOrderModal(order.id)]);
                } catch (err) {
                    showToast('เกิดข้อผิดพลาด: ' + err.message, 'error');
                }
            });
        }

        const btnFulfill = document.getElementById('btnSaveFulfillment');
        if (btnFulfill) {
            btnFulfill.addEventListener('click', async () => {
                const status = document.getElementById('fulfillStatus').value;
                const tracking_number = document.getElementById('fulfillTracking').value;
                const delivery_note = document.getElementById('fulfillDeliveryNote')?.value || '';
                btnFulfill.disabled = true;
                try {
                    const res = await fetch(`/api/channel-orders/${order.id}/fulfillment`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status, tracking_number, delivery_note })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');
                    showToast('อัปเดตสถานะจัดส่งเรียบร้อยแล้ว', 'success');
                    await Promise.all([loadSummary(), loadOrders(), openOrderModal(order.id)]);
                } catch (err) {
                    showToast('เกิดข้อผิดพลาด: ' + err.message, 'error');
                    btnFulfill.disabled = false;
                }
            });
        }
    }

    function closeModal() {
        document.getElementById('orderDetailModal').classList.remove('open');
        activeOrderId = null;
        activeOrderNumber = null;
        // ลบ ?order= / ?id= ออกจาก URL เมื่อปิดหน้าต่างเพื่อให้รีเฟรชไม่เปิดซ้ำ
        if (window.location.search) {
            const url = new URL(window.location.href);
            if (url.searchParams.has('order') || url.searchParams.has('id')) {
                url.searchParams.delete('order');
                url.searchParams.delete('id');
                window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
            }
        }
    }

    function init() {
        // Channel tabs
        document.querySelectorAll('#channelTabs .oc-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#channelTabs .oc-tab').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentChannel = btn.dataset.channel || 'ALL';
                loadOrders();
            });
        });

        // Interactive KPI cards filter
        document.querySelectorAll('.oc-kpi-card[data-kpi-status]').forEach(card => {
            card.addEventListener('click', () => {
                const targetStatus = card.dataset.kpiStatus || 'ALL';
                const statusSelect = document.getElementById('filterStatus');
                currentStatus = (currentStatus === targetStatus && targetStatus !== 'ALL') ? 'ALL' : targetStatus;
                if (statusSelect) statusSelect.value = currentStatus;
                loadOrders();
            });
        });

        // Status filter
        document.getElementById('filterStatus').addEventListener('change', (e) => {
            currentStatus = e.target.value;
            loadOrders();
        });

        // Search input
        let searchTimer = null;
        document.getElementById('searchOrderInput').addEventListener('input', (e) => {
            currentSearch = e.target.value;
            clearTimeout(searchTimer);
            searchTimer = setTimeout(loadOrders, 250);
        });

        // Reset filters
        document.getElementById('btnResetFilters')?.addEventListener('click', () => {
            currentChannel = 'ALL';
            currentStatus = 'ALL';
            currentSearch = '';
            document.querySelectorAll('#channelTabs .oc-tab').forEach(b => b.classList.toggle('active', b.dataset.channel === 'ALL'));
            document.getElementById('filterStatus').value = 'ALL';
            document.getElementById('searchOrderInput').value = '';
            loadOrders();
        });

        // Refresh button
        document.getElementById('btnRefreshOrders').addEventListener('click', () => {
            loadBankAccounts();
            loadSummary();
            loadOrders();
            showToast('รีเฟรชข้อมูลออเดอร์ออนไลน์แล้ว', 'info');
        });

        // Copy order number button
        document.getElementById('btnCopyOrderNo')?.addEventListener('click', async () => {
            if (!activeOrderNumber) return;
            try {
                await navigator.clipboard.writeText(activeOrderNumber);
                showToast(`คัดลอกเลขที่ออเดอร์ ${activeOrderNumber} แล้ว`, 'success');
            } catch (_) {
                showToast(activeOrderNumber, 'info');
            }
        });

        // Close modal handlers
        document.getElementById('btnCloseModal').addEventListener('click', closeModal);
        document.getElementById('orderDetailModal').addEventListener('click', (e) => {
            if (e.target.id === 'orderDetailModal') closeModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && document.getElementById('orderDetailModal').classList.contains('open')) {
                closeModal();
            }
        });

        // Initial load
        loadBankAccounts();
        loadSummary();
        loadOrders();

        // Deep-link support (?order=WEB-202612-0001 or ?id=123) from Documents / Banking / Inventory
        const urlParams = new URLSearchParams(window.location.search);
        const deepOrder = urlParams.get('order') || urlParams.get('id');
        if (deepOrder) {
            openOrderModal(deepOrder);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
