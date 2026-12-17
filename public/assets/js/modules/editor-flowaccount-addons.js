/**
 * FlowAccount Advance Parity — Exact FlowAccount Create/Edit Document Form Transformer & Addons
 * แปลงหน้าสร้าง/แก้ไขเอกสารทุกประเภท (QT, BN, INV, RE, CS, CN, DN, PO) ให้มีเลย์เอาต์และการกรอกข้อมูล
 * เหมือน advance.flowaccount.com 100% โดยคง DOM IDs และ Event Listeners ของ document-editor.js ครบทั้งหมด
 */
(function () {
    let loadedDoc = null;
    let attachments = [];

    const DOC_META = {
        QUOTATION: { title: 'สร้างใบเสนอราคา', editTitle: 'ใบเสนอราคา', listPage: 'quotations.html', isVendor: false },
        BILLING_NOTE: { title: 'สร้างใบวางบิล', editTitle: 'ใบวางบิล', listPage: 'billing-notes.html', isVendor: false },
        TAX_INVOICE: { title: 'สร้างใบส่งสินค้า/ใบแจ้งหนี้/ใบกำกับภาษี', editTitle: 'ใบส่งสินค้า/ใบแจ้งหนี้/ใบกำกับภาษี', listPage: 'invoices.html', isVendor: false },
        RECEIPT: { title: 'สร้างใบเสร็จรับเงิน', editTitle: 'ใบเสร็จรับเงิน', listPage: 'receipts.html', isVendor: false },
        CASH_SALE: { title: 'สร้างใบกำกับภาษี/ใบเสร็จรับเงิน (เงินสด)', editTitle: 'ใบกำกับภาษี/ใบเสร็จรับเงิน (เงินสด)', listPage: 'cash-sales.html', isVendor: false },
        CREDIT_NOTE: { title: 'สร้างใบลดหนี้/ใบกำกับภาษี', editTitle: 'ใบลดหนี้/ใบกำกับภาษี', listPage: 'credit-notes.html', isVendor: false },
        DEBIT_NOTE: { title: 'สร้างใบเพิ่มหนี้/ใบกำกับภาษี', editTitle: 'ใบเพิ่มหนี้/ใบกำกับภาษี', listPage: 'debit-notes.html', isVendor: false },
        PURCHASE_ORDER: { title: 'สร้างใบสั่งซื้อ', editTitle: 'ใบสั่งซื้อ', listPage: 'purchase-orders.html', isVendor: true }
    };

    const DEFAULT_QT_REMARKS = [
        '1. จัดส่งสินค้าฟรี',
        '2. ระยะเวลาการผลิต',
        '   2.1 7-10 วันทำการ (Catalog Basket)',
        '   2.2 15-25 วันทำการ (Custom Basket)',
        '3. ก่อนสั่งซื้อโปรดเช็คสต็อคสินค้าก่อนทุกครั้ง',
        '4. การรับประกันสินค้า 7 วันนับจากวันที่ลูกค้าได้รับสินค้า การรับประกันการเสียหายกรณีสินค้าเสียหาย ขอรับของเดิมคืนและแก้ไขให้ฟรี',
        '5. กรณีสินค้ารายการในกระเช้าหมดสต็อค ขอเปลี่ยนสินค้าทดแทนที่มีมูลค่าเท่ากันหรือมากกว่าให้ โดยจะเป็นการแจ้งให้ลูกค้าทราบก่อนล่วงหน้า',
        '6. กรณียืนยันคำสั่งซื้อแล้วไม่สามารถยกเลิกได้ทุกกรณี',
        '7. ยืนราคา 30 วันนับจากวันที่เสนอราคา'
    ].join('\n');

    const CN_REASONS = [
        { code: 'PRICE_REDUCTION', label: 'ลดราคาสินค้าที่ขายเนื่องจากสินค้าผิดข้อกำหนดที่ตกลงกัน' },
        { code: 'DEFECTIVE_RETURN', label: 'สินค้าชำรุดบกพร่อง / รับคืนสินค้าบางส่วนหรือทั้งหมด' },
        { code: 'OVERCHARGED', label: 'คำนวณราคาสินค้าหรือบริการผิดพลาดสูงกว่าความเป็นจริง' },
        { code: 'SERVICE_CANCELLED', label: 'บอกเลิกสัญญาการให้บริการ / ไม่ได้ให้บริการตามตกลง' },
        { code: 'OTHER', label: 'เหตุอื่นตามที่อธิบดีกรมสรรพากรกำหนด' }
    ];

    const DN_REASONS = [
        { code: 'PRICE_INCREASE', label: 'เพิ่มราคาสินค้าที่ขายเนื่องจากสินค้าเกินกว่าจำนวนที่ตกลงซื้อขายกัน' },
        { code: 'UNDERCHARGED', label: 'คำนวณราคาสินค้าหรือบริการผิดพลาดต่ำกว่าความเป็นจริง' },
        { code: 'EXTRA_SERVICE', label: 'มีค่าบริการหรือค่าใช้จ่ายเพิ่มเติมตามข้อตกลง' },
        { code: 'OTHER', label: 'เหตุอื่นตามที่อธิบดีกรมสรรพากรกำหนด' }
    ];

    function fmt(n) {
        return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function getDocTypeSafe() {
        return typeof window.getDocType === 'function' ? window.getDocType() : 'QUOTATION';
    }

    function ensureCss() {
        [
            '/assets/css/flowaccount-modals.css?v=4',
            '/assets/css/flowaccount-editor.css?v=3'
        ].forEach(href => {
            const base = href.split('?')[0];
            if (!document.querySelector(`link[href*="${base}"]`)) {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = href;
                document.head.appendChild(link);
            }
        });
    }

    // -------------------------------------------------------------------------
    // 1. Transform Editor Header & Card into Exact FlowAccount Create Layout
    // -------------------------------------------------------------------------
    function applyFlowAccountFormLayout() {
        const docType = getDocTypeSafe();
        const meta = DOC_META[docType] || DOC_META.QUOTATION;
        const paper = document.querySelector('.paper-canvas');
        if (!paper || document.getElementById('faFormTopGrid')) return;

        document.body.classList.add('fa-skin');

        // A. Upgrade Top Sticky Toolbar (FlowAccount style: Doc Title + Big Cyan Running No | ปิดหน้าต่าง + Green Save)
        const toolbarLeft = document.querySelector('.editor-toolbar .toolbar-left');
        const toolbarRight = document.querySelector('.editor-toolbar .toolbar-right');
        const origDocNumInput = document.querySelector('.doc-meta-badge .meta-field-row input[type="text"]');

        if (toolbarLeft) {
            toolbarLeft.innerHTML = `
                <div class="fa-toolbar-title-wrap">
                    <div class="fa-toolbar-sub">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--primary-color, #7D0A0A)" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                        <span id="faToolbarDocTitle">${esc(meta.title)}</span>
                    </div>
                    <div class="fa-toolbar-docnum-row">
                        <span class="fa-toolbar-docnum" id="faToolbarDocNum">${esc(origDocNumInput?.value || 'กำลังสร้างเลขที่...')}</span>
                        <button type="button" class="fa-toolbar-icon-btn" id="btnFaDocHistory" title="ประวัติเอกสารและการเชื่อมโยง" style="display:none;">
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                        </button>
                    </div>
                </div>
            `;
            document.getElementById('btnFaDocHistory')?.addEventListener('click', () => {
                if (loadedDoc?.id && typeof window.openDocHistoryDrawer === 'function') {
                    window.openDocHistoryDrawer(loadedDoc.id, 'document');
                }
            });

            // Sync running doc number into big cyan header (stop polling once populated)
            if (origDocNumInput) {
                let polls = 0;
                const syncDocNum = () => {
                    const el = document.getElementById('faToolbarDocNum');
                    if (!el) return;
                    const v = (origDocNumInput.value || '').trim();
                    if (v) {
                        el.textContent = v;
                    } else if (polls > 6) {
                        el.textContent = origDocNumInput.placeholder || '(สร้างเลขที่อัตโนมัติ)';
                    }
                    if (++polls > 30) clearInterval(docNumTimer);
                };
                const docNumTimer = setInterval(syncDocNum, 350);
                syncDocNum();
            }
        }

        if (toolbarRight) {
            // Hide legacy settings button in top bar (moved into card action icons like FlowAccount)
            const legacySettingsBtn = document.getElementById('btnDocSettings');
            if (legacySettingsBtn) legacySettingsBtn.style.display = 'none';

            if (!document.getElementById('btnFaCloseWindow')) {
                const closeLink = document.createElement('a');
                closeLink.id = 'btnFaCloseWindow';
                closeLink.href = meta.listPage;
                closeLink.className = 'btn-fa-close-win';
                closeLink.textContent = 'ปิดหน้าต่าง';
                toolbarRight.insertBefore(closeLink, toolbarRight.firstChild);
            }
        }

        // B. Build FlowAccount Upper 2-Column Form + Middle Metadata Bar
        const showCredit = !['CASH_SALE', 'RECEIPT'].includes(docType);
        const partyHeading = meta.isVendor ? 'ชื่อผู้จำหน่าย' : 'ชื่อลูกค้า';

        const topGrid = document.createElement('section');
        topGrid.id = 'faFormTopGrid';
        topGrid.className = 'fa-form-top';
        topGrid.innerHTML = `
            <div class="fa-form-col-left">
                <div>
                    <div class="fa-field-heading">${partyHeading}</div>
                    <div class="fa-cust-select-box" id="faMountCustomerSelect"></div>
                </div>
                <div>
                    <div class="fa-field-heading">ที่อยู่</div>
                    <div class="fa-address-stack">
                        <div id="faMountAddress"></div>
                        <div class="fa-address-stack-row" id="faMountTaxId"></div>
                        <div class="fa-address-stack-row two-col">
                            <div id="faMountBranch"></div>
                            <div id="faMountPhone"></div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="fa-form-col-right">
                <div class="fa-card-action-icons no-print">
                    <button type="button" class="fa-card-icon-btn" id="faCardBtnShare" title="แชร์ลิงก์เอกสาร">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>
                        <span>แชร์</span>
                    </button>
                    <button type="button" class="fa-card-icon-btn" id="faCardBtnPrint" title="พิมพ์เอกสาร (A4)">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                        <span>พิมพ์</span>
                    </button>
                    <button type="button" class="fa-card-icon-btn" id="faCardBtnDownload" title="ดาวน์โหลด PDF">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                        <span>ดาวน์โหลด</span>
                    </button>
                    <button type="button" class="fa-card-icon-btn" id="faCardBtnSettings" title="ตั้งค่ารูปแบบเอกสาร / โลโก้ / ตรายาง">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle></svg>
                        <span>เพิ่มเติม</span>
                    </button>
                </div>
                <div class="fa-big-total-block">
                    <div class="fa-big-total-label">จำนวนเงินรวมทั้งสิ้น</div>
                    <div class="fa-big-total-num" id="faBigTotalNum">0.00</div>
                </div>
                <div class="fa-meta-rows">
                    <div class="fa-meta-row">
                        <label>วันที่:</label>
                        <div id="faMountIssueDate"></div>
                    </div>
                    ${showCredit ? `
                    <div class="fa-meta-row">
                        <label>เครดิต (วัน):</label>
                        <div>
                            <select id="faCreditDaysQuick" data-native-select="1">
                                <option value="0">0 (เงินสด)</option>
                                <option value="7">7 วัน</option>
                                <option value="15">15 วัน</option>
                                <option value="30" selected>30 วัน</option>
                                <option value="45">45 วัน</option>
                                <option value="60">60 วัน</option>
                                <option value="90">90 วัน</option>
                            </select>
                        </div>
                    </div>
                    <div class="fa-meta-row">
                        <label>ครบกำหนด:</label>
                        <div id="faMountDueDate"></div>
                    </div>` : `
                    <div class="fa-meta-row" id="faMountPayChannelRow" style="display:none;">
                        <label>ช่องทางรับชำระ:</label>
                        <div id="faMountPayChannel"></div>
                    </div>
                    <div class="fa-meta-row" id="faMountPayAccountRow" style="display:none;">
                        <label>บัญชีรับเงิน:</label>
                        <div id="faMountPayAccount"></div>
                    </div>`}
                    <div class="fa-meta-row">
                        <label>${meta.isVendor ? 'ผู้จัดซื้อ:' : 'พนักงานขาย:'}</label>
                        <div id="faMountSalesperson"></div>
                    </div>
                    <div class="fa-meta-row">
                        <label>สกุลเงิน:</label>
                        <div>
                            <select id="faCurrencySelect" data-native-select="1">
                                <option value="THB" selected>THB - ไทย (บาท)</option>
                                <option value="USD">USD - ดอลลาร์สหรัฐ</option>
                            </select>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const midBar = document.createElement('section');
        midBar.id = 'faMidMetaBar';
        midBar.className = 'fa-mid-meta-grid';
        midBar.innerHTML = `
            <div class="fa-mid-row-3">
                <div class="fa-mid-field">
                    <label>โปรเจ็ค:</label>
                    <div id="faMountProject" style="flex:1; display:flex;"></div>
                </div>
                <div class="fa-mid-field">
                    <label>เลขที่อ้างอิง:</label>
                    <div id="faMountRefDoc" style="flex:1; display:flex;"></div>
                </div>
                <div class="fa-mid-field">
                    <label>ราคาสินค้า:</label>
                    <select id="faPriceModeSelect" data-native-select="1">
                        <option value="exclude">ราคาไม่รวมภาษี</option>
                        <option value="include">ราคารวมภาษี</option>
                        <option value="none">ไม่มีภาษีมูลค่าเพิ่ม</option>
                    </select>
                </div>
            </div>
            <div class="fa-mid-row-2">
                <div class="fa-mid-field" style="min-width:240px;">
                    <label>คลังสินค้า:</label>
                    <select id="faWarehouseSelect" data-native-select="1">
                        <option value="คลังสินค้า">คลังสินค้า</option>
                        <option value="คลังหน้าร้าน">คลังหน้าร้าน</option>
                    </select>
                </div>
                <label class="fa-entry-strip-toggle" title="เปิด/ปิดช่องกรอกส่วนลดแยกรายการ">
                    <input type="checkbox" id="faToggleLineDiscount">
                    <span>แสดงส่วนลดต่อรายการ</span>
                </label>
            </div>
        `;

        paper.insertBefore(midBar, paper.firstChild);
        paper.insertBefore(topGrid, paper.firstChild);

        // Move real existing inputs into FlowAccount slots (preserving ALL listeners!)
        const custDropWrap = document.querySelector('.customer-dropdown-wrap');
        const custSelect = document.getElementById('customerSelect');
        const mountCust = document.getElementById('faMountCustomerSelect');
        if (mountCust) {
            if (custDropWrap) mountCust.appendChild(custDropWrap);
            else if (custSelect) mountCust.appendChild(custSelect);
        }

        const addrEl = document.getElementById('customerAddress');
        if (addrEl) {
            addrEl.placeholder = 'รายละเอียดที่อยู่';
            document.getElementById('faMountAddress')?.appendChild(addrEl);
        }
        const taxEl = document.getElementById('customerTaxId');
        if (taxEl) {
            taxEl.placeholder = 'เลขประจำตัวผู้เสียภาษี (13 หลัก)';
            document.getElementById('faMountTaxId')?.appendChild(taxEl);
        }
        const branchEl = document.getElementById('customerBranch');
        if (branchEl) {
            branchEl.placeholder = 'สำนักงาน/สาขาเลขที่';
            document.getElementById('faMountBranch')?.appendChild(branchEl);
        }
        const phoneEl = document.getElementById('customerPhone');
        if (phoneEl) {
            phoneEl.style.maxWidth = 'none';
            phoneEl.placeholder = 'เบอร์โทรศัพท์';
            document.getElementById('faMountPhone')?.appendChild(phoneEl);
        }

        const issueWrap = document.getElementById('issueDateInput')?.closest('.date-picker-input-wrap') || document.getElementById('issueDateInput');
        if (issueWrap) document.getElementById('faMountIssueDate')?.appendChild(issueWrap);

        const dueWrap = document.getElementById('dueDateInput')?.closest('.date-picker-input-wrap') || document.getElementById('dueDateInput');
        if (dueWrap) document.getElementById('faMountDueDate')?.appendChild(dueWrap);

        // Move Receipt / Cash Sale payment channel controls so they stay visible in FlowAccount UI
        const recCh = document.getElementById('receiptChannelSelect') || document.getElementById('paymentMethodSelect');
        if (recCh) {
            const recChWrap = recCh.closest('.mam-select-wrap') || recCh;
            const row = document.getElementById('faMountPayChannelRow');
            const mount = document.getElementById('faMountPayChannel');
            if (row && mount) {
                recCh.style.maxWidth = 'none';
                mount.appendChild(recChWrap);
                row.style.display = 'grid';
            }
        }
        const recAcc = document.getElementById('receiptAccountInput');
        if (recAcc) {
            const row = document.getElementById('faMountPayAccountRow');
            const mount = document.getElementById('faMountPayAccount');
            if (row && mount) {
                recAcc.style.maxWidth = 'none';
                mount.appendChild(recAcc);
                row.style.display = 'grid';
            }
        }

        const spEl = document.getElementById('salespersonSelect');
        const spWrap = spEl?.closest('.mam-select-wrap') || spEl;
        if (spWrap) document.getElementById('faMountSalesperson')?.appendChild(spWrap);

        const projEl = document.getElementById('projectNameInput');
        if (projEl) {
            projEl.placeholder = 'ระบุชื่อโปรเจ็ค / โครงการ';
            document.getElementById('faMountProject')?.appendChild(projEl);
        } else {
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.id = 'projectNameInput';
            inp.placeholder = 'ระบุชื่อโปรเจ็ค / โครงการ';
            document.getElementById('faMountProject')?.appendChild(inp);
        }

        let refEl = document.getElementById('refDocNumberInput');
        if (!refEl) {
            refEl = document.createElement('input');
            refEl.type = 'text';
            refEl.id = 'refDocNumberInput';
            refEl.placeholder = 'เลขที่เอกสารอ้างอิง / PO';
        }
        document.getElementById('faMountRefDoc')?.appendChild(refEl);

        // Card Action Icon Listeners
        document.getElementById('faCardBtnSettings')?.addEventListener('click', () => {
            if (typeof window.openDocBrandingModal === 'function') window.openDocBrandingModal();
            else document.getElementById('btnDocSettings')?.click();
        });
        document.getElementById('faCardBtnPrint')?.addEventListener('click', () => {
            if (loadedDoc?.id) window.open(`print.html?id=${loadedDoc.id}`, '_blank');
            else window.showToast?.('แจ้งเตือน', 'กรุณาบันทึกเอกสารก่อนพิมพ์', 'warning');
        });
        document.getElementById('faCardBtnDownload')?.addEventListener('click', () => {
            if (loadedDoc?.id) window.open(`print.html?id=${loadedDoc.id}&download=true`, '_blank');
            else window.showToast?.('แจ้งเตือน', 'กรุณาบันทึกเอกสารก่อนดาวน์โหลด PDF', 'warning');
        });
        document.getElementById('faCardBtnShare')?.addEventListener('click', async () => {
            if (!loadedDoc?.id) {
                window.showToast?.('แจ้งเตือน', 'กรุณาบันทึกเอกสารก่อนแชร์', 'warning');
                return;
            }
            try {
                const res = await fetch(`/api/documents/${loadedDoc.id}/share`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ expires_in_days: 30 })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'สร้างลิงก์แชร์ไม่สำเร็จ');
                const shareUrl = data.share_url || `${window.location.origin}/documents/shared.html?token=${encodeURIComponent(data.token || '')}`;
                if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(shareUrl);
                    window.showToast?.('คัดลอกลิงก์แชร์แล้ว', 'คัดลอกลิงก์เอกสารออนไลน์สำหรับลูกค้าเรียบร้อย (มีอายุ 30 วัน)', 'success');
                } else {
                    prompt('คัดลอกลิงก์เอกสารสำหรับลูกค้า:', shareUrl);
                }
            } catch (err) {
                window.showToast?.('แชร์เอกสารไม่สำเร็จ', err.message, 'error');
            }
        });

        // Live sync big cyan total
        const srcTotal = document.getElementById('totalWithVatDisplay') || document.getElementById('grandTotalDisplay');
        const syncBigTotal = () => {
            const el = document.getElementById('faBigTotalNum');
            if (el && srcTotal) el.textContent = srcTotal.textContent.replace(/฿/g, '').trim() || '0.00';
        };
        if (srcTotal) {
            new MutationObserver(syncBigTotal).observe(srcTotal, { childList: true, characterData: true, subtree: true });
            syncBigTotal();
        }

        // Pre-fill FlowAccount default company remarks for brand-new documents
        const urlParams = new URLSearchParams(window.location.search);
        const isNewBlank = !urlParams.get('id') && !urlParams.get('doc') && !urlParams.get('copy') && !urlParams.get('ref');
        const remEl = document.getElementById('docRemarks');
        if (isNewBlank && remEl && !remEl.value.trim()) {
            if (docType === 'QUOTATION') remEl.value = DEFAULT_QT_REMARKS;
            else if (docType === 'RECEIPT') remEl.value = 'ใบเสร็จรับเงินจะสมบูรณ์ก็ต่อเมื่อได้รับชำระเงินแล้วเท่านั้น';
        }
    }

    // -------------------------------------------------------------------------
    // 2. Credit Note / Debit Note Reason & Original Tax Invoice Comparison Card
    // -------------------------------------------------------------------------
    function injectCnDnSection() {
        const docType = getDocTypeSafe();
        if (docType !== 'CREDIT_NOTE' && docType !== 'DEBIT_NOTE') return;
        if (document.getElementById('faCnDnReasonSection')) return;

        const itemsSection = document.querySelector('.items-table-section') || document.querySelector('.items-table')?.closest('section');
        if (!itemsSection) return;

        const isCN = docType === 'CREDIT_NOTE';
        const reasons = isCN ? CN_REASONS : DN_REASONS;
        const sec = document.createElement('section');
        sec.id = 'faCnDnReasonSection';
        sec.style.cssText = 'margin:0 0 16px; padding:14px 16px; border:1px solid var(--primary-light-border, rgba(125,10,10,0.22)); border-radius:8px; background:var(--primary-light, rgba(125,10,10,0.05));';
        sec.innerHTML = `
            <div style="font-weight:700; font-size:13.5px; color:var(--primary-color, #7D0A0A); margin-bottom:10px;">
                ${isCN ? 'ข้อมูลใบลดหนี้ (มาตรา 82/10 แห่งประมวลรัษฎากร)' : 'ข้อมูลใบเพิ่มหนี้ (มาตรา 82/9 แห่งประมวลรัษฎากร)'}
            </div>
            <div style="display:grid; grid-template-columns:1fr 1.4fr; gap:12px; margin-bottom:10px;">
                <div class="fa-field">
                    <label>อ้างอิงใบกำกับภาษีเดิม</label>
                    <select id="faOrigInvoiceSelect" data-native-select="1">
                        <option value="">-- เลือกใบกำกับภาษีเดิมเพื่อดึงข้อมูล --</option>
                    </select>
                </div>
                <div class="fa-field">
                    <label>สาเหตุการออก${isCN ? 'ใบลดหนี้' : 'ใบเพิ่มหนี้'}</label>
                    <select id="faReasonCodeSelect" data-native-select="1">
                        ${reasons.map(r => `<option value="${r.code}">${esc(r.label)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:12px;">
                <div class="fa-field">
                    <label>มูลค่าตามใบกำกับภาษีเดิม (บาท)</label>
                    <input type="number" step="0.01" id="faOrigDocTotal" value="0" style="text-align:right; font-weight:600;">
                </div>
                <div class="fa-field">
                    <label>มูลค่าที่ถูกต้อง (บาท)</label>
                    <input type="text" id="faCorrectTotalDisplay" readonly value="0.00" style="text-align:right; background:#e2e8f0; font-weight:600;">
                </div>
                <div class="fa-field">
                    <label>รายละเอียดสาเหตุเพิ่มเติม</label>
                    <input type="text" id="faReasonTextInput" placeholder="ระบุเหตุผลเพิ่มเติม...">
                </div>
            </div>
        `;
        itemsSection.parentNode.insertBefore(sec, itemsSection);

        fetch('/api/documents?doc_type=TAX_INVOICE').then(r => r.ok ? r.json() : []).then(list => {
            const sel = document.getElementById('faOrigInvoiceSelect');
            if (!sel) return;
            (list || []).filter(d => d.doc_number && d.status !== 'CANCELLED').forEach(d => {
                const opt = document.createElement('option');
                opt.value = d.doc_number;
                opt.dataset.total = d.grand_total || 0;
                opt.textContent = `${d.doc_number} — ${d.customer_name} (฿${fmt(d.grand_total)})`;
                sel.appendChild(opt);
            });
            sel.addEventListener('change', () => {
                if (!sel.value) return;
                const opt = sel.selectedOptions[0];
                if (opt?.dataset?.total) document.getElementById('faOrigDocTotal').value = Number(opt.dataset.total).toFixed(2);
                if (!loadedDoc?.id) window.location.href = `${window.location.pathname}?ref=${encodeURIComponent(sel.value)}`;
            });
        }).catch(() => {});

        const updateDiffPreview = () => {
            const orig = parseFloat(document.getElementById('faOrigDocTotal')?.value) || 0;
            const deltaText = document.getElementById('totalWithVatDisplay')?.textContent || '0';
            const delta = parseFloat(deltaText.replace(/[^\d.-]/g, '')) || 0;
            const correct = isCN ? Math.max(0, orig - delta) : (orig + delta);
            const el = document.getElementById('faCorrectTotalDisplay');
            if (el) el.value = fmt(correct);
        };
        document.getElementById('faOrigDocTotal')?.addEventListener('input', updateDiffPreview);
        const obsTarget = document.getElementById('totalWithVatDisplay') || document.getElementById('grandTotalDisplay');
        if (obsTarget) new MutationObserver(updateDiffPreview).observe(obsTarget, { childList: true, characterData: true, subtree: true });
    }

    // -------------------------------------------------------------------------
    // 3. Wire Controls: Price Mode, Credit Days, Per-Line Discount, WHT Rates, E-Sign
    // -------------------------------------------------------------------------
    function wireFormControls() {
        const itemsTable = document.querySelector('.items-table');
        if (itemsTable && !itemsTable.querySelector('th.col-item-disc')) {
            const totalTh = itemsTable.querySelector('thead th.col-total');
            if (totalTh) {
                const discTh = document.createElement('th');
                discTh.className = 'col-item-disc text-right';
                discTh.textContent = 'ส่วนลด (฿)';
                totalTh.parentNode.insertBefore(discTh, totalTh);
            }
            itemsTable.querySelectorAll('tbody tr.item-row').forEach(tr => {
                if (!tr.querySelector('td.col-item-disc')) {
                    const totalTd = tr.querySelector('td.col-total');
                    if (totalTd) {
                        const td = document.createElement('td');
                        td.className = 'col-item-disc';
                        td.innerHTML = '<input type="number" class="table-input item-discount text-right" min="0" step="0.01" value="0" placeholder="0.00">';
                        td.querySelector('input').addEventListener('input', () => window.calculateDocumentTotals?.());
                        totalTd.parentNode.insertBefore(td, totalTd);
                    }
                }
            });
        }

        // Price Mode <-> VAT checkbox/select
        const priceSel = document.getElementById('faPriceModeSelect');
        const chkVat = document.getElementById('chkVatEnabled');
        const vatSel = document.getElementById('vatTypeSelect');
        const syncPriceFromVat = () => {
            if (!priceSel) return;
            if (chkVat && !chkVat.checked) priceSel.value = 'none';
            else priceSel.value = vatSel?.value || 'exclude';
        };
        priceSel?.addEventListener('change', () => {
            const v = priceSel.value;
            if (v === 'none') {
                if (chkVat) chkVat.checked = false;
            } else {
                if (chkVat) chkVat.checked = true;
                if (vatSel) { vatSel.disabled = false; vatSel.value = v; }
            }
            window.calculateDocumentTotals?.();
        });
        chkVat?.addEventListener('change', syncPriceFromVat);
        vatSel?.addEventListener('change', syncPriceFromVat);
        syncPriceFromVat();

        // Credit Days <-> customerCreditTerms + dueDate (2-way sync!)
        const creditSel = document.getElementById('faCreditDaysQuick');
        const creditInput = document.getElementById('customerCreditTerms');
        window.syncFaCreditFromTerms = function () {
            if (!creditSel || !creditInput) return;
            const txt = String(creditInput.value || '').trim();
            const m = txt.match(/\d+/);
            const days = txt.includes('เงินสด') ? '0' : (m ? m[0] : '30');
            if (![...creditSel.options].some(o => o.value === days)) {
                const opt = document.createElement('option');
                opt.value = days;
                opt.textContent = `${days} วัน`;
                creditSel.appendChild(opt);
            }
            creditSel.value = days;
        };
        creditSel?.addEventListener('change', () => {
            const d = parseInt(creditSel.value, 10) || 0;
            if (creditInput) {
                creditInput.value = d === 0 ? 'เงินสด' : `เครดิต ${d} วัน`;
                creditInput.dispatchEvent(new Event('input', { bubbles: true }));
                creditInput.dispatchEvent(new Event('change', { bubbles: true }));
            }
            window.updateEditorDueDate?.();
        });
        creditInput?.addEventListener('change', window.syncFaCreditFromTerms);
        window.syncFaPriceFromVat = syncPriceFromVat;

        // Toggle Per-Line Discount
        const lineDiscChk = document.getElementById('faToggleLineDiscount');
        lineDiscChk?.addEventListener('change', () => {
            itemsTable?.classList.toggle('show-line-discount', lineDiscChk.checked);
        });

        // Expand WHT rates to all FlowAccount rates
        const whtSel = document.getElementById('whtTypeSelect');
        if (whtSel && whtSel.options.length < 8) {
            const prev = whtSel.value || '3';
            const rates = [
                ['0.5', '0.5%'], ['0.75', '0.75%'], ['1', '1% (ค่าขนส่ง)'], ['1.5', '1.5%'],
                ['2', '2% (ค่าโฆษณา)'], ['3', '3% (ค่าบริการ)'], ['5', '5% (ค่าเช่า)'],
                ['10', '10% (เงินปันผล)'], ['15', '15% (ดอกเบี้ย)']
            ];
            whtSel.innerHTML = rates.map(([v, l]) => `<option value="${v}" ${v === prev ? 'selected' : ''}>${l}</option>`).join('');
        }

        // E-Signature & Stamp checkbox
        const optBar = document.querySelector('.info-options-bar');
        if (optBar && !document.getElementById('chkFaShowSignature')) {
            const lbl = document.createElement('label');
            lbl.className = 'doc-checkbox-label';
            lbl.innerHTML = '<input type="checkbox" id="chkFaShowSignature" checked><span>ลายเซ็นอิเล็กทรอนิกส์และตรายาง</span>';
            optBar.insertBefore(lbl, optBar.firstChild);
        }
    }

    // -------------------------------------------------------------------------
    // 4. Attachments & Post-Save Payment Panel (Stacked Cleanly Below Paper Card)
    // -------------------------------------------------------------------------
    function injectPostSavePanels() {
        const wrapper = document.querySelector('.canvas-wrapper');
        if (!wrapper || document.getElementById('faEditorBottomPanels')) return;

        const container = document.createElement('div');
        container.id = 'faEditorBottomPanels';
        container.style.cssText = 'max-width: 1120px; width: 100%; margin: 0 auto 24px;';
        container.innerHTML = `
            <div class="fa-post-save-card" id="faAttachmentsCard">
                <div class="fa-post-save-header">
                    <h4>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary-color, #7D0A0A)" stroke-width="2"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path></svg>
                        <span>แนบไฟล์เอกสารทั่วไป (<span id="faAttCount">0</span>/10 ไฟล์)</span>
                    </h4>
                    <label class="fa-btn-secondary" style="padding:6px 14px; font-size:12.5px; cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
                        <span>เลือกไฟล์ หรือลากมาวางที่นี่</span>
                        <input type="file" id="faAttFileInput" accept="image/*,.pdf,.xls,.xlsx,.csv" style="display:none;">
                    </label>
                </div>
                <div class="fa-post-save-body" id="faAttList" style="font-size:12.5px; color:#64748b;">
                    ยังไม่มีไฟล์แนบ (รองรับ JPG, JPEG, PNG, XLS, XLSX และ PDF)
                </div>
            </div>

            <div class="fa-post-save-card" id="faPostSavePaymentCard" style="display:none;">
                <div class="fa-post-save-header">
                    <h4>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"></rect><line x1="1" y1="10" x2="23" y2="10"></line></svg>
                        <span id="faPostPayHeading">บันทึกการรับชำระเงิน</span>
                    </h4>
                    <div style="display:flex; gap:10px; align-items:center;">
                        <span id="faPostPaySummaryBadge" style="font-size:12.5px; font-weight:600; color:#475569;"></span>
                        <button type="button" class="fa-btn-primary" id="btnFaAddPayment" style="padding:7px 14px; font-size:12.5px;">+ เพิ่มการรับชำระเงิน</button>
                    </div>
                </div>
                <div class="fa-post-save-body" id="faPostPayBody"></div>
            </div>
        `;
        wrapper.appendChild(container);

        document.getElementById('faAttFileInput')?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (attachments.length >= 10) {
                window.showToast?.('แจ้งเตือน', 'แนบไฟล์ได้สูงสุด 10 ไฟล์ต่อเอกสาร', 'warning');
                return;
            }
            const fd = new FormData();
            fd.append('file', file);
            fd.append('prefix', 'documents');
            try {
                const res = await fetch('/api/upload', { method: 'POST', body: fd });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'อัปโหลดไม่สำเร็จ');
                attachments.push({ name: file.name, url: data.publicUrl || data.url || data.fileUrl || '' });
                renderAttachments();
            } catch (err) {
                window.showToast?.('อัปโหลดไม่สำเร็จ', err.message, 'error');
            }
            e.target.value = '';
        });

        document.getElementById('btnFaAddPayment')?.addEventListener('click', () => {
            if (!loadedDoc?.id || typeof window.openFlowPaymentModal !== 'function') return;
            window.openFlowPaymentModal({
                mode: 'sales',
                id: loadedDoc.id,
                docType: loadedDoc.doc_type,
                docNumber: loadedDoc.doc_number || `#${loadedDoc.id}`,
                partyName: loadedDoc.customer_name,
                subtotal: loadedDoc.subtotal,
                grandTotal: loadedDoc.grand_total,
                balanceDue: loadedDoc.balance_due > 0 ? loadedDoc.balance_due : loadedDoc.grand_total,
                whtRate: loadedDoc.wht_rate,
                whtAmount: loadedDoc.wht_amount,
                onSuccess: () => reloadLoadedDoc()
            });
        });
    }

    function renderAttachments() {
        const listEl = document.getElementById('faAttList');
        const countEl = document.getElementById('faAttCount');
        if (countEl) countEl.textContent = String(attachments.length);
        if (!listEl) return;
        if (attachments.length === 0) {
            listEl.innerHTML = 'ยังไม่มีไฟล์แนบ (รองรับ JPG, JPEG, PNG, XLS, XLSX และ PDF)';
            return;
        }
        listEl.innerHTML = `<div style="display:flex; flex-wrap:wrap; gap:8px;">${attachments.map((att, idx) => `
            <div style="display:inline-flex; align-items:center; gap:6px; padding:5px 10px; background:#f1f5f9; border:1px solid #cbd5e1; border-radius:7px;">
                <a href="${esc(att.url)}" target="_blank" style="color:var(--primary-color, #7D0A0A); font-weight:600; text-decoration:none;">${esc(att.name || 'ไฟล์แนบ')}</a>
                <button type="button" class="fa-att-del" data-idx="${idx}" style="border:none; background:none; color:#dc2626; cursor:pointer; font-weight:700;">&times;</button>
            </div>
        `).join('')}</div>`;
        listEl.querySelectorAll('.fa-att-del').forEach(btn => btn.addEventListener('click', () => {
            attachments.splice(Number(btn.dataset.idx), 1);
            renderAttachments();
        }));
    }

    async function reloadLoadedDoc() {
        if (!loadedDoc?.id) return;
        try {
            const res = await fetch(`/api/documents/${loadedDoc.id}`);
            if (res.ok) {
                loadedDoc = await res.json();
                renderPostSavePaymentPanel(loadedDoc);
            }
        } catch (_) {}
    }

    function renderPostSavePaymentPanel(doc) {
        const card = document.getElementById('faPostSavePaymentCard');
        const body = document.getElementById('faPostPayBody');
        const badge = document.getElementById('faPostPaySummaryBadge');
        const btnAdd = document.getElementById('btnFaAddPayment');
        const heading = document.getElementById('faPostPayHeading');
        if (!card || !body) return;

        const payableTypes = ['TAX_INVOICE', 'BILLING_NOTE', 'RECEIPT', 'CASH_SALE', 'CREDIT_NOTE', 'DEBIT_NOTE'];
        if (!doc || !doc.id || !payableTypes.includes(doc.doc_type)) {
            card.style.display = 'none';
            return;
        }
        card.style.display = 'block';
        const isCN = doc.doc_type === 'CREDIT_NOTE';
        heading.textContent = isCN ? 'บันทึกการคืนเงิน (ใบลดหนี้)' : 'บันทึกการรับชำระเงิน';
        btnAdd.textContent = isCN ? '+ เพิ่มการคืนเงิน' : '+ เพิ่มการรับชำระเงิน';

        const paid = Number(doc.paid_amount || 0);
        const bal = Number(doc.balance_due !== undefined ? doc.balance_due : Math.max(0, (doc.grand_total || 0) - paid));
        badge.innerHTML = `ชำระแล้ว <strong style="color:#059669;">฿${fmt(paid)}</strong> · คงค้าง <strong style="color:${bal > 0.01 ? '#d97706' : '#059669'};">฿${fmt(bal)}</strong>`;
        btnAdd.disabled = doc.status === 'CANCELLED';

        const payments = Array.isArray(doc.payments) ? doc.payments : [];
        if (payments.length === 0) {
            body.innerHTML = '<div style="color:#64748b; font-size:13px; text-align:center; padding:12px;">ยังไม่มีประวัติการรับชำระเงิน — กดปุ่ม "+ เพิ่มการรับชำระเงิน" ด้านบนเพื่อบันทึกได้ทันที</div>';
            return;
        }
        body.innerHTML = `
            <table class="fa-pay-table">
                <thead>
                    <tr>
                        <th>วันที่รับชำระ</th>
                        <th>ช่องทางรับชำระ</th>
                        <th>บัญชี / อ้างอิง</th>
                        <th style="text-align:right;">หัก ณ ที่จ่าย</th>
                        <th style="text-align:right;">ยอดรับชำระ</th>
                        <th>หมายเหตุ / สลิป</th>
                        <th style="width:60px; text-align:center;">ลบ</th>
                    </tr>
                </thead>
                <tbody>
                    ${payments.map(p => `
                        <tr>
                            <td>${esc(p.paid_date)}</td>
                            <td><strong>${esc(p.method)}</strong></td>
                            <td>${esc(p.bank_name || '-')}${p.ref_no ? `<div style="font-size:11.5px; color:#64748b;">${esc(p.ref_no)}</div>` : ''}</td>
                            <td style="text-align:right; color:#b45309;">${Number(p.wht_amount) > 0 ? '฿' + fmt(p.wht_amount) : '-'}</td>
                            <td style="text-align:right; font-weight:700; color:#059669;">฿ ${fmt(p.amount)}</td>
                            <td>${esc(p.notes || '-')}${p.slip_url ? ` <a href="${esc(p.slip_url)}" target="_blank" style="color:var(--primary-color, #7D0A0A); font-weight:600;">[ดูสลิป]</a>` : ''}</td>
                            <td style="text-align:center;"><button type="button" class="fa-btn-remove-ch fa-del-pay" data-pid="${p.id}" style="padding:3px 8px;">ลบ</button></td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
        body.querySelectorAll('.fa-del-pay').forEach(btn => btn.addEventListener('click', async () => {
            if (!confirm('ต้องการลบรายการรับชำระนี้และคืนยอดบัญชีธนาคารใช่หรือไม่?')) return;
            const res = await fetch(`/api/documents/${doc.id}/payments/${btn.dataset.pid}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (res.ok) { window.showToast?.('ลบรายการสำเร็จ', data.message, 'info'); reloadLoadedDoc(); }
            else window.showToast?.('เกิดข้อผิดพลาด', data.error || 'ลบไม่สำเร็จ', 'error');
        }));
    }

    // -------------------------------------------------------------------------
    // 5. Inline Quick Add Customer / Vendor Modal
    // -------------------------------------------------------------------------
    window.openQuickCustomerModal = function (prefillName = '', isVendor = false) {
        ensureCss();
        let overlay = document.getElementById('faQuickCustomerOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'faQuickCustomerOverlay';
            overlay.className = 'fa-modal-overlay';
            overlay.innerHTML = `
                <div class="fa-modal-card" style="max-width:520px;">
                    <div class="fa-modal-header">
                        <h3 id="faQcTitle">เพิ่มลูกค้าใหม่</h3>
                        <button type="button" class="fa-modal-close" id="faQcClose">&times;</button>
                    </div>
                    <div class="fa-modal-body">
                        <div class="fa-field" style="margin-bottom:10px;"><label>ชื่อลูกค้า / บริษัท *</label><input type="text" id="faQcName"></div>
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                            <div class="fa-field"><label>เลขประจำตัวผู้เสียภาษี (13 หลัก)</label><input type="text" id="faQcTaxId" maxlength="13"></div>
                            <div class="fa-field"><label>สำนักงาน / สาขา</label><input type="text" id="faQcBranch" value="สำนักงานใหญ่"></div>
                        </div>
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                            <div class="fa-field"><label>เบอร์โทรศัพท์</label><input type="text" id="faQcPhone"></div>
                            <div class="fa-field"><label>เครดิต (วัน)</label><input type="number" id="faQcCredit" value="30" min="0"></div>
                        </div>
                        <div class="fa-field"><label>ที่อยู่สำหรับออกเอกสาร</label><textarea id="faQcAddress" rows="2"></textarea></div>
                    </div>
                    <div class="fa-modal-footer">
                        <button type="button" class="fa-btn-secondary" id="faQcCancel">ยกเลิก</button>
                        <button type="button" class="fa-btn-primary" id="faQcSave">บันทึกและใช้งานทันที</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            overlay.querySelector('#faQcClose').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.querySelector('#faQcCancel').addEventListener('click', () => overlay.classList.remove('open'));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('open'); });
        }

        document.getElementById('faQcTitle').textContent = isVendor ? 'เพิ่มผู้จำหน่ายใหม่' : 'เพิ่มลูกค้าใหม่';
        document.getElementById('faQcName').value = prefillName || '';
        document.getElementById('faQcTaxId').value = '';
        document.getElementById('faQcBranch').value = 'สำนักงานใหญ่';
        document.getElementById('faQcPhone').value = '';
        document.getElementById('faQcCredit').value = '30';
        document.getElementById('faQcAddress').value = '';
        overlay.classList.add('open');

        document.getElementById('faQcSave').onclick = async () => {
            const name = document.getElementById('faQcName').value.trim();
            if (!name) { alert('กรุณาระบุชื่อลูกค้า/บริษัท'); return; }
            const creditDays = parseInt(document.getElementById('faQcCredit').value, 10) || 0;
            const payload = {
                name,
                tax_id: document.getElementById('faQcTaxId').value.trim(),
                branch: document.getElementById('faQcBranch').value.trim() || 'สำนักงานใหญ่',
                phone: document.getElementById('faQcPhone').value.trim(),
                address: document.getElementById('faQcAddress').value.trim(),
                credit_days: creditDays,
                credit_terms: creditDays === 0 ? 'เงินสด' : `เครดิต ${creditDays} วัน`,
                contact_type: isVendor ? 'VENDOR' : 'CUSTOMER'
            };
            const btn = document.getElementById('faQcSave');
            btn.disabled = true;
            try {
                const res = await fetch(isVendor ? '/api/vendors' : '/api/customers', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
                });
                const created = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(created.error || 'บันทึกไม่สำเร็จ');
                if (typeof window.reloadEditorCustomers === 'function') await window.reloadEditorCustomers();
                if (typeof window.selectEditorCustomer === 'function') {
                    window.selectEditorCustomer(created.name || name, created.id, payload.address, payload.tax_id, payload.branch, payload.phone, '', payload.credit_terms);
                }
                overlay.classList.remove('open');
                window.showToast?.('เพิ่มรายชื่อสำเร็จ', `บันทึกและเลือก "${name}" เรียบร้อยแล้ว`, 'success');
            } catch (err) { alert(err.message); }
            finally { btn.disabled = false; }
        };
    };

    window.getFlowAccountExtraPayload = function () {
        const extra = {
            attachments_json: attachments.length ? JSON.stringify(attachments) : null,
            currency: document.getElementById('faCurrencySelect')?.value || 'THB',
            warehouse_name: document.getElementById('faWarehouseSelect')?.value || 'คลังสินค้า',
            show_signature: document.getElementById('chkFaShowSignature') ? (document.getElementById('chkFaShowSignature').checked ? 1 : 0) : 1,
            per_line_settings_json: JSON.stringify({ showDiscount: Boolean(document.getElementById('faToggleLineDiscount')?.checked) })
        };
        const reasonSel = document.getElementById('faReasonCodeSelect');
        if (reasonSel) {
            extra.reason_code = reasonSel.value;
            const customText = document.getElementById('faReasonTextInput')?.value?.trim();
            extra.reason_text = customText || reasonSel.selectedOptions[0]?.textContent || '';
            extra.original_doc_total = parseFloat(document.getElementById('faOrigDocTotal')?.value) || 0;
        }
        return extra;
    };

    function handleDocLoaded(doc) {
        loadedDoc = doc;
        const meta = DOC_META[getDocTypeSafe()] || DOC_META.QUOTATION;
        const titleEl = document.getElementById('faToolbarDocTitle');
        if (titleEl && loadedDoc?.id) titleEl.textContent = meta.editTitle;
        const numEl = document.getElementById('faToolbarDocNum');
        if (numEl && loadedDoc?.doc_number) numEl.textContent = loadedDoc.doc_number;
        const histBtn = document.getElementById('btnFaDocHistory');
        if (histBtn && loadedDoc?.id) histBtn.style.display = 'inline-flex';

        if (loadedDoc?.credit_days !== undefined && document.getElementById('faCreditDaysQuick')) {
            const cd = String(loadedDoc.credit_days);
            const sel = document.getElementById('faCreditDaysQuick');
            if ([...sel.options].some(o => o.value === cd)) sel.value = cd;
        }
        if (loadedDoc?.currency && document.getElementById('faCurrencySelect')) {
            document.getElementById('faCurrencySelect').value = loadedDoc.currency;
        }
        if (loadedDoc?.warehouse_name && document.getElementById('faWarehouseSelect')) {
            document.getElementById('faWarehouseSelect').value = loadedDoc.warehouse_name;
        }
        if (loadedDoc?.show_signature !== undefined && document.getElementById('chkFaShowSignature')) {
            document.getElementById('chkFaShowSignature').checked = Number(loadedDoc.show_signature) !== 0;
        }
        if (loadedDoc?.attachments_json) {
            try { attachments = JSON.parse(loadedDoc.attachments_json) || []; } catch (_) { attachments = []; }
            renderAttachments();
        }
        const hasLineDisc = Array.isArray(loadedDoc?.items) && loadedDoc.items.some(it => Number(it.discount) > 0);
        if (hasLineDisc) {
            const chk = document.getElementById('faToggleLineDiscount');
            if (chk) { chk.checked = true; document.querySelector('.items-table')?.classList.add('show-line-discount'); }
            const rows = document.querySelectorAll('#itemsTbody tr.item-row');
            loadedDoc.items.forEach((it, idx) => {
                const inp = rows[idx]?.querySelector('.item-discount');
                if (inp) inp.value = Number(it.discount || 0);
            });
            window.calculateDocumentTotals?.();
        }
        if (loadedDoc?.reason_code && document.getElementById('faReasonCodeSelect')) document.getElementById('faReasonCodeSelect').value = loadedDoc.reason_code;
        if (loadedDoc?.reason_text && document.getElementById('faReasonTextInput')) document.getElementById('faReasonTextInput').value = loadedDoc.reason_text;
        if (loadedDoc?.original_doc_total && document.getElementById('faOrigDocTotal')) document.getElementById('faOrigDocTotal').value = Number(loadedDoc.original_doc_total).toFixed(2);
        window.syncFaPriceFromVat?.();
        window.syncFaCreditFromTerms?.();
        renderPostSavePaymentPanel(loadedDoc);
    }

    window.addEventListener('mam:docLoaded', (e) => handleDocLoaded(e.detail));

    window.addEventListener('mam:refLoaded', (e) => {
        const refDoc = e.detail;
        window.syncFaPriceFromVat?.();
        window.syncFaCreditFromTerms?.();
        if (Array.isArray(refDoc?.items) && refDoc.items.some(it => Number(it.discount) > 0)) {
            const chk = document.getElementById('faToggleLineDiscount');
            if (chk) { chk.checked = true; document.querySelector('.items-table')?.classList.add('show-line-discount'); }
        }
    });

    function boot() {
        ensureCss();
        applyFlowAccountFormLayout();
        injectCnDnSection();
        wireFormControls();
        injectPostSavePanels();
        if (window.__mamLastLoadedDoc && !loadedDoc) {
            handleDocLoaded(window.__mamLastLoadedDoc);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
