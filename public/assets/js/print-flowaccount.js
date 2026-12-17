/**
 * FlowAccount Advance — Pixel-Accurate Print Preview & A4 PDF Renderer
 * รองรับครบทุกเอกสาร: QT, BN, INV, RE, CS, CN, DN, PO, GOODS_RECEIPT, EXPENSE, PAYMENT_VOUCHER
 * พร้อม Sidebar ตัวเลือกพิมพ์แบบ FlowAccount: ต้นฉบับ/สำเนา, หน้าข้อมูลการรับชำระ, ตรายาง/ลายเซ็น, ภาษา ไทย/EN
 */
(function () {
    const ACCENT_COLORS = {
        QUOTATION: '#F49739',
        BILLING_NOTE: '#754595',
        TAX_INVOICE: '#2C97CE',
        RECEIPT: '#56AF31',
        CASH_SALE: '#2C97CE',
        CREDIT_NOTE: '#0B4792',
        DEBIT_NOTE: '#28A5A0',
        PURCHASE_ORDER: '#E72168',
        GOODS_RECEIPT: '#B75F5F',
        EXPENSE: '#2C97CE',
        PAYMENT_VOUCHER: '#2C97CE'
    };

    const DOC_CONFIG = {
        QUOTATION: {
            th: 'ใบเสนอราคา', en: 'QUOTATION', isSet: false, defaultCopy: false,
            sigLeftTh: 'ผู้สั่งซื้อสินค้า', sigLeftEn: 'Accepted By',
            sigRightTh: 'ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        BILLING_NOTE: {
            th: 'ใบวางบิล', en: 'BILLING NOTE', isSet: false, defaultCopy: true,
            sigLeftTh: 'ผู้รับวางบิล', sigLeftEn: 'Received By',
            sigRightTh: 'ผู้วางบิล', sigRightEn: 'Authorized Signature'
        },
        TAX_INVOICE: {
            th: 'ใบส่งสินค้า/ใบแจ้งหนี้/ใบกำกับภาษี', en: 'DELIVERY ORDER / INVOICE / TAX INVOICE', isSet: true, defaultCopy: true,
            sigLeftTh: 'ผู้รับสินค้า / บริการ', sigLeftEn: 'Received By',
            sigRightTh: 'ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        RECEIPT: {
            th: 'ใบเสร็จรับเงิน', en: 'RECEIPT', isSet: false, defaultCopy: true, hasReceiptStrip: true,
            sigLeftTh: 'ผู้รับเงิน', sigLeftEn: 'Collector',
            sigRightTh: 'ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        CASH_SALE: {
            th: 'ใบกำกับภาษี/ใบเสร็จรับเงิน (เงินสด)', en: 'TAX INVOICE / CASH RECEIPT', isSet: false, defaultCopy: true, hasReceiptStrip: true,
            sigLeftTh: 'ผู้รับสินค้า / ผู้ชำระเงิน', sigLeftEn: 'Received By',
            sigRightTh: 'ผู้อนุมัติ / ผู้รับเงิน', sigRightEn: 'Authorized Signature'
        },
        CREDIT_NOTE: {
            th: 'ใบลดหนี้/ใบกำกับภาษี', en: 'CREDIT NOTE / TAX INVOICE', isSet: true, defaultCopy: true,
            sigLeftTh: 'ผู้รับใบลดหนี้', sigLeftEn: 'Received By',
            sigRightTh: 'ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        DEBIT_NOTE: {
            th: 'ใบเพิ่มหนี้/ใบกำกับภาษี', en: 'DEBIT NOTE / TAX INVOICE', isSet: true, defaultCopy: true,
            sigLeftTh: 'ผู้รับใบเพิ่มหนี้', sigLeftEn: 'Received By',
            sigRightTh: 'ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        PURCHASE_ORDER: {
            th: 'ใบสั่งซื้อ', en: 'PURCHASE ORDER', isSet: false, defaultCopy: false, isVendor: true,
            sigLeftTh: 'ผู้ขาย / ผู้รับคำสั่งซื้อ', sigLeftEn: 'Vendor Signature',
            sigRightTh: 'ผู้อนุมัติสั่งซื้อ', sigRightEn: 'Authorized Signature'
        },
        GOODS_RECEIPT: {
            th: 'ใบรับสินค้า', en: 'GOODS RECEIPT', isSet: false, defaultCopy: false, isVendor: true,
            sigLeftTh: 'ผู้ส่งมอบสินค้า', sigLeftEn: 'Delivered By',
            sigRightTh: 'ผู้ตรวจรับสินค้า', sigRightEn: 'Received By'
        },
        EXPENSE: {
            th: 'ใบสำคัญจ่าย', en: 'PAYMENT VOUCHER', isSet: false, defaultCopy: false, isVendor: true,
            sigLeftTh: 'ผู้รับเงิน', sigLeftEn: 'Payee',
            sigRightTh: 'ผู้จ่ายเงิน / ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        },
        PAYMENT_VOUCHER: {
            th: 'ใบเตรียมจ่าย/ใบสำคัญจ่าย', en: 'PAYMENT VOUCHER', isSet: false, defaultCopy: false, isVendor: true,
            sigLeftTh: 'ผู้รับเงิน', sigLeftEn: 'Payee',
            sigRightTh: 'ผู้จ่ายเงิน / ผู้อนุมัติ', sigRightEn: 'Authorized Signature'
        }
    };

    let state = {
        doc: null,
        company: null,
        bankAccounts: [],
        branding: {},
        typeKey: 'QUOTATION',
        showOriginal: true,
        showCopy: false,
        copyCount: 1,
        showPaymentSheet: false,
        showStampSign: true,
        lang: 'th',
        isEnvelope: false
    };

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmt = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    function fmtDateDMY(iso) {
        if (!iso) return '-';
        const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
    }

    function toThaiBaht(num) {
        num = Math.round((Number(num) || 0) * 100) / 100;
        if (num <= 0) return 'ศูนย์บาทถ้วน';
        const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
        const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
        function readChunk(n) {
            if (n === 0) return '';
            const str = String(n);
            const len = str.length;
            let s = '';
            for (let i = 0; i < len; i++) {
                const d = Number(str[i]);
                const pos = len - i - 1;
                if (d === 0) continue;
                if (pos === 1 && d === 1) s += 'สิบ';
                else if (pos === 1 && d === 2) s += 'ยี่สิบ';
                else if (pos === 0 && d === 1 && len > 1) s += 'เอ็ด';
                else s += digits[d] + units[pos];
            }
            return s;
        }
        function readInt(n) {
            if (n === 0) return '';
            const high = Math.floor(n / 1000000);
            const low = n % 1000000;
            let s = '';
            if (high > 0) s += readInt(high) + 'ล้าน';
            if (low > 0) {
                if (low === 1 && high > 0) s += 'เอ็ด';
                else s += readChunk(low);
            }
            return s;
        }
        const intPart = Math.floor(num);
        const decPart = Math.round((num - intPart) * 100);
        let out = intPart > 0 ? readInt(intPart) + 'บาท' : '';
        out += decPart > 0 ? readChunk(decPart) + 'สตางค์' : 'ถ้วน';
        return out;
    }

    function buildDefaultStampSvg(compName) {
        const clean = esc(compName || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด');
        return `
            <svg width="108" height="72" viewBox="0 0 220 140" xmlns="http://www.w3.org/2000/svg">
                <ellipse cx="110" cy="70" rx="102" ry="62" fill="none" stroke="#2563eb" stroke-width="3.2" opacity="0.78"/>
                <ellipse cx="110" cy="70" rx="94" ry="54" fill="none" stroke="#2563eb" stroke-width="1.2" opacity="0.65"/>
                <text x="110" y="54" text-anchor="middle" font-family="Prompt, sans-serif" font-size="11.5" font-weight="700" fill="#1d4ed8" opacity="0.82">${clean.slice(0, 32)}</text>
                <text x="110" y="78" text-anchor="middle" font-family="Inter, sans-serif" font-size="22" font-weight="800" fill="#1d4ed8" letter-spacing="2" opacity="0.85">MAM</text>
                <text x="110" y="98" text-anchor="middle" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#1d4ed8" opacity="0.8">DESIGN AND SERVICE CO., LTD.</text>
            </svg>
        `;
    }

    function renderSingleA4Page(copyLabel) {
        const { doc, company, branding, typeKey, lang, showStampSign } = state;
        const cfg = DOC_CONFIG[typeKey] || DOC_CONFIG.QUOTATION;
        const accent = ACCENT_COLORS[typeKey] || '#2C97CE';
        const isEn = lang === 'en';

        const compName = company?.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด';
        const compBranch = company?.branch || 'สำนักงานใหญ่';
        const compAddr = company?.address || '46/14 ถนนริมคลองบางค้อ แขวงบางค้อ เขตจอมทอง กรุงเทพมหานคร 10150';
        const compTax = company?.tax_id || '0105565160161';
        const compPhone = company?.phone || '0959393979';
        const rawLogo = branding.logoSrc || branding.logoDataUrl || company?.logo_url || '';
        const logoSrc = (rawLogo && !rawLogo.includes('/uploads/custom-')) ? rawLogo : '../assets/images/mam-logo.png';
        const logoHeight = Number(branding.logoHeight) || 48;

        let titleText = isEn ? cfg.en : cfg.th;
        if (typeKey === 'RECEIPT' && Number(doc.is_tax_invoice) === 1) {
            titleText = isEn ? 'RECEIPT / TAX INVOICE' : 'ใบเสร็จรับเงิน / ใบกำกับภาษี';
        }
        const subtitleText = copyLabel
            ? (cfg.isSet ? `${copyLabel} (เอกสารออกเป็นชุด)` : copyLabel)
            : '';

        const items = Array.isArray(doc.items) && doc.items.length > 0 ? doc.items : [];
        const hasLineDisc = items.some(it => Number(it.discount) > 0);
        const vatType = doc.vat_type || 'exclude';
        const vatAmt = Number(doc.vat_amount) || 0;
        const subtotal = Number(doc.subtotal) || 0;
        const discAmt = Number(doc.discount_amount) || 0;
        const grandTotal = Number(doc.grand_total) || 0;
        const whtAmt = Number(doc.wht_amount) || 0;
        const netPay = Math.max(0, grandTotal - whtAmt);
        const vatPct = vatType === 'none' ? 0 : 7;
        const preVatForInclusive = vatType === 'include' ? Math.max(0, grandTotal - vatAmt) : 0;

        // Meta rows (exact FlowAccount fields per document type)
        const metaRows = [
            [isEn ? 'No.' : 'เลขที่', doc.doc_number || '(ฉบับร่าง)'],
            [isEn ? 'Date' : 'วันที่', fmtDateDMY(doc.issue_date)]
        ];
        if (!['QUOTATION', 'RECEIPT', 'CASH_SALE'].includes(typeKey) && doc.credit_days !== undefined) {
            metaRows.push([isEn ? 'Credit' : 'เครดิต', `${doc.credit_days || 0} วัน`]);
            if (doc.due_date) metaRows.push([isEn ? 'Due Date' : 'ครบกำหนด', fmtDateDMY(doc.due_date)]);
        } else if (typeKey === 'QUOTATION' && doc.due_date) {
            metaRows.push([isEn ? 'Valid Until' : 'ยืนราคาถึง', fmtDateDMY(doc.due_date)]);
        }
        if (doc.salesperson) metaRows.push([isEn ? 'Salesperson' : (cfg.isVendor ? 'ผู้จัดซื้อ' : 'ผู้ขาย'), doc.salesperson]);
        if (doc.ref_doc_number && doc.ref_doc_number !== '-') metaRows.push([isEn ? 'Reference' : 'อ้างอิง', doc.ref_doc_number]);
        if (doc.project_name) metaRows.push([isEn ? 'Project' : 'โปรเจ็ค', doc.project_name]);

        // CN/DN Reason & Original Value block
        const cnDnBlock = (typeKey === 'CREDIT_NOTE' || typeKey === 'DEBIT_NOTE') ? `
            <div class="fa-a4-remarks" style="margin-bottom:10px; padding:8px 10px; background:#f8fafc; border-left:3px solid ${accent};">
                <div class="fa-a4-remarks-title">${typeKey === 'CREDIT_NOTE' ? 'สาเหตุการออกใบลดหนี้' : 'สาเหตุการออกใบเพิ่มหนี้'}</div>
                <div>${esc(doc.reason_text || '-')}</div>
                ${Number(doc.original_doc_total) > 0 ? `<div style="margin-top:3px; color:#475569;">มูลค่าตามใบกำกับภาษีเดิม: <strong>${fmt(doc.original_doc_total)} บาท</strong> · มูลค่าที่ถูกต้อง: <strong>${fmt(typeKey === 'CREDIT_NOTE' ? Math.max(0, doc.original_doc_total - grandTotal) : (doc.original_doc_total + grandTotal))} บาท</strong> · ผลต่าง: <strong>${fmt(grandTotal)} บาท</strong></div>` : ''}
            </div>
        ` : '';

        // Receipt Payment Checkbox Strip (exact FlowAccount RE2026120022 style)
        let receiptStripHtml = '';
        if (cfg.hasReceiptStrip) {
            const latestPay = (doc.payments && doc.payments[0]) || null;
            const pm = String(latestPay?.method || doc.credit_terms || '').toUpperCase();
            const isCash = pm.includes('CASH') || pm.includes('เงินสด');
            const isCheque = pm.includes('CHEQUE') || pm.includes('เช็ค');
            const isCard = pm.includes('CREDIT') || pm.includes('บัตร');
            const isTransfer = !isCash && !isCheque && !isCard && (pm.includes('TRANSFER') || pm.includes('โอน') || Boolean(latestPay));
            receiptStripHtml = `
                <div class="fa-a4-receipt-paystrip">
                    <div>
                        การชำระเงินจะสมบูรณ์เมื่อบริษัทได้รับเงินเรียบร้อยแล้ว
                        <span class="fa-chk-box">${isCash ? '✓' : ''}</span>เงินสด
                        <span class="fa-chk-box">${isCheque ? '✓' : ''}</span>เช็ค
                        <span class="fa-chk-box">${isTransfer ? '✓' : ''}</span>โอนเงิน
                        <span class="fa-chk-box">${isCard ? '✓' : ''}</span>บัตรเครดิต
                    </div>
                    <div>
                        ธนาคาร <span class="fa-dotted-line">${esc(latestPay?.bank_name || '')}</span>
                        เลขที่ <span class="fa-dotted-line">${esc(latestPay?.ref_no || '')}</span>
                        วันที่ <span class="fa-dotted-line">${latestPay?.paid_date ? fmtDateDMY(latestPay.paid_date) : ''}</span>
                        จำนวนเงิน <span class="fa-dotted-line">${latestPay?.amount ? fmt(latestPay.amount) : ''}</span>
                    </div>
                </div>
            `;
        }

        const allowStamp = showStampSign && branding.showCompanyStamp !== false;
        const allowSellerSign = showStampSign && branding.showSellerSign !== false;
        const allowCustomerSign = branding.showCustomerSign !== false;
        const rawStamp = branding.stampSrc || branding.stampDataUrl || '';
        const stampSrc = (rawStamp && !rawStamp.includes('/uploads/custom-')) ? rawStamp : '../assets/images/mam-stamp.svg';
        const rawSig = branding.signatureSrc || branding.signatureDataUrl || '';
        const sigSrc = (rawSig && !rawSig.includes('/uploads/custom-')) ? rawSig : '';
        const signerName = (branding.signerName || doc.salesperson || '').trim();

        const stampHtml = allowStamp
            ? `<img src="${esc(stampSrc)}" alt="Stamp" style="max-width:118px;max-height:80px;object-fit:contain;" onerror="this.src='../assets/images/mam-stamp.svg';this.onerror=null;">`
            : '';
        const sigImgHtml = (allowSellerSign && sigSrc)
            ? `<img src="${esc(sigSrc)}" alt="Signature" style="max-height:38px;max-width:130px;object-fit:contain;" onerror="this.style.display='none'">`
            : '';
        const rightUnderLine = signerName
            ? `(${esc(signerName)})`
            : `(${isEn ? 'Seller Name' : 'ชื่อผู้ขาย'})`;

        return `
            <section class="fa-a4-page" style="--fa-accent: ${accent};">
                <div class="fa-a4-header">
                    <div>
                        <img class="fa-a4-logo" src="${esc(logoSrc)}" style="height:${logoHeight}px;max-height:68px;" alt="Logo" onerror="this.style.display='none'">
                        <div class="fa-a4-company-name">${esc(compName)} (${esc(compBranch)})</div>
                        <div class="fa-a4-company-info">
                            ${esc(compAddr)}<br>
                            เลขประจำตัวผู้เสียภาษี ${esc(compTax)}<br>
                            โทร. ${esc(compPhone)}
                        </div>
                        <div class="fa-a4-party-label">${cfg.isVendor ? (isEn ? 'Vendor' : 'ผู้จำหน่าย') : (isEn ? 'Customer' : 'ลูกค้า')}</div>
                        <div class="fa-a4-party-info">
                            ${doc.customer_contact ? `${esc(doc.customer_contact)}<br>` : ''}
                            <strong>${esc(doc.customer_name || '-')}</strong>${doc.customer_branch ? ` (${esc(doc.customer_branch)})` : ''}<br>
                            ${doc.customer_address ? `${esc(doc.customer_address)}<br>` : ''}
                            ${doc.customer_tax_id ? `เลขประจำตัวผู้เสียภาษี ${esc(doc.customer_tax_id)}` : ''}
                            ${doc.customer_phone ? ` โทร. ${esc(doc.customer_phone)}` : ''}
                        </div>
                    </div>

                    <div class="fa-a4-title-col">
                        <h1 class="fa-a4-doc-title">${esc(titleText)}</h1>
                        ${subtitleText ? `<div class="fa-a4-doc-copy-sub">${esc(subtitleText)}</div>` : ''}
                        <div class="fa-a4-meta-table">
                            ${metaRows.map(([k, v]) => `<div class="fa-a4-meta-k">${esc(k)}</div><div class="fa-a4-meta-v">${esc(v)}</div>`).join('')}
                        </div>
                    </div>
                </div>

                ${cnDnBlock}

                <table class="fa-a4-table">
                    <thead>
                        <tr>
                            <th class="c" style="width:36px;">#</th>
                            <th>${isEn ? 'Description' : 'รายละเอียด'}</th>
                            <th class="r" style="width:66px;">${isEn ? 'Qty' : 'จำนวน'}</th>
                            <th class="c" style="width:52px;"></th>
                            <th class="r" style="width:95px;">${isEn ? 'Unit Price' : 'ราคาต่อหน่วย'}</th>
                            ${hasLineDisc ? `<th class="r" style="width:76px;">${isEn ? 'Discount' : 'ส่วนลด'}</th>` : ''}
                            <th class="r" style="width:100px;">${isEn ? 'Amount' : 'ยอดรวม'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${items.map((it, idx) => `
                            <tr>
                                <td class="c">${idx + 1}</td>
                                <td>
                                    <div style="font-weight:500;">${esc(it.item_name || it.description || '-')}</div>
                                    ${it.description && it.item_name ? `<div class="fa-a4-item-desc">${esc(it.description)}</div>` : ''}
                                </td>
                                <td class="r">${Number(it.quantity || 1).toLocaleString('en-US')}</td>
                                <td class="c">${esc(it.unit || '')}</td>
                                <td class="r">${fmt(it.unit_price)}</td>
                                ${hasLineDisc ? `<td class="r">${Number(it.discount) > 0 ? fmt(it.discount) : '-'}</td>` : ''}
                                <td class="r">${fmt(it.total_amount)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>

                <div class="fa-a4-totals-grid">
                    <div class="fa-a4-baht-text">(${toThaiBaht(grandTotal)})</div>
                    <table class="fa-a4-totals-table">
                        <tr><td class="lbl">${isEn ? 'Subtotal' : 'รวมเป็นเงิน'}</td><td class="val">${fmt(subtotal)} บาท</td></tr>
                        ${discAmt > 0 ? `<tr><td class="lbl">${isEn ? 'Discount' : 'ส่วนลด'}</td><td class="val">-${fmt(discAmt)} บาท</td></tr>` : ''}
                        ${discAmt > 0 ? `<tr><td class="lbl">${isEn ? 'After Discount' : 'ราคาหลังหักส่วนลด'}</td><td class="val">${fmt(Math.max(0, subtotal - discAmt))} บาท</td></tr>` : ''}
                        <tr><td class="lbl">${isEn ? `VAT ${vatPct}%` : `ภาษีมูลค่าเพิ่ม ${vatPct}%`}</td><td class="val">${fmt(vatAmt)} บาท</td></tr>
                        ${vatType === 'include' && vatAmt > 0 ? `<tr><td class="lbl">${isEn ? 'Price Excl. VAT' : 'ราคาไม่รวมภาษีมูลค่าเพิ่ม'}</td><td class="val">${fmt(preVatForInclusive)} บาท</td></tr>` : ''}
                        <tr class="grand"><td class="lbl">${isEn ? 'Grand Total' : 'จำนวนเงินรวมทั้งสิ้น'}</td><td class="val">${fmt(grandTotal)} บาท</td></tr>
                        ${whtAmt > 0 ? `<tr><td class="lbl">${isEn ? 'Withholding Tax' : `หักภาษี ณ ที่จ่าย ${doc.wht_rate || ''}%`}</td><td class="val">-${fmt(whtAmt)} บาท</td></tr>` : ''}
                        ${whtAmt > 0 ? `<tr class="grand"><td class="lbl">${isEn ? 'Net Payable' : 'ยอดชำระ'}</td><td class="val">${fmt(netPay)} บาท</td></tr>` : ''}
                    </table>
                </div>

                ${doc.remarks ? `
                    <div class="fa-a4-remarks">
                        <div class="fa-a4-remarks-title">${isEn ? 'Remarks' : 'หมายเหตุ'}</div>
                        <div class="fa-a4-remarks-body">${esc(doc.remarks)}</div>
                    </div>
                ` : ''}

                ${receiptStripHtml}

                <div class="fa-a4-footer">
                    <div style="${allowCustomerSign ? '' : 'visibility:hidden;'}">
                        <div class="fa-a4-sig-col-title">ในนาม ${esc(doc.customer_name || '-')}</div>
                        <div class="fa-a4-sig-lines">
                            <div class="fa-a4-sig-slot"><div class="sig-val"></div><div class="sig-line">${isEn ? cfg.sigLeftEn : cfg.sigLeftTh}</div></div>
                            <div class="fa-a4-sig-slot"><div class="sig-val"></div><div class="sig-line">${isEn ? 'Date' : 'วันที่'}</div></div>
                        </div>
                    </div>
                    <div class="fa-a4-stamp-col">${stampHtml}</div>
                    <div>
                        <div class="fa-a4-sig-col-title">ในนาม ${esc(compName)}</div>
                        <div class="fa-a4-sig-lines">
                            <div class="fa-a4-sig-slot"><div class="sig-val">${sigImgHtml}</div><div class="sig-line">${rightUnderLine}</div></div>
                            <div class="fa-a4-sig-slot"><div class="sig-val">${showStampSign ? fmtDateDMY(doc.issue_date) : ''}</div><div class="sig-line">${isEn ? 'Date' : 'วันที่'}</div></div>
                        </div>
                    </div>
                </div>
            </section>
        `;
    }

    function renderPaymentInfoPage() {
        const { company, bankAccounts, branding } = state;
        const compName = company?.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด';
        const compBranch = company?.branch || 'สำนักงานใหญ่';
        const compAddr = company?.address || '46/14 ถนนริมคลองบางค้อ แขวงบางค้อ เขตจอมทอง กทม 10150';
        const compTax = company?.tax_id || '0105565160161';
        const compPhone = company?.phone || '0959393979';
        const rawPayLogo = branding.logoSrc || branding.logoDataUrl || company?.logo_url || '';
        const logoSrc = (rawPayLogo && !rawPayLogo.includes('/uploads/custom-')) ? rawPayLogo : '../assets/images/mam-logo.png';

        const banks = (bankAccounts || []).filter(b => b.account_type !== 'PETTY_CASH');
        const primary = banks[0] || {
            account_name: 'ธนาคารไทยพาณิชย์',
            branch_name: 'สาขาซีคอนบางแค',
            account_number: '232-264456-6',
            account_type: 'SAVINGS'
        };

        return `
            <section class="fa-a4-page" style="--fa-accent:#2C97CE;">
                <div class="fa-payinfo-corner"></div>
                <div style="margin-bottom:24px;">
                    <img class="fa-a4-logo" src="${esc(logoSrc)}" alt="Logo" onerror="this.style.display='none'">
                    <h1 style="font-size:22px; color:#2C97CE; margin:14px 0 8px;">ข้อมูลการรับชำระ</h1>
                    <div class="fa-a4-company-name">${esc(compName)} (${esc(compBranch)})</div>
                    <div class="fa-a4-company-info">${esc(compAddr)}<br>เลขประจำตัวผู้เสียภาษี ${esc(compTax)}<br>โทร. ${esc(compPhone)}</div>
                </div>

                <div class="fa-payinfo-block">
                    <div>
                        <h3 style="margin:0 0 8px; color:#2C97CE; font-size:15px;">โอนเงินผ่านบัญชีธนาคาร</h3>
                        ${(banks.length ? banks : [primary]).map(b => `
                            <div style="margin-bottom:10px; font-size:13px; line-height:1.6;">
                                <strong>${esc(b.account_name)}</strong> ${b.branch_name ? `(${esc(b.branch_name)})` : ''}<br>
                                เลขที่บัญชี: <strong style="color:#0f172a; font-size:14px;">${esc(b.account_number || '-')}</strong><br>
                                ชื่อบัญชี: ${esc(compName)}
                            </div>
                        `).join('')}
                    </div>
                    <div class="fa-bank-card">
                        <div style="font-size:12px; color:#64748b;">บัญชีหลักสำหรับรับโอน</div>
                        <div style="font-size:18px; font-weight:700; color:#2C97CE; margin:4px 0;">${esc(primary.account_number || '232-264456-6')}</div>
                        <div style="font-size:13px; font-weight:600; color:#1e293b;">${esc(primary.account_name)}</div>
                        <div style="font-size:12px; color:#475569;">${esc(compName)}</div>
                    </div>
                </div>

                <div class="fa-payinfo-block">
                    <div>
                        <h3 style="margin:0 0 8px; color:#2C97CE; font-size:15px;">สั่งจ่ายเช็ค</h3>
                        <div style="font-size:13px; line-height:1.7;">
                            สั่งจ่ายในนาม <strong>${esc(compName)} (${esc(compBranch)})</strong><br>
                            เข้าบัญชี ${esc(primary.account_name)} เลขที่บัญชี <strong>${esc(primary.account_number || '232-264456-6')}</strong>
                        </div>
                    </div>
                    <div></div>
                </div>
            </section>
        `;
    }

    function renderEnvelopePage() {
        const { doc, company } = state;
        const compName = company?.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด';
        const compAddr = company?.address || '46/14 ถนนริมคลองบางค้อ แขวงบางค้อ เขตจอมทอง กรุงเทพมหานคร 10150';
        return `
            <section class="fa-a4-page fa-envelope-page" style="justify-content:space-between; min-height:150mm;">
                <div style="font-size:13px; line-height:1.6;">
                    <div style="font-weight:700; color:#2C97CE; margin-bottom:4px;">ผู้ส่ง (From)</div>
                    <strong>${esc(compName)}</strong><br>${esc(compAddr)}<br>โทร. ${esc(company?.phone || '0959393979')}
                </div>
                <div style="margin:28mm auto 10mm; width:75%; font-size:16px; line-height:1.75; border:1px dashed #cbd5e1; padding:18px 22px; border-radius:8px;">
                    <div style="font-weight:700; color:#2C97CE; font-size:13px; margin-bottom:6px;">กรุณานำส่ง (To)</div>
                    ${doc.customer_contact ? `<div>เรียน ${esc(doc.customer_contact)}</div>` : ''}
                    <div style="font-weight:700; font-size:18px;">${esc(doc.customer_name || '-')}</div>
                    <div>${esc(doc.customer_address || '')}</div>
                    ${doc.customer_phone ? `<div>โทร. ${esc(doc.customer_phone)}</div>` : ''}
                </div>
            </section>
        `;
    }

    function updateAutoPaginationClasses() {
        const area = document.getElementById('faPrintCanvasArea');
        if (!area) return;
        // Measure 264mm in real CSS pixels (safe 1-page A4 height with browser margins)
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;left:-9999px;top:0;height:264mm;width:1px;pointer-events:none;';
        document.body.appendChild(probe);
        const maxSinglePagePx = probe.getBoundingClientRect().height || 998;
        probe.remove();

        area.querySelectorAll('.fa-a4-page:not(.fa-envelope-page)').forEach(page => {
            const prevMinH = page.style.minHeight;
            const prevDisplay = page.style.display;
            page.classList.remove('is-multipage', 'is-single-page');
            page.style.display = 'block';
            page.style.minHeight = '0px';
            const naturalHeight = page.scrollHeight;
            page.style.minHeight = prevMinH;
            page.style.display = prevDisplay;

            if (naturalHeight > maxSinglePagePx) {
                page.classList.add('is-multipage');
            } else {
                page.classList.add('is-single-page');
            }
        });
    }

    function renderAllPages() {
        const area = document.getElementById('faPrintCanvasArea');
        if (!area || !state.doc) return;
        if (state.isEnvelope) {
            area.innerHTML = renderEnvelopePage();
            return;
        }
        const cfg = DOC_CONFIG[state.typeKey] || DOC_CONFIG.QUOTATION;
        const pages = [];
        if (state.showOriginal) {
            // Quotation on FlowAccount prints clean title without 'ต้นฉบับ' subtitle unless copy is enabled
            const origLabel = state.typeKey === 'QUOTATION' && !state.showCopy ? '' : 'ต้นฉบับ';
            pages.push(renderSingleA4Page(origLabel));
        }
        if (state.showCopy) {
            const n = Math.max(1, Math.min(5, Number(state.copyCount) || 1));
            for (let i = 0; i < n; i++) pages.push(renderSingleA4Page('สำเนา'));
        }
        if (state.showPaymentSheet) {
            pages.push(renderPaymentInfoPage());
        }
        if (pages.length === 0) pages.push(renderSingleA4Page('ต้นฉบับ'));
        area.innerHTML = pages.join('');
        updateAutoPaginationClasses();
        area.querySelectorAll('img').forEach(img => {
            if (!img.complete) img.addEventListener('load', updateAutoPaginationClasses, { once: true });
        });
    }

    function readLocalBranding() {
        try {
            return JSON.parse(
                localStorage.getItem('mam_doc_branding') ||
                localStorage.getItem('mam_document_branding') ||
                localStorage.getItem('mam_doc_branding_v2') ||
                '{}'
            ) || {};
        } catch (_) {
            return {};
        }
    }

    async function init() {
        const params = new URLSearchParams(window.location.search);
        const docId = params.get('id') || params.get('doc') || params.get('num') || '';
        const typeParam = (params.get('type') || '').toLowerCase();
        state.isEnvelope = params.get('envelope') === 'true';

        state.branding = readLocalBranding();

        const [compRes, bankRes] = await Promise.all([
            fetch('/api/company').catch(() => null),
            fetch('/api/banking/accounts').catch(() => null)
        ]);
        if (compRes?.ok) {
            state.company = await compRes.json();
            if (state.company?.branding_json) {
                try {
                    const srv = JSON.parse(state.company.branding_json);
                    state.branding = Object.assign({}, state.branding, srv);
                } catch (_) {}
            }
        }
        if (bankRes?.ok) {
            const bData = await bankRes.json();
            state.bankAccounts = Array.isArray(bData) ? bData : (bData.accounts || []);
        }

        if (typeParam === 'payment_voucher_batch' && docId) {
            const r = await fetch(`/api/payment-vouchers/${encodeURIComponent(docId)}`);
            if (r.ok) {
                const pv = await r.json();
                state.typeKey = 'PAYMENT_VOUCHER';
                state.doc = {
                    doc_number: pv.doc_number, issue_date: pv.issue_date, due_date: pv.pay_before_date,
                    customer_name: pv.vendor_name, customer_tax_id: pv.vendor_tax_id, customer_branch: pv.vendor_branch, customer_address: pv.vendor_address,
                    subtotal: pv.total_amount, vat_type: 'none', vat_amount: 0, wht_amount: pv.wht_amount, grand_total: pv.net_pay_amount,
                    remarks: pv.remarks,
                    items: (pv.items || []).map(it => ({
                        item_name: `ค่าใช้จ่ายเลขที่ ${it.expense_doc_number || ('#' + it.expense_id)}`,
                        description: it.category || '', quantity: 1, unit: 'ฉบับ', unit_price: it.pay_amount, total_amount: it.pay_amount
                    }))
                };
            }
        } else if ((typeParam === 'expense' || typeParam === 'payment_voucher') && docId) {
            const r = await fetch(`/api/expenses/${encodeURIComponent(docId)}`);
            if (r.ok) {
                const exp = await r.json();
                state.typeKey = 'EXPENSE';
                // Note: expenses.net_total already has wht_amount deducted; pass gross total before WHT so grandTotal - whtAmt === exp.net_total
                const expSub = Number(exp.subtotal) || 0;
                const expDisc = Number(exp.discount_amount) || 0;
                const expAfterDisc = Math.max(0, expSub - expDisc);
                const expVat = Number(exp.vat_amount) || 0;
                const expGross = exp.vat_type === 'exclude' ? Math.round((expAfterDisc + expVat) * 100) / 100 : expAfterDisc;
                state.doc = {
                    doc_number: exp.doc_number, issue_date: exp.transaction_date, due_date: exp.due_date, credit_days: exp.credit_days,
                    ref_doc_number: exp.ref_doc_number, project_name: exp.project_name,
                    customer_name: exp.vendor_name, customer_tax_id: exp.vendor_tax_id, customer_branch: exp.vendor_branch, customer_address: exp.vendor_address,
                    subtotal: expSub, discount_amount: expDisc, vat_type: exp.vat_type, vat_amount: expVat, wht_rate: exp.wht_rate, wht_amount: exp.wht_amount,
                    grand_total: expGross || Number(exp.net_total || 0), remarks: exp.remarks,
                    items: (exp.items || []).map(it => ({
                        item_name: it.description || it.category || 'ค่าใช้จ่าย', description: it.category || '',
                        quantity: it.quantity || 1, unit: it.unit || 'รายการ', unit_price: it.unit_price || it.amount, total_amount: it.total_amount || it.amount
                    }))
                };
            }
        } else if (docId) {
            const r = await fetch(`/api/documents/${encodeURIComponent(docId)}`);
            if (r.ok) {
                state.doc = await r.json();
                state.typeKey = typeParam === 'goods_receipt' ? 'GOODS_RECEIPT' : (state.doc.doc_type || 'QUOTATION');
            }
        }

        if (!state.doc) {
            document.getElementById('faPrintCanvasArea').innerHTML = '<div style="padding:48px; color:#dc2626; font-weight:600;">ไม่พบข้อมูลเอกสารที่ต้องการพิมพ์</div>';
            return;
        }

        const cfg = DOC_CONFIG[state.typeKey] || DOC_CONFIG.QUOTATION;
        state.showCopy = Boolean(cfg.defaultCopy);
        state.showStampSign = state.doc.show_signature !== 0;

        document.title = `${state.doc.doc_number || cfg.th} — ${cfg.th}`;
        document.getElementById('faPrintTopDocNum').textContent = state.doc.doc_number || cfg.th;
        document.getElementById('faSideDocTitle').textContent = cfg.th;
        document.getElementById('chkOrig').checked = state.showOriginal;
        document.getElementById('chkCopy').checked = state.showCopy;
        document.getElementById('inpCopyCount').value = String(state.copyCount);
        document.getElementById('chkPaySheet').checked = state.showPaymentSheet;
        document.getElementById('chkStampSign').checked = state.showStampSign;

        document.getElementById('chkOrig').addEventListener('change', (e) => { state.showOriginal = e.target.checked; renderAllPages(); });
        document.getElementById('chkCopy').addEventListener('change', (e) => { state.showCopy = e.target.checked; renderAllPages(); });
        document.getElementById('inpCopyCount').addEventListener('change', (e) => { state.copyCount = parseInt(e.target.value, 10) || 1; renderAllPages(); });
        document.getElementById('chkPaySheet').addEventListener('change', (e) => { state.showPaymentSheet = e.target.checked; renderAllPages(); });
        document.getElementById('chkStampSign').addEventListener('change', (e) => { state.showStampSign = e.target.checked; renderAllPages(); });
        document.getElementById('selDocLang').addEventListener('change', (e) => { state.lang = e.target.value; renderAllPages(); });

        document.getElementById('btnPrintNow').addEventListener('click', () => {
            updateAutoPaginationClasses();
            window.print();
        });
        document.getElementById('btnDownloadPdf').addEventListener('click', () => {
            updateAutoPaginationClasses();
            window.print();
        });
        window.addEventListener('beforeprint', updateAutoPaginationClasses);
        document.getElementById('btnClosePreview').addEventListener('click', () => {
            if (window.opener) window.close();
            else window.history.back();
        });

        document.getElementById('btnOpenBrandingFromPrint')?.addEventListener('click', () => {
            if (typeof window.openDocBrandingModal === 'function') {
                window.openDocBrandingModal();
            }
        });

        window.addEventListener('mam:branding-updated', (e) => {
            if (e.detail && e.detail.branding) {
                state.branding = Object.assign({}, state.branding, e.detail.branding);
            } else {
                state.branding = readLocalBranding();
            }
            if (e.detail && e.detail.company) {
                state.company = Object.assign({}, state.company || {}, e.detail.company);
            }
            renderAllPages();
        });

        renderAllPages();
        if (params.get('download') === 'true') {
            setTimeout(() => window.print(), 450);
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
