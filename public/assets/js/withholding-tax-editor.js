/**
 * FlowAccount Advance — Withholding Tax (50 ทวิ) Editor & Official Revenue Dept A4 PDF Engine
 * Pixel-accurate parity with advance.flowaccount.com/business/withholding-tax
 */

const whtState = {
    mode: 'new',            // 'new' | 'view' | 'edit'
    cert: null,
    vendors: [],
    formTypeTouched: false,
    items: [],
    attachments: [],
    nextItemId: 1
};

const INCOME_OPTIONS = [
    { code: '1',    rowCode: '1',    rate: 0,  label: '1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)' },
    { code: '2',    rowCode: '2',    rate: 3,  label: '2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)' },
    { code: '3',    rowCode: '3',    rate: 3,  label: '3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)' },
    { code: '4a',   rowCode: '4a',   rate: 1,  label: '4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4)(ก)' },
    { code: '4b11', rowCode: '4b11', rate: 10, label: '4. (ข)(1.1) เงินปันผล เครดิตภาษี 30%' },
    { code: '4b12', rowCode: '4b12', rate: 10, label: '4. (ข)(1.2) เงินปันผล เครดิตภาษี 25%' },
    { code: '4b13', rowCode: '4b13', rate: 10, label: '4. (ข)(1.3) เงินปันผล เครดิตภาษี 20%' },
    { code: '4b14', rowCode: '4b14', rate: 10, label: '4. (ข)(1.4) เงินปันผล อัตราอื่นๆ (ระบุ)' },
    { code: '4b21', rowCode: '4b21', rate: 10, label: '4. (ข)(2.1) เงินปันผล ยกเว้นภาษีเงินได้นิติบุคคล' },
    { code: '4b22', rowCode: '4b22', rate: 10, label: '4. (ข)(2.2) เงินปันผล ไม่ต้องนำมารวมคำนวณรายได้' },
    { code: '4b23', rowCode: '4b23', rate: 10, label: '4. (ข)(2.3) เงินปันผล หักผลขาดทุนสุทธิยกมาไม่เกิน 5 ปี' },
    { code: '4b24', rowCode: '4b24', rate: 10, label: '4. (ข)(2.4) เงินปันผล วิธีส่วนได้เสีย (equity method)' },
    { code: '4b25', rowCode: '4b25', rate: 10, label: '4. (ข)(2.5) เงินปันผล อื่นๆ (ระบุ)' },
    { code: '5',    rowCode: '5',    rate: 3,  label: '5. ค่าบริการ / จ้างทำของ / ค่าเช่า / ค่าโฆษณา / ค่าขนส่ง (คำสั่งกรมสรรพากร)' },
    { code: '6',    rowCode: '6',    rate: 3,  label: '6. อื่นๆ (กรุณาระบุ)' }
];

const TAX_RATE_OPTIONS = [0, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 15];

document.addEventListener('DOMContentLoaded', () => {
    initWhtEditor();
    setupEventListeners();
    setupQuickVendorModal();
    loadInitialData();
    loadVendors();
});

function initWhtEditor() {
    const today = toLocalIsoDate(new Date());
    const docDate = document.getElementById('docDate');
    if (docDate && !docDate.value) docDate.value = today;

    if (whtState.items.length === 0) {
        addIncomeItem({
            row_code: '5',
            income_type: getIncomeOption('5').label,
            custom_detail: '',
            payment_date: today,
            vat_mode: 'exclude',
            raw_amount: '',
            rate_mode: 'percent',
            tax_rate: 3
        });
    }
}

function getIncomeOption(code) {
    return INCOME_OPTIONS.find(o => o.code === String(code)) || INCOME_OPTIONS.find(o => o.code === '5');
}

function inferRowCodeFromLegacy(incomeType, explicitCode) {
    if (explicitCode && INCOME_OPTIONS.some(o => o.code === String(explicitCode))) {
        return String(explicitCode);
    }
    const text = String(incomeType || '').trim();
    const byLabel = INCOME_OPTIONS.find(o => o.label === text);
    if (byLabel) return byLabel.code;
    if (/^1\.|เงินเดือน|มาตรา\s*40\s*\(1\)/.test(text)) return '1';
    if (/^2\.|ค่าธรรมเนียม|ค่านายหน้า|มาตรา\s*40\s*\(2\)/.test(text)) return '2';
    if (/^3\.|ลิขสิทธิ์|มาตรา\s*40\s*\(3\)/.test(text)) return '3';
    if (/ดอกเบี้ย|40\s*\(4\)\(ก\)/.test(text)) return '4a';
    if (/เงินปันผล|ส่วนแบ่งกำไร/.test(text)) return '4b13';
    if (/^6\.|อื่นๆ/.test(text)) return '6';
    return '5';
}

function setupEventListeners() {
    const payeeTaxInput = document.getElementById('payeeTaxId');
    if (payeeTaxInput) {
        payeeTaxInput.addEventListener('input', () => {
            const digits = payeeTaxInput.value.replace(/[^0-9]/g, '').slice(0, 13);
            if (payeeTaxInput.value !== digits) payeeTaxInput.value = digits;
            updateTaxIdHint(digits);
            if (digits.length === 13) {
                suggestFormType(digits.charAt(0) === '0' ? 'JURISTIC' : 'INDIVIDUAL');
            }
        });
    }

    setupPayeeDropdown();

    // Form Type dropdown (FlowAccount style)
    document.getElementById('formTypeSelect')?.addEventListener('change', () => {
        whtState.formTypeTouched = true;
    });

    // Sync docDate -> payment_date for new docs + preview docNumber
    document.getElementById('docDate')?.addEventListener('change', () => {
        const val = document.getElementById('docDate').value;
        if (whtState.mode === 'new') {
            previewDocNumber();
            whtState.items.forEach(it => { it.payment_date = val; });
        }
    });

    // Add row button
    document.getElementById('btnAddIncomeRow')?.addEventListener('click', () => {
        const docDate = document.getElementById('docDate')?.value || toLocalIsoDate(new Date());
        addIncomeItem({
            row_code: '5',
            income_type: getIncomeOption('5').label,
            custom_detail: '',
            payment_date: docDate,
            vat_mode: 'exclude',
            raw_amount: '',
            rate_mode: 'percent',
            tax_rate: 3
        });
    });

    // Sync electronic signature + stamp checkbox with hidden toggleCompanyStamp & previewToggleStamp
    const sigChk = document.getElementById('toggleSignature');
    const stampChk = document.getElementById('toggleCompanyStamp');
    const previewStampChk = document.getElementById('previewToggleStamp');
    sigChk?.addEventListener('change', () => {
        if (stampChk) stampChk.checked = sigChk.checked;
        if (previewStampChk) previewStampChk.checked = sigChk.checked;
    });

    // Tax condition "other" auto-select radio when typing
    document.getElementById('taxConditionOtherText')?.addEventListener('input', (e) => {
        if (e.target.value.trim()) {
            const otherRadio = document.querySelector('input[name="tax_condition"][value="other"]');
            if (otherRadio) otherRadio.checked = true;
        }
    });

    // Attachment upload
    document.getElementById('whtAttFileInput')?.addEventListener('change', handleAttachmentUpload);

    // Save buttons
    document.getElementById('btnSaveDraft')?.addEventListener('click', () => handleWhtSubmit('DRAFT'));
    document.getElementById('btnSaveWht')?.addEventListener('click', () => handleWhtSubmit('COMPLETED'));
    document.getElementById('whtForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        handleWhtSubmit('COMPLETED');
    });

    // Share / Print / Preview buttons
    document.getElementById('btnShareWht')?.addEventListener('click', handleShareLink);
    document.getElementById('btnPreviewWht')?.addEventListener('click', openPreviewModal);
    document.getElementById('btnPrintWht')?.addEventListener('click', handlePrint);
    document.getElementById('btnPrintFromPreview')?.addEventListener('click', () => {
        handlePrint();
    });
    document.getElementById('btnClosePreviewModal')?.addEventListener('click', closePreviewModal);

    // Live Preview Sidebar Controls
    document.getElementById('whtPreviewLang')?.addEventListener('change', refreshPreviewBody);
    document.getElementById('printCopySelect')?.addEventListener('change', refreshPreviewBody);
    previewStampChk?.addEventListener('change', () => {
        if (sigChk) sigChk.checked = previewStampChk.checked;
        if (stampChk) stampChk.checked = previewStampChk.checked;
        refreshPreviewBody();
    });

    // Edit button
    document.getElementById('btnEditWht')?.addEventListener('click', () => {
        if (!whtState.cert || whtState.cert.status === 'CANCELLED') return;
        whtState.mode = 'edit';
        history.replaceState(null, '', `?id=${whtState.cert.id}&edit=1`);
        applyMode();
    });

    // Branding settings modal triggers (topbar & 50 Tawi preview sidebar)
    const openBranding = () => {
        if (typeof window.openDocBrandingModal === 'function') window.openDocBrandingModal();
    };
    document.getElementById('btnWhtBrandingSettings')?.addEventListener('click', openBranding);
    document.getElementById('btnWhtPreviewBranding')?.addEventListener('click', openBranding);

    window.addEventListener('mam:branding-updated', (e) => {
        if (e.detail && e.detail.company && e.detail.company.name) {
            const c = e.detail.company;
            const fullName = c.branch && !String(c.name).includes(c.branch) ? `${c.name} (${c.branch})` : c.name;
            setPayer(fullName, c.address || document.getElementById('payerAddress')?.value, c.tax_id || document.getElementById('payerTaxId')?.value);
        }
        refreshPreviewBody();
    });

    // Close preview on Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modal = document.getElementById('whtPreviewModal');
            if (modal && modal.classList.contains('open')) closePreviewModal();
        }
    });
}

// ------------------------------------------------------------------
// Multi-row Income Items Manager (Exact FlowAccount 6-Column Table)
// ------------------------------------------------------------------

function addIncomeItem(data = {}) {
    const rowCode = inferRowCodeFromLegacy(data.income_type, data.row_code);
    const opt = getIncomeOption(rowCode);
    const rateMode = data.rate_mode === 'custom' ? 'custom' : 'percent';
    const rawAmt = data.raw_amount !== undefined ? data.raw_amount : (data.income_amount !== undefined ? data.income_amount : '');

    // Preserve legacy descriptive text if it differs from the statutory label
    let customDetail = data.custom_detail || '';
    if (!customDetail && data.income_type && !INCOME_OPTIONS.some(o => o.label === data.income_type)) {
        customDetail = String(data.income_type);
    }

    const item = {
        id: whtState.nextItemId++,
        row_code: rowCode,
        income_type: opt.label,
        custom_detail: customDetail,
        payment_date: data.payment_date || document.getElementById('docDate')?.value || toLocalIsoDate(new Date()),
        vat_mode: ['exclude', 'include', 'none'].includes(data.vat_mode) ? data.vat_mode : 'exclude',
        raw_amount: rawAmt,
        tax_base: 0,
        vat_amount: 0,
        rate_mode: rateMode,
        tax_rate: data.tax_rate !== undefined ? Number(data.tax_rate) : opt.rate,
        custom_tax_amount: data.rate_mode === 'custom' ? (data.tax_amount ?? '') : '',
        tax_amount: Number(data.tax_amount) || 0
    };
    whtState.items.push(item);
    renderIncomeItems();
    calculateWht();
}

function removeIncomeItem(id) {
    if (whtState.items.length <= 1) {
        whtState.items[0].raw_amount = '';
        whtState.items[0].custom_detail = '';
        whtState.items[0].custom_tax_amount = '';
        renderIncomeItems();
        calculateWht();
        return;
    }
    whtState.items = whtState.items.filter(it => it.id !== id);
    renderIncomeItems();
    calculateWht();
}

function renderIncomeItems() {
    const tbody = document.getElementById('whtTableBody');
    if (!tbody) return;

    tbody.innerHTML = '';

    const isViewMode = whtState.mode === 'view';
    const isCompletedEdit = whtState.mode === 'edit' && whtState.cert && whtState.cert.status === 'COMPLETED';
    const lockRowFields = isViewMode || isCompletedEdit;

    whtState.items.forEach((item, index) => {
        const tr = document.createElement('tr');

        const incomeOptionsHtml = INCOME_OPTIONS.map(opt => {
            const sel = opt.code === item.row_code ? 'selected' : '';
            return `<option value="${escapeHtml(opt.code)}" data-rate="${opt.rate}" ${sel}>${escapeHtml(opt.label)}</option>`;
        }).join('');

        const rateOptionsHtml = TAX_RATE_OPTIONS.map(r => {
            const sel = item.rate_mode !== 'custom' && Number(item.tax_rate) === r ? 'selected' : '';
            return `<option value="${r}" ${sel}>${r}%</option>`;
        }).join('') + `<option value="custom" ${item.rate_mode === 'custom' ? 'selected' : ''}>ระบุจำนวนเงิน</option>`;

        const needDetailHint = item.row_code === '6' || item.row_code === '4b14' || item.row_code === '4b25' || item.row_code === '5' || !!item.custom_detail;
        const detailPlaceholder = item.row_code === '6'
            ? 'กรุณาระบุรายละเอียดเงินได้ (เช่น ค่าผลิตริบบิ้น, ค่าจ้างทำของ)...'
            : 'รายละเอียดเพิ่มเติม (ถ้ามี)...';

        const deleteBtnHtml = !lockRowFields ? `
            <button type="button" class="btn-del-row no-print" onclick="removeIncomeItem(${item.id})" title="ลบรายการ" style="background:none;border:none;color:#94a3b8;font-size:20px;cursor:pointer;line-height:1;padding:2px 4px;">&times;</button>
        ` : '';

        tr.innerHTML = `
            <td style="text-align:center; font-weight:600; color:#64748b; padding-top:16px;">${index + 1}</td>
            <td>
                <select class="item-type-select" data-id="${item.id}" data-native-select="1">
                    ${incomeOptionsHtml}
                </select>
                ${needDetailHint ? `
                    <input type="text" class="item-detail-input" data-id="${item.id}" value="${escapeHtml(item.custom_detail || '')}" placeholder="${escapeHtml(detailPlaceholder)}" style="margin-top:6px; height:32px; font-size:12.5px; background:#f8fafc;">
                ` : ''}
            </td>
            <td>
                <select class="item-rate-select" data-id="${item.id}" data-native-select="1" style="text-align:center;">
                    ${rateOptionsHtml}
                </select>
                ${item.rate_mode === 'custom' ? `
                    <input type="number" step="0.01" min="0" class="item-custom-tax-input" data-id="${item.id}" value="${item.custom_tax_amount !== '' ? item.custom_tax_amount : ''}" placeholder="ระบุภาษี (บาท)" style="margin-top:6px; height:32px; text-align:right; font-weight:600; color:var(--primary-color, #7D0A0A);">
                ` : `
                    <div style="margin-top:4px; text-align:right; font-size:11.5px; color:var(--primary-color, #7D0A0A); font-weight:600;">
                        หัก: <span class="item-tax-display" data-id="${item.id}">${formatNumber(item.tax_amount || 0)}</span>
                    </div>
                `}
            </td>
            <td>
                <input type="number" step="0.01" min="0" class="item-amount-input" data-id="${item.id}" value="${item.raw_amount !== '' ? item.raw_amount : ''}" placeholder="0.00" style="text-align:right; font-weight:600;">
            </td>
            <td>
                <select class="item-vat-select" data-id="${item.id}" data-native-select="1">
                    <option value="exclude" ${item.vat_mode === 'exclude' ? 'selected' : ''}>ไม่รวมภาษีมูลค่าเพิ่ม</option>
                    <option value="include" ${item.vat_mode === 'include' ? 'selected' : ''}>รวมภาษีมูลค่าเพิ่ม</option>
                    <option value="none" ${item.vat_mode === 'none' ? 'selected' : ''}>ไม่มี/ยกเว้นภาษีมูลค่าเพิ่ม</option>
                </select>
            </td>
            <td style="text-align:center; padding-top:12px;">
                ${deleteBtnHtml}
            </td>
        `;

        tbody.appendChild(tr);
        if (lockRowFields) {
            tr.querySelectorAll('input, select').forEach(el => { el.disabled = true; });
        }
    });

    bindItemRowEvents(tbody);
}

function bindItemRowEvents(tbody) {
    tbody.querySelectorAll('.item-type-select').forEach(sel => {
        sel.addEventListener('change', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (!item) return;
            const opt = getIncomeOption(e.target.value);
            item.row_code = opt.code;
            item.income_type = opt.label;
            if (item.rate_mode !== 'custom' && opt.rate !== undefined) {
                item.tax_rate = opt.rate;
            }
            renderIncomeItems();
            calculateWht();
        });
    });

    tbody.querySelectorAll('.item-detail-input').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (item) item.custom_detail = e.target.value;
        });
    });

    tbody.querySelectorAll('.item-rate-select').forEach(sel => {
        sel.addEventListener('change', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (!item) return;
            if (e.target.value === 'custom') {
                item.rate_mode = 'custom';
                item.tax_rate = 0;
                item.custom_tax_amount = item.tax_amount || '';
            } else {
                item.rate_mode = 'percent';
                item.tax_rate = Number(e.target.value) || 0;
            }
            renderIncomeItems();
            calculateWht();
        });
    });

    tbody.querySelectorAll('.item-custom-tax-input').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (item) {
                item.custom_tax_amount = e.target.value;
                calculateWht();
            }
        });
    });

    tbody.querySelectorAll('.item-amount-input').forEach(inp => {
        inp.addEventListener('input', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (item) {
                item.raw_amount = e.target.value;
                calculateWht();
            }
        });
    });

    tbody.querySelectorAll('.item-vat-select').forEach(sel => {
        sel.addEventListener('change', (e) => {
            const id = parseInt(e.target.dataset.id, 10);
            const item = whtState.items.find(it => it.id === id);
            if (item) {
                item.vat_mode = e.target.value;
                calculateWht();
            }
        });
    });
}

function calculateWht() {
    let totalExempt = 0;
    let totalTaxable = 0;
    let totalVat = 0;
    let totalTax = 0;

    whtState.items.forEach(item => {
        const rawAmt = parseFloat(item.raw_amount) || 0;
        let taxBase = rawAmt;
        let vatAmt = 0;

        if (item.vat_mode === 'include') {
            taxBase = Math.round((rawAmt / 1.07) * 100) / 100;
            vatAmt = Math.round((rawAmt - taxBase) * 100) / 100;
            totalTaxable += taxBase;
        } else if (item.vat_mode === 'exclude') {
            taxBase = rawAmt;
            vatAmt = Math.round((rawAmt * 0.07) * 100) / 100;
            totalTaxable += taxBase;
        } else {
            taxBase = rawAmt;
            vatAmt = 0;
            totalExempt += taxBase;
        }

        let taxAmt = 0;
        if (item.rate_mode === 'custom') {
            taxAmt = Math.max(0, Math.round((parseFloat(item.custom_tax_amount) || 0) * 100) / 100);
        } else {
            const rate = parseFloat(item.tax_rate) || 0;
            taxAmt = Math.round(taxBase * rate) / 100;
        }

        item.tax_base = taxBase;
        item.vat_amount = vatAmt;
        item.tax_amount = taxAmt;

        totalVat += vatAmt;
        totalTax += taxAmt;

        const disp = document.querySelector(`.item-tax-display[data-id="${item.id}"]`);
        if (disp) disp.textContent = formatNumber(taxAmt);
    });

    totalExempt = Math.round(totalExempt * 100) / 100;
    totalTaxable = Math.round(totalTaxable * 100) / 100;
    const totalIncome = Math.round((totalExempt + totalTaxable) * 100) / 100;
    totalVat = Math.round(totalVat * 100) / 100;
    totalTax = Math.round(totalTax * 100) / 100;
    const totalWithVat = Math.round((totalIncome + totalVat) * 100) / 100;
    const netPayable = Math.round((totalWithVat - totalTax) * 100) / 100;

    setText('totalExemptDisplay', formatNumber(totalExempt));
    setText('totalIncomeDisplay', formatNumber(totalTaxable));
    setText('totalVatDisplay', formatNumber(totalVat));
    setText('totalWithVatDisplay', formatNumber(totalWithVat));
    setText('totalTaxDisplay', formatNumber(totalTax));
    setText('netPayableDisplay', formatNumber(netPayable));
    setText('headerIncomeDisplay', formatNumber(totalIncome));
    setText('headerTaxDisplay', formatNumber(totalTax));
    setText('thaiBahtTextDisplay', thaiBahtText(totalTax));

    return { totalExempt, totalTaxable, totalIncome, totalVat, totalWithVat, totalTax, netPayable };
}

window.removeIncomeItem = removeIncomeItem;

// ------------------------------------------------------------------
// Attachments
// ------------------------------------------------------------------

async function handleAttachmentUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (whtState.attachments.length >= 10) {
        notify('warning', 'แนบไฟล์ครบจำนวนแล้ว', 'สามารถแนบไฟล์ได้สูงสุด 10 ไฟล์');
        return;
    }

    const fd = new FormData();
    fd.append('file', file);
    fd.append('prefix', 'wht');
    try {
        const res = await fetch('/api/upload', { method: 'POST', body: fd });
        if (!res.ok) throw new Error('อัปโหลดไฟล์ไม่สำเร็จ');
        const data = await res.json();
        whtState.attachments.push({
            name: file.name,
            url: data.publicUrl || data.url || data.fileUrl || data.path || ''
        });
        renderAttachments();
    } catch (err) {
        notify('error', 'อัปโหลดไม่สำเร็จ', err.message);
    }
}

function renderAttachments() {
    const countEl = document.getElementById('whtAttCount');
    const listEl = document.getElementById('whtAttList');
    if (countEl) countEl.textContent = String(whtState.attachments.length);
    if (!listEl) return;

    const isView = whtState.mode === 'view';
    listEl.innerHTML = whtState.attachments.map((att, idx) => `
        <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid #cbd5e1;border-radius:999px;background:#f8fafc;font-size:12px;">
            <a href="${escapeHtml(att.url)}" target="_blank" rel="noopener" style="color:var(--primary-color, #7D0A0A);text-decoration:none;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(att.name)}</a>
            ${!isView ? `<button type="button" onclick="removeWhtAttachment(${idx})" style="border:none;background:none;color:#94a3b8;cursor:pointer;font-size:14px;line-height:1;">&times;</button>` : ''}
        </span>
    `).join('');
}

window.removeWhtAttachment = function(idx) {
    whtState.attachments.splice(idx, 1);
    renderAttachments();
};

// ------------------------------------------------------------------
// Data loading & initialization
// ------------------------------------------------------------------

async function loadInitialData() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    const copyId = params.get('copy');
    const wantEdit = params.get('edit') === '1';
    const autoPrint = params.get('autoPrint') === 'true';
    const openPreview = params.get('preview') === 'true' || params.get('print') === 'true';

    if (!id && copyId) {
        try {
            const res = await fetch(`/api/withholding-taxes/${encodeURIComponent(copyId)}`);
            if (res.ok) {
                const src = await res.json();
                fillFormFromData(src);
                const docNoInput = document.getElementById('docNumber');
                if (docNoInput) docNoInput.value = '';
                const today = toLocalIsoDate(new Date());
                const docDateInput = document.getElementById('docDate');
                if (docDateInput) docDateInput.value = today;
                whtState.items.forEach(it => { it.payment_date = today; });
                renderIncomeItems();
                calculateWht();
            }
        } catch (e) {}
        whtState.mode = 'new';
        applyMode();
        await Promise.all([loadPayerFromCompany(), previewDocNumber()]);
        return;
    }

    if (!id) {
        whtState.mode = 'new';
        applyMode();
        await Promise.all([loadPayerFromCompany(), previewDocNumber()]);
        return;
    }

    try {
        const res = await fetch(`/api/withholding-taxes/${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error((await safeJson(res)).error || 'ไม่พบหนังสือรับรองนี้');
        const cert = await res.json();
        whtState.cert = cert;
        whtState.formTypeTouched = true;
        fillFormFromData(cert);

        if (cert.status === 'CANCELLED') {
            whtState.mode = 'view';
        } else if (cert.status === 'DRAFT') {
            whtState.mode = 'edit';
        } else {
            whtState.mode = wantEdit ? 'edit' : 'view';
        }
        applyMode();

        if (openPreview) {
            setTimeout(openPreviewModal, 250);
        } else if (autoPrint) {
            setTimeout(handlePrint, 450);
        }
    } catch (err) {
        notify('error', 'โหลดข้อมูลไม่สำเร็จ', err.message);
        setTimeout(() => { window.location.href = 'withholding-tax.html'; }, 2000);
    }
}

async function loadPayerFromCompany() {
    try {
        const res = await fetch('/api/company');
        if (!res.ok) throw new Error('โหลดข้อมูลบริษัทไม่สำเร็จ');
        const c = await res.json();
        const fullName = c.branch && !String(c.name || '').includes(c.branch)
            ? `${c.name} (${c.branch})`
            : (c.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด (สำนักงานใหญ่)');
        setPayer(fullName, c.address, c.tax_id);
    } catch (err) {
        notify('error', 'โหลดข้อมูลบริษัทไม่สำเร็จ', err.message);
    }
}

async function previewDocNumber() {
    const docNoInput = document.getElementById('docNumber');
    if (!docNoInput) return;
    try {
        const date = document.getElementById('docDate')?.value || '';
        const res = await fetch(`/api/withholding-taxes/next-number?date=${encodeURIComponent(date)}`);
        if (!res.ok) return;
        const { doc_number } = await res.json();
        docNoInput.placeholder = doc_number;
    } catch (e) {}
}

async function loadVendors() {
    try {
        const res = await fetch('/api/vendors');
        if (!res.ok) return;
        whtState.vendors = await res.json();
    } catch (e) {
        console.warn('Unable to load vendors:', e);
    }
}

// ------------------------------------------------------------------
// Searchable Payee / Vendor Dropdown
// ------------------------------------------------------------------

function setupPayeeDropdown() {
    const searchInput = document.getElementById('payeeName');
    const btnDropdown = document.getElementById('btnPayeeDropdown');
    const menu = document.getElementById('payeeDropdownMenu');
    if (!searchInput || !btnDropdown || !menu) return;

    function renderVendorList(query = '') {
        const q = String(query || '').trim().toLowerCase();
        let filtered = whtState.vendors || [];

        if (q) {
            filtered = filtered.filter(v => {
                if (!v) return false;
                return (v.name && v.name.toLowerCase().includes(q)) ||
                       (v.tax_id && String(v.tax_id).includes(q)) ||
                       (v.branch && v.branch.toLowerCase().includes(q)) ||
                       (v.phone && v.phone.includes(q)) ||
                       (v.contact_person && v.contact_person.toLowerCase().includes(q));
            });
        }

        const footerHtml = `
            <div class="customer-dropdown-footer">
                <button type="button" class="btn-customer-dropdown-action" id="btnDropdownAddVendor">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <line x1="12" y1="5" x2="12" y2="19"></line>
                        <line x1="5" y1="12" x2="19" y2="12"></line>
                    </svg>
                    <span>+ เพิ่มรายชื่อผู้จำหน่ายใหม่</span>
                </button>
            </div>
        `;

        if (filtered.length === 0) {
            menu.innerHTML = `
                <div class="customer-dropdown-empty">
                    <div>ไม่พบรายชื่อผู้จำหน่ายที่ตรงกับ ${query ? `"${escapeHtml(query)}"` : 'คำค้นหา'}</div>
                    <div style="font-size: 11px; color: #64748b; margin-top: 4px;">(สามารถพิมพ์ชื่อใหม่เพื่อออกเอกสารได้ทันที)</div>
                </div>
                ${footerHtml}
            `;
        } else {
            const itemsHtml = filtered.map(v => {
                const isSelected = searchInput.value.trim().toLowerCase() === String(v.name || '').toLowerCase();
                const isJuristic = String(v.entity_type || 'JURISTIC').toUpperCase() === 'JURISTIC';
                return `
                    <div class="customer-dropdown-item ${isSelected ? 'active' : ''}" data-id="${v.id}">
                        <div class="customer-item-main">
                            <div class="customer-item-title">${escapeHtml(v.name)}</div>
                            <div class="customer-item-meta">
                                ${v.tax_id ? `<span class="customer-item-taxid">[${escapeHtml(v.tax_id)}]</span>` : ''}
                                ${v.branch ? `<span class="customer-item-branch">• ${escapeHtml(v.branch)}</span>` : ''}
                                ${v.phone ? `<span class="customer-item-contact">• ${escapeHtml(v.phone)}</span>` : ''}
                            </div>
                        </div>
                        <div class="customer-item-side">
                            <span class="customer-item-terms" style="background:${isJuristic ? '#e0f2fe' : '#fce7f3'};color:${isJuristic ? '#0369a1' : '#be185d'};border-color:${isJuristic ? '#bae6fd' : '#fbcfe8'};">
                                ${isJuristic ? 'นิติบุคคล' : 'บุคคลธรรมดา'}
                            </span>
                        </div>
                    </div>
                `;
            }).join('');
            menu.innerHTML = itemsHtml + footerHtml;
        }

        menu.querySelectorAll('.customer-dropdown-item').forEach(itemEl => {
            const id = parseInt(itemEl.getAttribute('data-id'), 10);
            itemEl.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const vendor = whtState.vendors.find(v => v.id === id);
                if (vendor) selectVendor(vendor);
            });
        });

        menu.querySelector('#btnDropdownAddVendor')?.addEventListener('mousedown', (e) => {
            e.preventDefault();
            closeMenu();
            openQuickVendorModal(searchInput.value.trim());
        });
    }

    function openMenu(query = '') {
        if (whtState.mode === 'view') return;
        renderVendorList(query);
        menu.style.display = 'flex';
        btnDropdown.classList.add('active');
    }

    function closeMenu() {
        menu.style.display = 'none';
        btnDropdown.classList.remove('active');
    }

    btnDropdown.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.style.display === 'flex') closeMenu();
        else openMenu(searchInput.value);
    });
    searchInput.addEventListener('focus', () => openMenu(searchInput.value));
    searchInput.addEventListener('input', () => {
        openMenu(searchInput.value);
        applyVendorByName(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.customer-dropdown-wrap')) closeMenu();
    });
}

function selectVendor(vendor) {
    if (!vendor) return;
    setVal('payeeName', vendor.name || '');
    if (vendor.tax_id) {
        const digits = String(vendor.tax_id).replace(/[^0-9]/g, '').slice(0, 13);
        setVal('payeeTaxId', digits);
        updateTaxIdHint(digits);
    }
    if (vendor.address) setVal('payeeAddress', vendor.address);
    if (vendor.postal_code) setVal('payeePostalCode', vendor.postal_code);
    if (vendor.branch) setVal('payeeBranch', vendor.branch);
    suggestFormType(vendor.entity_type);

    const menu = document.getElementById('payeeDropdownMenu');
    const btnDropdown = document.getElementById('btnPayeeDropdown');
    if (menu) menu.style.display = 'none';
    if (btnDropdown) btnDropdown.classList.remove('active');
}

function applyVendorByName(name) {
    if (whtState.mode === 'view') return;
    const target = String(name || '').trim().toLowerCase();
    if (!target) return;
    const vendor = (whtState.vendors || []).find(v => String(v.name || '').trim().toLowerCase() === target);
    if (vendor) selectVendor(vendor);
}

// ------------------------------------------------------------------
// Quick Add Vendor Modal
// ------------------------------------------------------------------

function openQuickVendorModal(prefillName = '') {
    const modal = document.getElementById('quickVendorModal');
    if (!modal) return;
    setVal('quickVendorName', prefillName || document.getElementById('payeeName')?.value || '');
    setVal('quickVendorTaxId', document.getElementById('payeeTaxId')?.value || '');
    setVal('quickVendorAddress', document.getElementById('payeeAddress')?.value || '');
    modal.style.display = 'flex';
    document.getElementById('quickVendorName')?.focus();
}

function setupQuickVendorModal() {
    const modal = document.getElementById('quickVendorModal');
    if (!modal) return;
    const closeModal = () => { modal.style.display = 'none'; };

    document.getElementById('btnCloseQuickVendor')?.addEventListener('click', closeModal);
    document.getElementById('btnCancelQuickVendor')?.addEventListener('click', closeModal);

    const btnSave = document.getElementById('btnSaveQuickVendor');
    btnSave?.addEventListener('click', async () => {
        const name = document.getElementById('quickVendorName')?.value.trim();
        const taxId = (document.getElementById('quickVendorTaxId')?.value || '').replace(/[^0-9]/g, '');
        const address = document.getElementById('quickVendorAddress')?.value.trim();
        const entity = document.querySelector('input[name="quickVendorEntity"]:checked')?.value || 'JURISTIC';

        if (!name) {
            notify('warning', 'ข้อมูลไม่ครบ', 'กรุณากรอกชื่อผู้จำหน่าย');
            return;
        }
        if (taxId.length !== 13) {
            notify('warning', 'เลขประจำตัวไม่ครบ', 'กรุณากรอกเลขประจำตัวผู้เสียภาษีให้ครบ 13 หลัก');
            return;
        }

        btnSave.disabled = true;
        btnSave.textContent = 'กำลังบันทึก...';
        try {
            const res = await fetch('/api/vendors', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, tax_id: taxId, entity_type: entity, address })
            });
            if (!res.ok) {
                const err = await safeJson(res);
                throw new Error(err.error || 'บันทึกผู้จำหน่ายไม่สำเร็จ');
            }
            const newVendor = await res.json();
            await loadVendors();
            selectVendor(newVendor);
            closeModal();
            notify('success', 'บันทึกสำเร็จ', `เพิ่มผู้จำหน่าย "${newVendor.name}" เรียบร้อยแล้ว`);
        } catch (err) {
            notify('error', 'เกิดข้อผิดพลาด', err.message);
        } finally {
            btnSave.disabled = false;
            btnSave.textContent = 'บันทึกและเลือกใช้งาน';
        }
    });
}

// ------------------------------------------------------------------
// Mode & UI helpers
// ------------------------------------------------------------------

function applyMode() {
    const { mode, cert } = whtState;
    const isCancelled = cert && cert.status === 'CANCELLED';
    const isDraft = cert && cert.status === 'DRAFT';
    const isViewOnly = mode === 'view';
    const isCompletedEdit = mode === 'edit' && cert && cert.status === 'COMPLETED';

    const fieldset = document.getElementById('whtFieldset');
    const btnSaveDraft = document.getElementById('btnSaveDraft');
    const btnSave = document.getElementById('btnSaveWht');
    const btnEdit = document.getElementById('btnEditWht');
    const btnAddRow = document.getElementById('btnAddIncomeRow');
    const btnPayeeDropdown = document.getElementById('btnPayeeDropdown');
    const badge = document.getElementById('editorModeBadge');
    const titleEl = document.getElementById('editorTitle');
    const docNoInput = document.getElementById('docNumber');
    const banner = document.getElementById('whtCancelBanner');
    const formTypeSelect = document.getElementById('formTypeSelect');

    if (fieldset) fieldset.disabled = isViewOnly;
    if (btnAddRow) btnAddRow.style.display = (isViewOnly || isCompletedEdit) ? 'none' : 'inline-flex';
    if (btnPayeeDropdown) btnPayeeDropdown.style.pointerEvents = (isViewOnly || isCompletedEdit) ? 'none' : 'auto';

    ['payeeName', 'payeeTaxId', 'docDate'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.readOnly = isCompletedEdit;
    });
    if (formTypeSelect) formTypeSelect.disabled = isViewOnly || isCompletedEdit;
    document.querySelectorAll('input[name="tax_condition"]').forEach(r => {
        r.disabled = isViewOnly || isCompletedEdit;
    });

    if (btnSaveDraft) btnSaveDraft.style.display = isViewOnly ? 'none' : 'inline-flex';
    if (btnSave) {
        btnSave.style.display = isViewOnly ? 'none' : 'inline-flex';
        btnSave.textContent = (mode === 'edit' && !isDraft) ? 'บันทึกการแก้ไข' : 'บันทึกเอกสาร';
    }
    if (btnEdit) {
        btnEdit.style.display = (isViewOnly && cert && !isCancelled) ? 'inline-flex' : 'none';
    }
    if (docNoInput) docNoInput.readOnly = (mode !== 'new' && !isDraft);

    if (titleEl) {
        titleEl.textContent = mode === 'new' ? 'สร้างหัก ณ ที่จ่าย' : (mode === 'edit' ? 'แก้ไขหัก ณ ที่จ่าย' : 'หัก ณ ที่จ่าย (50 ทวิ)');
    }

    if (badge) {
        badge.className = 'wht-fa-status-pill';
        if (isCancelled) {
            badge.textContent = 'ยกเลิกแล้ว';
            badge.classList.add('cancelled');
        } else if (isDraft) {
            badge.textContent = 'แบบร่าง';
        } else if (mode === 'edit') {
            badge.textContent = 'กำลังแก้ไข';
        } else if (mode === 'view') {
            badge.textContent = 'สมบูรณ์';
            badge.classList.add('completed');
        } else {
            badge.textContent = 'สร้างใหม่';
        }
    }

    if (banner) {
        banner.style.display = isCancelled ? '' : 'none';
        const reasonEl = document.getElementById('whtCancelReason');
        if (reasonEl && isCancelled) reasonEl.textContent = cert.cancel_reason ? `เหตุผล: ${cert.cancel_reason}` : '';
    }

    const pageTitles = {
        new: 'สร้างหัก ณ ที่จ่าย (50 ทวิ)',
        edit: `แก้ไข ${cert ? cert.doc_number : ''}`,
        view: `${cert ? cert.doc_number : ''} - หัก ณ ที่จ่าย (50 ทวิ)`
    };
    document.title = `${pageTitles[mode] || pageTitles.new} | MAM DESIGN AND SERVICE`;

    renderIncomeItems();
    renderAttachments();
}

function setPayer(name, address, taxId) {
    setVal('payerName', name || '');
    setVal('payerAddress', address || '');
    setVal('payerTaxId', taxId || '');
    const detailsDisp = document.getElementById('payerDetailsDisplay');
    if (detailsDisp) {
        detailsDisp.textContent = `ผู้มีหน้าที่หักภาษี: ${name || '-'} (เลขผู้เสียภาษี ${taxId || '-'})`;
    }
}

function suggestFormType(entityType) {
    const isJuristic = String(entityType || '').toUpperCase() === 'JURISTIC';
    const badge = document.getElementById('payeeEntityBadge');
    if (badge) {
        badge.style.display = 'inline-block';
        badge.textContent = isJuristic ? 'นิติบุคคล' : 'บุคคลธรรมดา';
        badge.style.backgroundColor = isJuristic ? '#e0f2fe' : '#fce7f3';
        badge.style.color = isJuristic ? '#0369a1' : '#be185d';
    }

    if (whtState.formTypeTouched || whtState.mode !== 'new') return;
    const sel = document.getElementById('formTypeSelect');
    if (sel) sel.value = isJuristic ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3';
}

function updateTaxIdHint(digits) {
    const hint = document.getElementById('payeeTaxIdHint');
    if (!hint) return;
    hint.style.color = '#64748b';
    if (!digits) {
        hint.textContent = 'กรอกตัวเลข 13 หลัก';
    } else if (digits.length < 13) {
        hint.textContent = `กรอกแล้ว ${digits.length}/13 หลัก`;
    } else if (isValidThaiTaxId(digits)) {
        hint.textContent = '✓ เลขประจำตัวถูกต้อง';
        hint.style.color = '#15803d';
    } else {
        hint.textContent = '! ตรวจสอบเลขหลักสุดท้าย';
        hint.style.color = '#b91c1c';
    }
}

function isValidThaiTaxId(id) {
    if (!/^\d{13}$/.test(id)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += parseInt(id.charAt(i), 10) * (13 - i);
    return (11 - (sum % 11)) % 10 === parseInt(id.charAt(12), 10);
}

// ------------------------------------------------------------------
// Save Submission (Draft / Complete)
// ------------------------------------------------------------------

async function handleWhtSubmit(targetStatus = 'COMPLETED') {
    if (whtState.mode === 'view') return;

    const isDraft = targetStatus === 'DRAFT';
    const { totalIncome, totalTax } = calculateWht();
    const payeeName = document.getElementById('payeeName')?.value.trim();
    const payeeTaxId = (document.getElementById('payeeTaxId')?.value || '').replace(/[^0-9]/g, '');

    if (isDraft) {
        if (!payeeName && !payeeTaxId) {
            notify('warning', 'กรุณาระบุข้อมูลเบื้องต้น', 'กรุณาระบุชื่อผู้จำหน่าย หรือเลขประจำตัวผู้เสียภาษีเพื่อบันทึกแบบร่าง');
            document.getElementById('payeeName')?.focus();
            return;
        }
    } else {
        if (!payeeName) {
            notify('warning', 'กรุณาระบุชื่อผู้จำหน่าย', 'กรุณาระบุชื่อผู้ถูกหักภาษี ณ ที่จ่าย');
            document.getElementById('payeeName')?.focus();
            return;
        }
        if (payeeTaxId.length !== 13) {
            notify('warning', 'เลขประจำตัวผู้เสียภาษีไม่ครบ', 'กรุณากรอกเลขประจำตัวผู้เสียภาษีของผู้ถูกหักให้ครบ 13 หลัก');
            document.getElementById('payeeTaxId')?.focus();
            return;
        }
        if (!isValidThaiTaxId(payeeTaxId) &&
            !confirm(`เลขประจำตัวผู้เสียภาษี ${payeeTaxId} ไม่ผ่านการตรวจสอบเลขหลักสุดท้าย\nต้องการบันทึกต่อหรือไม่?`)) {
            document.getElementById('payeeTaxId')?.focus();
            return;
        }
        if (!(totalIncome > 0)) {
            notify('warning', 'กรุณาระบุจำนวนเงิน', 'กรุณาระบุจำนวนเงินที่จ่ายอย่างน้อย 1 รายการ');
            return;
        }
    }

    const formType = document.getElementById('formTypeSelect')?.value || 'ภ.ง.ด.53';
    const taxCondition = document.querySelector('input[name="tax_condition"]:checked')?.value || 'withheld';
    const docDateVal = document.getElementById('docDate')?.value || toLocalIsoDate(new Date());

    const payload = {
        doc_number: (whtState.mode === 'new' || (whtState.cert && whtState.cert.status === 'DRAFT'))
            ? (document.getElementById('docNumber')?.value.trim() || 'AUTO')
            : undefined,
        book_number: document.getElementById('bookNumber')?.value.trim() || '01',
        doc_date: docDateVal,
        form_type: formType,
        sequence_no: document.getElementById('sequenceNo')?.value.trim() || '1',
        payee_tax_id: payeeTaxId,
        payee_name: payeeName,
        payee_address: document.getElementById('payeeAddress')?.value.trim() || '',
        payee_postal_code: document.getElementById('payeePostalCode')?.value.trim() || '',
        payee_branch: document.getElementById('payeeBranch')?.value.trim() || '',
        income_type: whtState.items.map(it => it.custom_detail ? `${it.income_type} (${it.custom_detail})` : it.income_type).join(', '),
        payment_date: whtState.items[0]?.payment_date || docDateVal,
        income_amount: totalIncome,
        tax_rate: whtState.items[0]?.tax_rate ?? 3,
        tax_amount: totalTax,
        tax_condition: taxCondition,
        tax_condition_other: document.getElementById('taxConditionOtherText')?.value.trim() || '',
        ref_expense_number: document.getElementById('refExpenseNumber')?.value.trim() || '',
        remarks: document.getElementById('whtRemarks')?.value.trim() || '',
        internal_notes: document.getElementById('whtInternalNotes')?.value.trim() || '',
        attachments: whtState.attachments,
        status: targetStatus,
        items: whtState.items.map(it => ({
            row_no: parseInt(it.row_code, 10) || 5,
            row_code: it.row_code || '5',
            income_type: it.income_type,
            custom_detail: it.custom_detail || '',
            payment_date: it.payment_date || docDateVal,
            vat_mode: it.vat_mode || 'exclude',
            raw_amount: parseFloat(it.raw_amount) || 0,
            income_amount: Number(it.tax_base) || 0,
            rate_mode: it.rate_mode || 'percent',
            tax_rate: it.rate_mode === 'custom' ? 0 : (parseFloat(it.tax_rate) || 0),
            tax_amount: Number(it.tax_amount) || 0
        }))
    };

    const isEdit = whtState.mode === 'edit' && whtState.cert;
    const url = isEdit ? `/api/withholding-taxes/${whtState.cert.id}` : '/api/withholding-taxes';

    const activeBtn = isDraft ? document.getElementById('btnSaveDraft') : document.getElementById('btnSaveWht');
    const originalText = activeBtn ? activeBtn.textContent : '';
    if (activeBtn) {
        activeBtn.disabled = true;
        activeBtn.textContent = isDraft ? 'กำลังบันทึกแบบร่าง...' : 'กำลังบันทึกเอกสาร...';
    }

    try {
        const res = await fetch(url, {
            method: isEdit ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error((await safeJson(res)).error || 'บันทึกข้อมูลไม่สำเร็จ');

        const saved = await res.json();
        const successTitle = isDraft ? 'บันทึกแบบร่างสำเร็จ!' : (isEdit ? 'บันทึกการแก้ไขสำเร็จ!' : 'บันทึกหนังสือรับรองสำเร็จ!');
        const successMsg = isDraft
            ? `บันทึกแบบร่าง ${saved.doc_number} เรียบร้อยแล้ว`
            : `หนังสือรับรองหัก ณ ที่จ่าย 50 ทวิ เลขที่ ${saved.doc_number} เรียบร้อยแล้ว`;

        notify('success', successTitle, successMsg, {
            docNumber: saved.doc_number,
            grandTotal: Number(saved.tax_amount || 0),
            statusText: isDraft ? 'แบบร่าง' : 'สมบูรณ์',
            redirectUrl: `withholding-tax-new.html?id=${saved.id}`,
            duration: 2200
        });

        if (typeof window.showDocToast !== 'function') {
            setTimeout(() => { window.location.href = `withholding-tax-new.html?id=${saved.id}`; }, 900);
        }
    } catch (err) {
        notify('error', 'บันทึกไม่สำเร็จ', err.message, { duration: 4500 });
        if (activeBtn) {
            activeBtn.disabled = false;
            activeBtn.textContent = originalText;
        }
    }
}

function fillFormFromData(cert) {
    setVal('docNumber', cert.doc_number);
    setVal('bookNumber', cert.book_number || '01');
    setVal('docDate', cert.doc_date);
    setVal('sequenceNo', cert.sequence_no || '1');
    setVal('payeeTaxId', cert.payee_tax_id);
    updateTaxIdHint(String(cert.payee_tax_id || '').replace(/[^0-9]/g, ''));
    setVal('payeeName', cert.payee_name);
    setVal('payeeAddress', cert.payee_address);
    setVal('refExpenseNumber', cert.ref_expense_number);

    let meta = {};
    if (cert.meta_json) {
        try { meta = JSON.parse(cert.meta_json) || {}; } catch (_) { meta = {}; }
    }
    setVal('payeePostalCode', meta.payee_postal_code || '');
    setVal('payeeBranch', meta.payee_branch || 'สำนักงานใหญ่');
    setVal('taxConditionOtherText', meta.tax_condition_other || '');
    setVal('whtRemarks', meta.remarks || '');
    setVal('whtInternalNotes', meta.internal_notes || '');
    whtState.attachments = Array.isArray(meta.attachments) ? meta.attachments : [];

    setPayer(cert.payer_name, cert.payer_address, cert.payer_tax_id);

    const formSel = document.getElementById('formTypeSelect');
    if (formSel && cert.form_type) formSel.value = cert.form_type;

    const radioCond = document.querySelector(`input[name="tax_condition"][value="${cert.tax_condition || 'withheld'}"]`);
    if (radioCond) radioCond.checked = true;

    whtState.items = [];
    if (cert.items_json) {
        try {
            const parsed = JSON.parse(cert.items_json);
            if (Array.isArray(parsed) && parsed.length > 0) {
                parsed.forEach(it => {
                    addIncomeItem({
                        row_code: it.row_code,
                        income_type: it.income_type,
                        custom_detail: it.custom_detail || '',
                        payment_date: it.payment_date || cert.doc_date,
                        vat_mode: it.vat_mode || 'exclude',
                        raw_amount: it.raw_amount !== undefined ? it.raw_amount : it.income_amount,
                        income_amount: it.income_amount,
                        rate_mode: it.rate_mode || 'percent',
                        tax_rate: it.tax_rate,
                        tax_amount: it.tax_amount
                    });
                });
            }
        } catch (e) {
            console.warn('Failed to parse items_json, fallback to single row:', e);
        }
    }

    if (whtState.items.length === 0) {
        addIncomeItem({
            row_code: inferRowCodeFromLegacy(cert.income_type),
            income_type: cert.income_type || getIncomeOption('5').label,
            payment_date: cert.payment_date || cert.doc_date,
            vat_mode: 'exclude',
            raw_amount: cert.income_amount,
            tax_rate: cert.tax_rate,
            tax_amount: cert.tax_amount
        });
    }

    suggestFormType(cert.payee_type === 'juristic' || cert.form_type === 'ภ.ง.ด.53' ? 'JURISTIC' : 'INDIVIDUAL');
    calculateWht();
    renderAttachments();
}

// ------------------------------------------------------------------
// Official Thai Revenue Dept 50 ทวิ Renderer (Exact FlowAccount A4 PDF)
// ------------------------------------------------------------------

function renderRdTax13Boxes(val) {
    const d = String(val || '').replace(/[^0-9]/g, '').padEnd(13, ' ');
    const box = (ch) => `<span class="rd50-digit">${ch === ' ' ? '&nbsp;' : escapeHtml(ch)}</span>`;
    return `
        <span class="rd50-tax13">
            ${box(d[0])}<span class="rd50-dash">-</span>${box(d[1])}${box(d[2])}${box(d[3])}${box(d[4])}<span class="rd50-dash">-</span>${box(d[5])}${box(d[6])}${box(d[7])}${box(d[8])}${box(d[9])}<span class="rd50-dash">-</span>${box(d[10])}${box(d[11])}<span class="rd50-dash">-</span>${box(d[12])}
        </span>
    `;
}

function renderRdLegacyTax10Boxes() {
    const empty = '<span class="rd50-digit">&nbsp;</span>';
    return `
        <span class="rd50-tax13">
            ${empty}<span class="rd50-dash">-</span>${empty}${empty}${empty}${empty}<span class="rd50-dash">-</span>${empty}${empty}${empty}${empty}<span class="rd50-dash">-</span>${empty}
        </span>
    `;
}

function splitBahtSatang(amount) {
    const n = Number(amount) || 0;
    if (n === 0) return { baht: '', satang: '' };
    const [intPart, decPart] = n.toFixed(2).split('.');
    return {
        baht: Number(intPart).toLocaleString('en-US'),
        satang: decPart
    };
}

function formatFlowAccountDateSlash(isoStr) {
    if (!isoStr) return '';
    const parts = String(isoStr).slice(0, 10).split('-');
    if (parts.length !== 3) return isoStr;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatFlowAccountDateSpaced(isoStr) {
    if (!isoStr) return '...... / ...... / ..........';
    const parts = String(isoStr).slice(0, 10).split('-');
    if (parts.length !== 3) return isoStr;
    return `${parts[2]} &nbsp;&nbsp;/&nbsp;&nbsp; ${parts[1]} &nbsp;&nbsp;/&nbsp;&nbsp; ${parts[0]}`;
}

function buildOfficial50TawiSheetHtml(copyMode = 'standard', lang = 'th') {
    const { totalIncome, totalTax } = calculateWht();
    const isEn = lang === 'en';

    const payerName = document.getElementById('payerName')?.value || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด (สำนักงานใหญ่)';
    const payerAddr = document.getElementById('payerAddress')?.value || '';
    const payerTax = document.getElementById('payerTaxId')?.value || '0105565160161';

    const payeeRawName = document.getElementById('payeeName')?.value || '';
    const payeeBranch = document.getElementById('payeeBranch')?.value.trim() || '';
    const payeeName = payeeBranch && payeeRawName && !payeeRawName.includes(payeeBranch)
        ? `${payeeRawName} (${payeeBranch})`
        : (payeeRawName || '-');
    const payeeBaseAddr = document.getElementById('payeeAddress')?.value.trim() || '';
    const payeePostal = document.getElementById('payeePostalCode')?.value.trim() || '';
    const payeeAddr = payeePostal && !payeeBaseAddr.includes(payeePostal)
        ? `${payeeBaseAddr} ${payeePostal}`.trim()
        : (payeeBaseAddr || '-');
    const payeeTax = document.getElementById('payeeTaxId')?.value || '';

    const bookNo = document.getElementById('bookNumber')?.value.trim() || '';
    const docNo = document.getElementById('docNumber')?.value.trim() || document.getElementById('docNumber')?.placeholder || '';
    const seqNo = document.getElementById('sequenceNo')?.value.trim() || '';
    const docDate = document.getElementById('docDate')?.value || '';
    const formType = document.getElementById('formTypeSelect')?.value || 'ภ.ง.ด.53';
    const taxCond = document.querySelector('input[name="tax_condition"]:checked')?.value || 'withheld';
    const taxCondOther = document.getElementById('taxConditionOtherText')?.value.trim() || '';
    const showSigAndStamp = document.getElementById('previewToggleStamp')?.checked ?? (document.getElementById('toggleSignature')?.checked !== false);

    // Aggregate items by statutory rowCode
    const byRow = {};
    whtState.items.forEach(it => {
        const key = it.row_code || '5';
        if (!byRow[key]) {
            byRow[key] = { date: it.payment_date || docDate, income: 0, tax: 0, details: [] };
        }
        byRow[key].income = Math.round((byRow[key].income + (Number(it.tax_base) || 0)) * 100) / 100;
        byRow[key].tax = Math.round((byRow[key].tax + (Number(it.tax_amount) || 0)) * 100) / 100;
        if (it.custom_detail) byRow[key].details.push(it.custom_detail);
    });

    const chk = (cond) => `<span class="rd50-chk">${cond ? '✓' : '&nbsp;'}</span>`;

    const rowDataCells = (code) => {
        const r = byRow[code];
        if (!r || (r.income === 0 && r.tax === 0)) {
            return `
                <td class="date-cell">&nbsp;</td>
                <td class="dot-cell">&nbsp;</td>
                <td class="dot-cell satang">&nbsp;</td>
                <td class="dot-cell">&nbsp;</td>
                <td class="dot-cell satang">&nbsp;</td>
            `;
        }
        const inc = splitBahtSatang(r.income);
        const tx = splitBahtSatang(r.tax);
        return `
            <td class="date-cell">${escapeHtml(formatFlowAccountDateSlash(r.date || docDate))}</td>
            <td class="dot-cell">${escapeHtml(inc.baht)}</td>
            <td class="dot-cell satang">${escapeHtml(inc.satang)}</td>
            <td class="dot-cell">${escapeHtml(tx.baht)}</td>
            <td class="dot-cell satang">${escapeHtml(tx.satang)}</td>
        `;
    };

    const emptyCells = `<td></td><td></td><td class="satang"></td><td></td><td class="satang"></td>`;

    const sumInc = splitBahtSatang(totalIncome);
    const sumTax = splitBahtSatang(totalTax);

    // Copy legend at top-left (Exact FlowAccount layout)
    let legendHtml = '';
    if (copyMode === 'copy1') {
        legendHtml = isEn
            ? `<div><strong>Copy 1</strong> &nbsp;&nbsp;(For the payee to attach to the tax return)</div>`
            : `<div><strong>ฉบับที่ 1</strong> &nbsp;&nbsp;(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี)</div>`;
    } else if (copyMode === 'copy2') {
        legendHtml = isEn
            ? `<div><strong>Copy 2</strong> &nbsp;&nbsp;(For the payee to keep as evidence)</div>`
            : `<div><strong>ฉบับที่ 2</strong> &nbsp;&nbsp;(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย เก็บไว้เป็นหลักฐาน)</div>`;
    } else {
        legendHtml = isEn
            ? `<div><strong>Copy 1</strong> &nbsp;&nbsp;(For the payee to attach to the tax return)</div><div><strong>Copy 2</strong> &nbsp;&nbsp;(For the payee to keep as evidence)</div>`
            : `<div><strong>ฉบับที่ 1</strong> &nbsp;&nbsp;(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี)</div><div><strong>ฉบับที่ 2</strong> &nbsp;&nbsp;(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย เก็บไว้เป็นหลักฐาน)</div>`;
    }

    const row6Detail = byRow['6']?.details?.join(', ') || '';
    const row4b14Detail = byRow['4b14']?.details?.join(', ') || '';
    const row4b25Detail = byRow['4b25']?.details?.join(', ') || '';

    const pnd1k = formType === 'ภ.ง.ด.1' || formType === 'ภ.ง.ด.1ก';
    const pnd1ks = formType === 'ภ.ง.ด.1ก (พิเศษ)';
    const pnd2 = formType === 'ภ.ง.ด.2';
    const pnd3 = formType === 'ภ.ง.ด.3';
    const pnd2k = formType === 'ภ.ง.ด.2ก';
    const pnd3k = formType === 'ภ.ง.ด.3ก';
    const pnd53 = formType === 'ภ.ง.ด.53';

    const branding = getWhtBranding();
    const allowStamp = showSigAndStamp && branding.showCompanyStamp !== false;
    const allowSign = showSigAndStamp && branding.showSellerSign !== false;
    const rawStamp = branding.stampSrc || '';
    const stampSrc = (rawStamp && !rawStamp.includes('/uploads/custom-')) ? rawStamp : '../assets/images/mam-stamp.svg';
    const rawSig = branding.signatureSrc || '';
    const sigSrc = (rawSig && !rawSig.includes('/uploads/custom-')) ? rawSig : '';
    const signerName = (branding.signerName || '').trim();

    const stampInsideCircleHtml = allowStamp
        ? `<img src="${escapeHtml(stampSrc)}" alt="Company Seal" style="position:absolute;width:92px;height:66px;object-fit:contain;opacity:0.88;pointer-events:none;" onerror="this.src='../assets/images/mam-stamp.svg';this.onerror=null;">`
        : '';
    const signatureTextHtml = (allowSign && sigSrc)
        ? `<img src="${escapeHtml(sigSrc)}" alt="Signature" style="position:absolute;bottom:2px;left:50%;transform:translateX(-50%);max-height:30px;max-width:170px;object-fit:contain;pointer-events:none;" onerror="this.style.display='none'">`
        : '';
    const signerPrintedLineHtml = signerName
        ? `<div style="font-size:9.2px;color:#111;margin-top:2px;">(${escapeHtml(signerName)})</div>`
        : '';

    const totalTextStr = isEn ? `${formatNumber(totalTax)} Baht` : `(${thaiBahtText(totalTax)})`;

    return `
        <div class="rd50-page">
            <div class="rd50-copy-legend">${legendHtml}</div>

            <div class="rd50-frame">
                <!-- Header -->
                <div class="rd50-header">
                    <div class="rd50-title-center">
                        <div class="rd50-title-main">${isEn ? 'Withholding Tax Certificate' : 'หนังสือรับรองการหักภาษี ณ ที่จ่าย'}</div>
                        <div class="rd50-title-sub">${isEn ? 'Under Section 50 Bis of the Revenue Code' : 'ตามมาตรา 50 ทวิแห่งประมวลรัษฎากร'}</div>
                    </div>
                    <div class="rd50-meta-right">
                        <div>${isEn ? 'Book No.' : 'เล่มที่'} <span class="rd50-meta-line">${escapeHtml(bookNo)}</span></div>
                        <div>${isEn ? 'No.' : 'เลขที่'} <span class="rd50-meta-line">${escapeHtml(docNo)}</span></div>
                    </div>
                </div>

                <!-- Box 1: Payer -->
                <div class="rd50-box">
                    <div class="rd50-box-top">
                        <strong>${isEn ? 'Person with duty to withhold tax : -' : 'ผู้มีหน้าที่หักภาษี ณ ที่จ่าย : -'}</strong>
                        <div>
                            <strong style="font-size:9.5px;margin-right:4px;">${isEn ? 'Tax ID No. (13 digits)*' : 'เลขประจำตัวผู้เสียภาษีอากร (13หลัก)*'}</strong>
                            ${renderRdTax13Boxes(payerTax)}
                        </div>
                    </div>
                    <div class="rd50-box-top" style="margin-top:2px;">
                        <div style="flex:1;">
                            <strong>${isEn ? 'Name' : 'ชื่อ'}</strong>
                            <span class="rd50-dotted-fill" style="min-width:295px;">${escapeHtml(payerName)}</span>
                            <span class="rd50-hint">${isEn ? '(Specify individual, juristic person, company, association, or body of persons)' : '(ให้ระบุว่าเป็น บุคคล นิติบุคคล บริษัท สมาคม หรือคณะบุคคล)'}</span>
                        </div>
                        <div style="margin-left:8px;">
                            <strong style="font-size:9px;margin-right:3px;">${isEn ? 'Tax ID' : 'เลขประจำตัวผู้เสียภาษีอากร'}</strong>
                            ${renderRdLegacyTax10Boxes()}
                        </div>
                    </div>
                    <div style="margin-top:2px;">
                        <strong>${isEn ? 'Address' : 'ที่อยู่'}</strong>
                        <span class="rd50-dotted-fill" style="min-width:630px;">${escapeHtml(payerAddr)}</span>
                        <span class="rd50-hint">${isEn ? '(Specify building/village, room, floor, no., alley, road, sub-district, district, province)' : '(ให้ระบุ ชื่ออาคาร/หมู่บ้าน ห้องเลขที่ ชั้นที่ เลขที่ ตรอก/ซอย หมู่ที่ ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด)'}</span>
                    </div>
                </div>

                <!-- Box 2: Payee + Form Checkboxes -->
                <div class="rd50-box">
                    <div class="rd50-box-top">
                        <strong>${isEn ? 'Person whose tax is withheld : -' : 'ผู้ถูกหักภาษี ณ ที่จ่าย : -'}</strong>
                        <div>
                            <strong style="font-size:9.5px;margin-right:4px;">${isEn ? 'Tax ID No. (13 digits)*' : 'เลขประจำตัวผู้เสียภาษีอากร (13หลัก)*'}</strong>
                            ${renderRdTax13Boxes(payeeTax)}
                        </div>
                    </div>
                    <div class="rd50-box-top" style="margin-top:2px;">
                        <div style="flex:1;">
                            <strong>${isEn ? 'Name' : 'ชื่อ'}</strong>
                            <span class="rd50-dotted-fill" style="min-width:295px;">${escapeHtml(payeeName)}</span>
                            <span class="rd50-hint">${isEn ? '(Specify individual, juristic person, company, association, or body of persons)' : '(ให้ระบุว่าเป็น บุคคล นิติบุคคล บริษัท สมาคม หรือคณะบุคคล)'}</span>
                        </div>
                        <div style="margin-left:8px;">
                            <strong style="font-size:9px;margin-right:3px;">${isEn ? 'Tax ID' : 'เลขประจำตัวผู้เสียภาษีอากร'}</strong>
                            ${renderRdLegacyTax10Boxes()}
                        </div>
                    </div>
                    <div style="margin-top:2px;">
                        <strong>${isEn ? 'Address' : 'ที่อยู่'}</strong>
                        <span class="rd50-dotted-fill" style="min-width:630px;">${escapeHtml(payeeAddr)}</span>
                        <span class="rd50-hint">${isEn ? '(Specify building/village, room, floor, no., alley, road, sub-district, district, province)' : '(ให้ระบุ ชื่ออาคาร/หมู่บ้าน ห้องเลขที่ ชั้นที่ เลขที่ ตรอก/ซอย หมู่ที่ ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด)'}</span>
                    </div>

                    <div class="rd50-pnd-grid">
                        <div>
                            <div style="display:flex;align-items:center;gap:5px;">
                                <strong>${isEn ? 'No.' : 'ลำดับที่'}</strong>
                                <span style="display:inline-block;border:0.9px solid #000;min-width:64px;height:15px;text-align:center;line-height:15px;font-weight:700;">${escapeHtml(seqNo)}</span>
                                <span>${isEn ? 'in Form' : 'ในแบบ'}</span>
                            </div>
                            <div style="font-size:7.6px;color:#333;line-height:1.15;margin-top:2px;">
                                ${isEn ? '(For cross-referencing between certificate and tax return)' : '(ให้สามารถอ้างอิงหรือสอบยันกันได้ระหว่างลำดับที่ตามหนังสือรับรองฯ กับแบบยื่นรายการภาษีหักที่จ่าย)'}
                            </div>
                        </div>
                        <div class="rd50-pnd-checks">
                            <div>${chk(pnd1k)} (1) ภ.ง.ด.1ก</div>
                            <div>${chk(pnd1ks)} (2) ภ.ง.ด.1ก พิเศษ</div>
                            <div>${chk(pnd2)} (3) ภ.ง.ด.2</div>
                            <div>${chk(pnd3)} (4) ภ.ง.ด.3</div>
                            <div>${chk(pnd2k)} (5) ภ.ง.ด.2ก</div>
                            <div>${chk(pnd3k)} (6) ภ.ง.ด.3ก</div>
                            <div>${chk(pnd53)} (7) ภ.ง.ด.53</div>
                            <div></div>
                        </div>
                    </div>
                </div>

                <!-- Statutory 1-6 Income Table with Baht | Satang columns -->
                <table class="rd50-table">
                    <thead>
                        <tr>
                            <th style="width:53%;">${isEn ? 'Type of Assessable Income Paid' : 'ประเภทเงินได้พึงประเมินจ่าย'}</th>
                            <th style="width:14%;">${isEn ? 'Date of<br>Payment' : 'วัน เดือน<br>หรือปีภาษี ที่จ่าย'}</th>
                            <th colspan="2" style="width:17%;">${isEn ? 'Amount Paid' : 'จำนวนเงินที่จ่าย'}</th>
                            <th colspan="2" style="width:16%;">${isEn ? 'Tax Withheld<br>and Remitted' : 'ภาษีที่หัก<br>และนำส่งไว้'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr><td>1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)</td>${rowDataCells('1')}</tr>
                        <tr><td>2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)</td>${rowDataCells('2')}</tr>
                        <tr><td>3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)</td>${rowDataCells('3')}</tr>
                        <tr><td>4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4)(ก)</td>${rowDataCells('4a')}</tr>
                        <tr><td style="padding-left:16px;">(ข) เงินปันผล เงินส่วนแบ่งกำไร ฯลฯ ตามมาตรา 40 (4)(ข)</td>${emptyCells}</tr>
                        <tr><td style="padding-left:28px;">(1) กรณีผู้ได้รับเงินปันผลได้รับเครดิตภาษี โดยจ่ายจากกำไรสุทธิของ<br><span style="padding-left:16px;">กิจการที่ได้ต้องเสียภาษีเงินได้นิติบุคคลในอัตรา ดังนี้</span></td>${emptyCells}</tr>
                        <tr><td style="padding-left:42px;">(1.1) อัตราร้อยละ 30 ของกำไรสุทธิ</td>${rowDataCells('4b11')}</tr>
                        <tr><td style="padding-left:42px;">(1.2) อัตราร้อยละ 25 ของกำไรสุทธิ</td>${rowDataCells('4b12')}</tr>
                        <tr><td style="padding-left:42px;">(1.3) อัตราร้อยละ 20 ของกำไรสุทธิ</td>${rowDataCells('4b13')}</tr>
                        <tr><td style="padding-left:42px;">(1.4) อัตราอื่นๆ (ระบุ) <span style="display:inline-block;border-bottom:0.8px dotted #000;min-width:65px;padding:0 3px;">${escapeHtml(row4b14Detail)}</span> ของกำไรสุทธิ</td>${rowDataCells('4b14')}</tr>
                        <tr><td style="padding-left:28px;">(2) กรณีผู้ได้รับเงินปันผลไม่ได้รับเครดิตภาษีเนื่องจากจ่ายจาก</td>${emptyCells}</tr>
                        <tr><td style="padding-left:42px;">(2.1) กำไรสุทธิของกิจการที่ได้รับยกเว้นภาษีเงินได้นิติบุคคล</td>${rowDataCells('4b21')}</tr>
                        <tr><td style="padding-left:42px;">(2.2) เงินปันผลหรือส่วนแบ่งของกำไรที่ได้รับยกเว้นไม่ต้องนำมารวม<br><span style="padding-left:22px;">คำนวณเป็นรายได้เพื่อเสียภาษีเงินได้นิติบุคคล</span></td>${rowDataCells('4b22')}</tr>
                        <tr><td style="padding-left:42px;">(2.3) กำไรสุทธิที่ได้หักผลขาดทุนสุทธิยกมาไม่เกิน 5 ปีก่อนรอบระยะ<br><span style="padding-left:22px;">เวลาบัญชีปีปัจจุบัน</span></td>${rowDataCells('4b23')}</tr>
                        <tr><td style="padding-left:42px;">(2.4) กำไรที่รับรู้ทางบัญชีโดยวิธีส่วนได้เสีย (equity method)</td>${rowDataCells('4b24')}</tr>
                        <tr><td style="padding-left:42px;">(2.5) อื่นๆ (ระบุ) <span style="display:inline-block;border-bottom:0.8px dotted #000;min-width:110px;padding:0 3px;">${escapeHtml(row4b25Detail)}</span></td>${rowDataCells('4b25')}</tr>
                        <tr>
                            <td style="line-height:1.3;">
                                5. การจ่ายเงินได้ที่ต้องหักภาษี ณ ที่จ่ายตามคำสั่งกรมสรรพากรที่ออกตามมาตรา 3 เตรส เช่น รางวัล ส่วนลดหรือประโยชน์ใดๆ เนื่องจากการส่งเสริมการขาย รางวัลในการประกวด การแข่งขัน การชิงโชค ค่าแสดงของนักแสดงสาธารณะ ค่าจ้างทำของ ค่าโฆษณา ค่าเช่า ค่าขนส่ง ค่าบริการ ค่าเบี้ยประกันวินาศภัย ฯลฯ
                                ${byRow['5']?.details?.length ? `<div style="font-size:8.8px;color:#111;margin-top:1px;">(${escapeHtml(byRow['5'].details.join(', '))})</div>` : ''}
                            </td>
                            ${rowDataCells('5')}
                        </tr>
                        <tr>
                            <td style="padding-bottom:4px;">
                                6. อื่นๆ (ระบุ) <span style="display:inline-block;border-bottom:0.8px dotted #000;min-width:225px;padding:0 4px;font-weight:600;">${escapeHtml(row6Detail)}</span>
                            </td>
                            ${rowDataCells('6')}
                        </tr>
                        <tr class="rd50-sum-row">
                            <td colspan="2" style="text-align:right;padding-right:10px;">${isEn ? 'Total Amount Paid and Tax Withheld' : 'รวมเงินที่จ่ายและภาษีที่หักนำส่ง'}</td>
                            <td style="text-align:right;">${escapeHtml(sumInc.baht || '0')}</td>
                            <td class="satang">${escapeHtml(sumInc.satang || '00')}</td>
                            <td style="text-align:right;">${escapeHtml(sumTax.baht || '0')}</td>
                            <td class="satang">${escapeHtml(sumTax.satang || '00')}</td>
                        </tr>
                    </tbody>
                </table>

                <!-- Thai Baht Text Bar -->
                <div class="rd50-baht-bar">
                    <strong>${isEn ? 'Total Tax Withheld (in words)' : 'รวมเงินภาษีที่หักนำส่ง (ตัวอักษร)'}</strong>
                    <span style="margin-left:14px;font-weight:600;">${escapeHtml(totalTextStr)}</span>
                </div>

                <!-- GPF / SSF / PVD Bar -->
                <div class="rd50-funds-bar">
                    <strong>${isEn ? 'Contributions to' : 'เงินที่จ่ายเข้า'}</strong>
                    &nbsp;กบข./กสจ./กองทุนสงเคราะห์ครูโรงเรียนเอกชน..............................บาท
                    &nbsp;&nbsp;กองทุนประกันสังคม..............................บาท
                    &nbsp;&nbsp;กองทุนสำรองเลี้ยงชีพ..............................บาท
                </div>

                <!-- Payer Condition Bar -->
                <div class="rd50-cond-bar">
                    <strong>${isEn ? 'Payer' : 'ผู้จ่ายเงิน'}</strong>
                    <span>${chk(taxCond === 'withheld')} (1) ${isEn ? 'Withholding tax' : 'หัก ณ ที่จ่าย'}</span>
                    <span>${chk(taxCond === 'always')} (2) ${isEn ? 'Paid forever' : 'ออกให้ตลอดไป'}</span>
                    <span>${chk(taxCond === 'once')} (3) ${isEn ? 'Paid once' : 'ออกให้ครั้งเดียว'}</span>
                    <span>${chk(taxCond === 'other')} (4) ${isEn ? 'Other (specify)' : 'อื่นๆ (ระบุ)'} <span style="display:inline-block;border-bottom:0.8px dotted #000;min-width:110px;padding:0 4px;">${escapeHtml(taxCondOther)}</span></span>
                </div>

                <!-- Bottom Warning + Signature + Seal -->
                <div class="rd50-bottom-grid">
                    <div class="rd50-warning">
                        <strong>คำเตือน</strong> &nbsp;ผู้มีหน้าที่ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ฝ่าฝืนไม่ปฏิบัติตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร ต้องรับโทษทางอาญาตามมาตรา 35 แห่งประมวลรัษฎากร
                    </div>
                    <div class="rd50-sign-area">
                        <div>
                            <div style="margin-bottom:14px;">${isEn ? 'I hereby certify that the information given above is true and correct in all respects.' : 'ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ'}</div>
                            <div style="margin-bottom:5px;">
                                ${isEn ? 'Signed' : 'ลงชื่อ'}
                                <span style="display:inline-block;position:relative;border-bottom:0.9px dotted #000;width:210px;height:18px;vertical-align:bottom;">${signatureTextHtml}</span>
                                ${isEn ? 'Payer' : 'ผู้จ่ายเงิน'}
                            </div>
                            ${signerPrintedLineHtml}
                            <div style="font-weight:600;margin-top:2px;">${formatFlowAccountDateSpaced(docDate)}</div>
                            <div style="font-size:8.6px;color:#333;">(${isEn ? 'Date of issue of certificate' : 'วัน เดือน ปี ที่ออกหนังสือรับรองฯ'})</div>
                        </div>
                        <div>
                            <div class="rd50-seal-circle">
                                ${stampInsideCircleHtml}
                                <span>ประทับตรา<br>นิติบุคคล<br>(ถ้ามี)</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Official Footnote -->
            <div class="rd50-footnote">
                <strong>หมายเหตุ</strong> &nbsp;เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)* หมายถึง 1. กรณีบุคคลธรรมดาไทย ให้ใช้เลขประจำตัวประชาชนของกรมการปกครอง<br>
                <span style="padding-left:156px;">2. กรณีนิติบุคคล ให้ใช้เลขทะเบียนนิติบุคคลของกรมพัฒนาธุรกิจการค้า</span><br>
                <span style="padding-left:156px;">3. กรณีอื่นๆ นอกเหนือจาก 1. และ 2. ให้ใช้เลขประจำตัวผู้เสียภาษีอากร (13 หลัก) ของกรมสรรพากร</span>
            </div>
        </div>
    `;
}

function buildPrintSheetsHtml() {
    const mode = document.getElementById('printCopySelect')?.value || 'standard';
    const lang = document.getElementById('whtPreviewLang')?.value || 'th';
    if (mode === 'both') {
        return buildOfficial50TawiSheetHtml('copy1', lang) + buildOfficial50TawiSheetHtml('copy2', lang);
    }
    return buildOfficial50TawiSheetHtml(mode, lang);
}

function refreshPreviewBody() {
    const body = document.getElementById('whtPreviewBody');
    if (body) body.innerHTML = buildPrintSheetsHtml();
    const root = document.getElementById('whtPrintRoot');
    if (root && root.innerHTML) root.innerHTML = buildPrintSheetsHtml();
}

function openPreviewModal() {
    const modal = document.getElementById('whtPreviewModal');
    const titleEl = document.getElementById('previewModalTitle');
    if (!modal) return;
    const docNo = document.getElementById('docNumber')?.value.trim() || document.getElementById('docNumber')?.placeholder || 'WHT';
    if (titleEl) titleEl.textContent = docNo;
    const sigChk = document.getElementById('toggleSignature');
    const previewStampChk = document.getElementById('previewToggleStamp');
    if (sigChk && previewStampChk) previewStampChk.checked = sigChk.checked;
    refreshPreviewBody();
    modal.classList.add('open');
}

function closePreviewModal() {
    const modal = document.getElementById('whtPreviewModal');
    if (modal) modal.classList.remove('open');
}

function handlePrint() {
    const root = document.getElementById('whtPrintRoot');
    if (root) root.innerHTML = buildPrintSheetsHtml();
    window.print();
}

async function handleShareLink() {
    const url = window.location.href;
    try {
        await navigator.clipboard.writeText(url);
        notify('success', 'คัดลอกลิงก์แล้ว', 'คัดลอกลิงก์เอกสาร 50 ทวิ ลงคลิปบอร์ดเรียบร้อย');
    } catch (_) {
        notify('info', 'ลิงก์เอกสาร', url);
    }
}

// ------------------------------------------------------------------
// Utilities
// ------------------------------------------------------------------

function getWhtBranding() {
    if (typeof window.getDocBranding === 'function') {
        return window.getDocBranding() || {};
    }
    try {
        return JSON.parse(localStorage.getItem('mam_doc_branding') || localStorage.getItem('mam_document_branding') || '{}') || {};
    } catch (_) {
        return {};
    }
}

function setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
}

function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val ?? '';
}

function notify(type, title, message, extra = {}) {
    if (typeof window.showToast === 'function') {
        window.showToast({ type, title, message, duration: 3500, ...extra });
    } else {
        alert(`${title}\n${message}`);
    }
}

async function safeJson(res) {
    try { return await res.json(); } catch (e) { return {}; }
}

function toLocalIsoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatNumber(num) {
    return Number(num || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function thaiBahtText(amount) {
    amount = Number(amount);
    if (!isFinite(amount)) return 'ศูนย์บาทถ้วน';
    amount = Math.round(amount * 100) / 100;
    if (amount === 0) return 'ศูนย์บาทถ้วน';

    const numbers = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
    const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

    function convertGroup(valStr, hasHigher = false) {
        const value = parseInt(valStr, 10) || 0;
        let res = '';
        const len = valStr.length;
        for (let i = 0; i < len; i++) {
            const digit = parseInt(valStr.charAt(i), 10);
            const pos = len - i - 1;
            if (digit === 0) continue;
            if (pos === 0 && digit === 1 && (value > 1 || hasHigher)) {
                res += 'เอ็ด';
            } else if (pos === 1 && digit === 2) {
                res += 'ยี่สิบ';
            } else if (pos === 1 && digit === 1) {
                res += 'สิบ';
            } else {
                res += numbers[digit] + units[pos];
            }
        }
        return res;
    }

    function convertInteger(intStr) {
        intStr = intStr.replace(/^0+/, '');
        if (!intStr) return '';
        if (intStr.length <= 6) return convertGroup(intStr);
        const high = intStr.slice(0, -6);
        const low = intStr.slice(-6);
        return convertInteger(high) + 'ล้าน' + convertGroup(low, true);
    }

    const [integerPart, fractionPart] = amount.toFixed(2).split('.');
    const bahtWords = convertInteger(integerPart);
    const bahtText = bahtWords ? `${bahtWords}บาท` : 'ศูนย์บาท';
    const satangText = fractionPart === '00' ? 'ถ้วน' : `${convertGroup(fractionPart)}สตางค์`;
    return bahtText + satangText;
}
