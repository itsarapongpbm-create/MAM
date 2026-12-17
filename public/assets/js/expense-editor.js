/**
 * FlowAccount Advance - Expense Editor & Post-Save Workflow Controller
 * Supports:
 *  - Searchable Vendor Dropdown & Quick Add Vendor Modal
 *  - Credit Days -> Auto Due Date
 *  - Multi-column Line Items (Qty, Unit, Unit Price, Total)
 *  - Post-Save FlowAccount Tabs: Payment Recording & Received Tax Invoice (ภ.พ.30 / ภ.พ.36)
 *  - Auto-issue linked 50 ทวิ (Withholding Tax Certificate)
 */

let editingExpenseId = null;
let currentExpenseData = null;
let isCopyMode = false;
let uploadedSlipBase64 = '';
let uploadedSlipName = '';
let vendorsList = [];

document.addEventListener('DOMContentLoaded', async () => {
    setupDropzone();
    setupVendorDropdown();
    setupQuickVendorModal();
    setupPostSaveModals();
    setupEventListeners();
    await Promise.all([loadVendors(), initExpenseEditor()]);
});

async function syncExpenseCompanyHeader() {
    try {
        const res = await fetch('/api/company');
        if (!res.ok) return;
        const data = await res.json();
        if (!data) return;
        const companyName = data.name || data.name_th || 'บริษัท แมม ดีไซน์ แอนด์ เซอร์วิส จำกัด';
        const companyAddress = data.address || '46/14 ถนนริมคลองบางค้อ แขวงบางค้อ เขตจอมทอง กรุงเทพมหานคร 10150';
        const companyTaxId = data.tax_id || '0105565160161';
        const companyPhone = data.phone || '02-415-1946';

        const titleEl = document.querySelector('.company-title-text');
        if (titleEl) titleEl.textContent = companyName;

        const detailsEl = document.querySelector('.company-details-block');
        if (detailsEl) {
            detailsEl.innerHTML = `${escapeHtml(companyAddress)}<br>เลขประจำตัวผู้เสียภาษี: <strong>${escapeHtml(companyTaxId)}</strong> (${escapeHtml(data.branch || 'สำนักงานใหญ่')})<br>โทรศัพท์: ${escapeHtml(companyPhone)}`;
        }
    } catch (e) {}
}

async function loadVendors() {
    try {
        const res = await fetch('/api/vendors');
        if (!res.ok) return;
        vendorsList = await res.json();
    } catch (e) {
        console.warn('Unable to load vendors:', e);
    }
}

async function initExpenseEditor() {
    syncExpenseCompanyHeader();
    loadExpenseFlowAccountModules();
    const urlParams = new URLSearchParams(window.location.search);
    const idParam = urlParams.get('id');
    const copyParam = urlParams.get('copy');
    const fromPoParam = urlParams.get('from_po');

    if (idParam) {
        editingExpenseId = idParam;
        await loadExistingExpense(idParam, false);
    } else if (copyParam) {
        isCopyMode = true;
        await loadExistingExpense(copyParam, true);
    } else if (fromPoParam) {
        setupNewExpenseDefaults();
        await loadFromPurchaseOrder(fromPoParam);
    } else {
        setupNewExpenseDefaults();
    }
}

function loadExpenseFlowAccountModules() {
    ['/assets/js/modules/payment-modal.js?v=1', '/assets/js/modules/doc-history-drawer.js?v=1'].forEach(src => {
        const base = src.split('?')[0];
        if (!document.querySelector(`script[src*="${base}"]`)) {
            const s = document.createElement('script');
            s.src = src;
            s.async = false;
            document.body.appendChild(s);
        }
    });
    const rightBar = document.querySelector('.editor-toolbar .toolbar-right');
    if (rightBar && !document.getElementById('btnExpHistoryDrawer')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnExpHistoryDrawer';
        btn.className = 'btn-doc-settings';
        btn.style.display = 'none';
        btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg><span>ประวัติเอกสาร</span>';
        btn.addEventListener('click', () => {
            if (currentExpenseData?.id && typeof window.openDocHistoryDrawer === 'function') {
                window.openDocHistoryDrawer(currentExpenseData.id, 'expense');
            }
        });
        rightBar.insertBefore(btn, rightBar.firstChild);
    }
}

async function loadFromPurchaseOrder(poRef) {
    try {
        const res = await fetch(`/api/documents/${encodeURIComponent(poRef)}`);
        if (!res.ok) return;
        const po = await res.json();
        window._fromPoNumber = po.doc_number || poRef;
        const refInput = document.getElementById('refDocNumber');
        if (refInput) refInput.value = po.doc_number || poRef;
        if (document.getElementById('vendorName')) document.getElementById('vendorName').value = po.customer_name || '';
        if (document.getElementById('vendorSearchInput')) document.getElementById('vendorSearchInput').value = po.customer_name || '';
        if (document.getElementById('vendorTaxId')) document.getElementById('vendorTaxId').value = po.customer_tax_id || '';
        if (document.getElementById('vendorBranch')) document.getElementById('vendorBranch').value = po.customer_branch || 'สำนักงานใหญ่';
        if (document.getElementById('vendorAddress')) document.getElementById('vendorAddress').value = po.customer_address || '';
        if (document.getElementById('projectName') && po.project_name) document.getElementById('projectName').value = po.project_name;
        if (Array.isArray(po.items) && po.items.length > 0) {
            const tbody = document.getElementById('expenseItemsBody');
            if (tbody) tbody.innerHTML = '';
            po.items.forEach(it => {
                addExpenseRow({
                    description: it.item_name + (it.description ? ` — ${it.description}` : ''),
                    category: 'ซื้อสินค้าไว้ขาย',
                    quantity: it.quantity || 1,
                    unit: it.unit || 'ชิ้น',
                    unit_price: it.unit_price || 0,
                    amount: it.total_amount || 0
                });
            });
            calculateTotals();
        }
        notify('info', 'ดึงข้อมูลจากใบสั่งซื้อสำเร็จ', `คัดลอกข้อมูลจาก ${po.doc_number || poRef} เรียบร้อยแล้ว`);
    } catch (_) {}
}

async function previewNextDocNumber(dateStr) {
    const docInput = document.getElementById('docNumber');
    if (!docInput || editingExpenseId) return;
    try {
        const res = await fetch(`/api/expenses/next-number?date=${encodeURIComponent(dateStr || '')}`);
        if (!res.ok) return;
        const { doc_number } = await res.json();
        if (doc_number) docInput.placeholder = `${doc_number}`;
    } catch (e) {}
}

function setupNewExpenseDefaults() {
    const today = toLocalIsoDate(new Date());
    const transDateInput = document.getElementById('transactionDate');
    const dueDateInput = document.getElementById('dueDate');
    if (transDateInput) transDateInput.value = today;
    if (dueDateInput) dueDateInput.value = today;

    previewNextDocNumber(today);

    const tbody = document.getElementById('expenseItemsBody');
    if (tbody && tbody.children.length === 0) {
        addExpenseRow({ description: '', category: 'ค่าใช้จ่ายทั่วไป', quantity: 1, unit: 'รายการ', unit_price: '', amount: '' });
    }
    calculateTotals();
    updatePostSavePanel(null);
}

async function loadExistingExpense(id, isCopy) {
    try {
        const res = await fetch(`/api/expenses/${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error('ไม่พบข้อมูลค่าใช้จ่าย');
        const exp = await res.json();

        const badgeEl = document.getElementById('editorDocBadge');
        const statusBadge = document.getElementById('editorStatusBadge');
        const submitBtnText = document.getElementById('btnSubmitText');

        if (!isCopy) {
            currentExpenseData = exp;
            if (badgeEl) badgeEl.textContent = `ค่าใช้จ่าย: ${exp.doc_number || ''}`;
            if (submitBtnText) submitBtnText.textContent = 'บันทึกการแก้ไข';
            const docInput = document.getElementById('docNumber');
            if (docInput) docInput.value = exp.doc_number || '';
            updateStatusBadge(statusBadge, exp.payment_status);
        } else {
            currentExpenseData = null;
            if (badgeEl) badgeEl.textContent = `สร้างซ้ำจาก: ${exp.doc_number || ''}`;
            setupNewExpenseDefaults();
        }

        const transDateInput = document.getElementById('transactionDate');
        const dueDateInput = document.getElementById('dueDate');
        if (transDateInput && !isCopy) transDateInput.value = exp.transaction_date ? exp.transaction_date.slice(0, 10) : '';
        if (dueDateInput && !isCopy) dueDateInput.value = exp.due_date ? exp.due_date.slice(0, 10) : '';

        const creditSelect = document.getElementById('creditDaysSelect');
        if (creditSelect && exp.credit_days !== undefined) {
            creditSelect.value = String(exp.credit_days || 0);
        }

        const projectInput = document.getElementById('projectName');
        if (projectInput) projectInput.value = exp.project_name || '';

        const refDocInput = document.getElementById('refDocNumber');
        if (refDocInput) refDocInput.value = exp.ref_doc_number || '';

        const vendorNameInput = document.getElementById('vendorName');
        if (vendorNameInput) vendorNameInput.value = exp.vendor_name || '';

        const vendorTaxInput = document.getElementById('vendorTaxId');
        if (vendorTaxInput) vendorTaxInput.value = exp.vendor_tax_id || '';

        const vendorBranchInput = document.getElementById('vendorBranch');
        if (vendorBranchInput) vendorBranchInput.value = exp.vendor_branch || 'สำนักงานใหญ่';

        const vendorAddressInput = document.getElementById('vendorAddress');
        if (vendorAddressInput) vendorAddressInput.value = exp.vendor_address || '';

        const mainCatSelect = document.getElementById('mainCategorySelect');
        if (mainCatSelect && exp.category) {
            const normalizedCat = exp.category === 'ต้นทุนสินค้า / วัตถุดิบ' ? 'ต้นทุนสินค้าและบริการ' : exp.category;
            mainCatSelect.value = normalizedCat;
        }

        const paymentStatusSelect = document.getElementById('paymentStatus');
        if (paymentStatusSelect && exp.payment_status && !isCopy) {
            paymentStatusSelect.value = exp.payment_status;
        }

        const paymentMethodSelect = document.getElementById('paymentMethod');
        if (paymentMethodSelect && exp.payment_method) paymentMethodSelect.value = exp.payment_method;

        const remarksInput = document.getElementById('remarks');
        if (remarksInput) remarksInput.value = exp.remarks || '';

        const vatTypeSelect = document.getElementById('vatTypeSelect');
        if (vatTypeSelect && exp.vat_type) vatTypeSelect.value = exp.vat_type;

        const whtRateSelect = document.getElementById('whtRateSelect');
        if (whtRateSelect && exp.wht_rate !== undefined) whtRateSelect.value = String(exp.wht_rate);

        const tbody = document.getElementById('expenseItemsBody');
        if (tbody) {
            tbody.innerHTML = '';
            if (exp.items && exp.items.length > 0) {
                exp.items.forEach(it => {
                    const qty = it.quantity !== undefined && it.quantity !== null ? it.quantity : 1;
                    const price = it.unit_price && it.unit_price > 0 ? it.unit_price : (it.amount || 0);
                    addExpenseRow({
                        description: it.description,
                        category: it.category,
                        quantity: qty,
                        unit: it.unit || 'รายการ',
                        unit_price: price,
                        amount: it.amount
                    });
                });
            } else {
                addExpenseRow({
                    description: exp.category || 'ค่าใช้จ่าย',
                    category: exp.category || 'ทั่วไป',
                    quantity: 1,
                    unit: 'รายการ',
                    unit_price: exp.subtotal || exp.net_total || 0,
                    amount: exp.subtotal || exp.net_total || 0
                });
            }
        }

        if (exp.slip_url && !isCopy) {
            uploadedSlipBase64 = exp.slip_url;
            uploadedSlipName = 'slip-attachment';
            const dropzone = document.getElementById('slipDropzone');
            const previewContainer = document.getElementById('slipPreviewContainer');
            const previewImg = document.getElementById('slipPreviewImg');
            const filenameEl = document.getElementById('slipFilename');
            if (previewImg) {
                previewImg.src = exp.slip_url.startsWith('data:image') || exp.slip_url.startsWith('http') || exp.slip_url.startsWith('/')
                    ? exp.slip_url
                    : 'https://placehold.co/120x120?text=PDF';
            }
            if (filenameEl) filenameEl.textContent = 'หลักฐานสลิป / ใบเสร็จเดิม';
            if (dropzone) dropzone.style.display = 'none';
            if (previewContainer) previewContainer.style.display = 'flex';
        }

        calculateTotals();
        updatePostSavePanel(isCopy ? null : exp);
    } catch (err) {
        console.error('Error loading expense:', err);
        notify('error', 'ไม่สามารถโหลดข้อมูลได้', err.message);
        setupNewExpenseDefaults();
    }
}

function updateStatusBadge(badgeEl, status) {
    if (!badgeEl) return;
    badgeEl.removeAttribute('style');
    badgeEl.style.marginLeft = '8px';
    if (status === 'PAID') {
        badgeEl.textContent = 'ชำระแล้ว';
        badgeEl.style.background = '#ecfdf5';
        badgeEl.style.color = '#065f46';
        badgeEl.style.borderColor = '#a7f3d0';
    } else if (status === 'DRAFT') {
        badgeEl.textContent = 'แบบร่าง';
        badgeEl.style.background = '#f1f5f9';
        badgeEl.style.color = '#475569';
        badgeEl.style.borderColor = '#cbd5e1';
    } else {
        badgeEl.textContent = 'รอชำระเงิน';
        badgeEl.style.background = '#fffbeb';
        badgeEl.style.color = '#b45309';
        badgeEl.style.borderColor = '#fde68a';
    }
}

// ------------------------------------------------------------------
// Searchable Vendor Dropdown (Quotation / 50 ทวิ Style)
// ------------------------------------------------------------------

function setupVendorDropdown() {
    const searchInput = document.getElementById('vendorName');
    const btnDropdown = document.getElementById('btnVendorDropdown');
    const menu = document.getElementById('vendorDropdownMenu');
    if (!searchInput || !btnDropdown || !menu) return;

    function renderList(query = '') {
        const q = String(query || '').trim().toLowerCase();
        let filtered = vendorsList || [];

        if (q) {
            filtered = filtered.filter(v => {
                if (!v) return false;
                return (v.name && v.name.toLowerCase().includes(q)) ||
                       (v.tax_id && String(v.tax_id).includes(q)) ||
                       (v.branch && v.branch.toLowerCase().includes(q)) ||
                       (v.phone && v.phone.includes(q));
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
                    <div style="font-size: 11px; color: #64748b; margin-top: 4px;">(สามารถพิมพ์ชื่อใหม่เพื่อบันทึกได้ทันที)</div>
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
                                ${v.tax_id ? `<span class="customer-item-taxid">[เลขประจำตัว: ${escapeHtml(v.tax_id)}]</span>` : ''}
                                ${v.branch ? `<span class="customer-item-branch">• ${escapeHtml(v.branch)}</span>` : ''}
                                ${v.phone ? `<span class="customer-item-contact">• โทร: ${escapeHtml(v.phone)}</span>` : ''}
                            </div>
                        </div>
                        <div class="customer-item-side">
                            <span class="customer-item-terms" style="background: ${isJuristic ? '#e0f2fe' : '#fce7f3'}; color: ${isJuristic ? '#0369a1' : '#be185d'}; border-color: ${isJuristic ? '#bae6fd' : '#fbcfe8'};">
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
                const vendor = vendorsList.find(v => v.id === id);
                if (vendor) selectVendor(vendor);
            });
        });

        const addBtn = menu.querySelector('#btnDropdownAddVendor');
        if (addBtn) {
            addBtn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                closeMenu();
                openQuickVendorModal(searchInput.value.trim());
            });
        }
    }

    function openMenu(query = '') {
        renderList(query);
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
        const match = vendorsList.find(v => String(v.name || '').trim().toLowerCase() === searchInput.value.trim().toLowerCase());
        if (match) selectVendor(match, false);
    });
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeMenu();
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.customer-dropdown-wrap')) closeMenu();
    });
}

function selectVendor(vendor, close = true) {
    if (!vendor) return;
    const nameEl = document.getElementById('vendorName');
    const taxEl = document.getElementById('vendorTaxId');
    const branchEl = document.getElementById('vendorBranch');
    const addrEl = document.getElementById('vendorAddress');

    if (nameEl) nameEl.value = vendor.name || '';
    if (taxEl && vendor.tax_id) taxEl.value = String(vendor.tax_id).replace(/[^0-9]/g, '').slice(0, 13);
    if (branchEl && vendor.branch) branchEl.value = vendor.branch;
    if (addrEl && vendor.address) {
        const postal = vendor.postal_code && !String(vendor.address).includes(vendor.postal_code) ? ` ${vendor.postal_code}` : '';
        addrEl.value = `${vendor.address}${postal}`;
    }

    if (close) {
        const menu = document.getElementById('vendorDropdownMenu');
        const btn = document.getElementById('btnVendorDropdown');
        if (menu) menu.style.display = 'none';
        if (btn) btn.classList.remove('active');
    }
}

// ------------------------------------------------------------------
// Quick Add Vendor Modal
// ------------------------------------------------------------------

function openQuickVendorModal(prefillName = '') {
    const modal = document.getElementById('quickVendorModal');
    if (!modal) return;
    document.getElementById('quickVendorName').value = prefillName || document.getElementById('vendorName')?.value || '';
    document.getElementById('quickVendorTaxId').value = document.getElementById('vendorTaxId')?.value || '';
    document.getElementById('quickVendorBranch').value = document.getElementById('vendorBranch')?.value || 'สำนักงานใหญ่';
    document.getElementById('quickVendorAddress').value = document.getElementById('vendorAddress')?.value || '';
    modal.style.display = 'flex';
    document.getElementById('quickVendorName')?.focus();
}

function setupQuickVendorModal() {
    const modal = document.getElementById('quickVendorModal');
    if (!modal) return;
    const close = () => { modal.style.display = 'none'; };

    document.getElementById('btnCloseQuickVendor')?.addEventListener('click', close);
    document.getElementById('btnCancelQuickVendor')?.addEventListener('click', close);

    document.getElementById('btnSaveQuickVendor')?.addEventListener('click', async () => {
        const btn = document.getElementById('btnSaveQuickVendor');
        const name = document.getElementById('quickVendorName')?.value.trim();
        const taxId = (document.getElementById('quickVendorTaxId')?.value || '').replace(/[^0-9]/g, '');
        const branch = document.getElementById('quickVendorBranch')?.value.trim() || 'สำนักงานใหญ่';
        const address = document.getElementById('quickVendorAddress')?.value.trim();
        const entity = document.querySelector('input[name="quickVendorEntity"]:checked')?.value || 'JURISTIC';

        if (!name) {
            alert('กรุณากรอกชื่อผู้จำหน่าย / บริษัท');
            return;
        }

        btn.disabled = true;
        btn.textContent = 'กำลังบันทึก...';
        try {
            const res = await fetch('/api/vendors', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, tax_id: taxId, branch, entity_type: entity, address })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'บันทึกผู้จำหน่ายไม่สำเร็จ');
            const created = await res.json();
            await loadVendors();
            selectVendor(created);
            close();
            notify('success', 'บันทึกสำเร็จ', `เพิ่มผู้จำหน่าย "${created.name}" เรียบร้อยแล้ว`);
        } catch (err) {
            alert('เกิดข้อผิดพลาด: ' + err.message);
        } finally {
            btn.disabled = false;
            btn.textContent = 'บันทึกและเลือกใช้งาน';
        }
    });
}

// ------------------------------------------------------------------
// Slip Dropzone
// ------------------------------------------------------------------

function setupDropzone() {
    const dropzone = document.getElementById('slipDropzone');
    const fileInput = document.getElementById('slipFileInput');
    const previewContainer = document.getElementById('slipPreviewContainer');
    const previewImg = document.getElementById('slipPreviewImg');
    const filenameEl = document.getElementById('slipFilename');
    const filesizeEl = document.getElementById('slipFilesize');
    const removeBtn = document.getElementById('removeSlipBtn');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) handleFile(file);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.style.borderColor = '#7D0A0A';
            dropzone.style.background = '#fef2f2';
        });
    });

    ['dragleave', 'drop'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.style.borderColor = '#fca5a5';
            dropzone.style.background = '#ffffff';
        });
    });

    dropzone.addEventListener('drop', (e) => {
        const file = e.dataTransfer.files[0];
        if (file) handleFile(file);
    });

    if (removeBtn) {
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            uploadedSlipBase64 = '';
            uploadedSlipName = '';
            fileInput.value = '';
            if (previewContainer) previewContainer.style.display = 'none';
            if (dropzone) dropzone.style.display = 'block';
        });
    }

    function handleFile(file) {
        if (!file.type.match('image.*') && file.type !== 'application/pdf') {
            alert('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, GIF, WebP) หรือ PDF');
            return;
        }
        if (file.size > 15 * 1024 * 1024) {
            alert('ขนาดไฟล์เกิน 15 MB กรุณาเลือกไฟล์ที่มีขนาดเล็กลง');
            return;
        }
        uploadedSlipName = file.name;
        const reader = new FileReader();
        reader.onload = (e) => {
            uploadedSlipBase64 = e.target.result;
            if (previewImg) {
                previewImg.src = uploadedSlipBase64.startsWith('data:image')
                    ? uploadedSlipBase64
                    : 'https://placehold.co/120x120?text=PDF+Slip';
            }
            if (filenameEl) filenameEl.textContent = file.name;
            if (filesizeEl) filesizeEl.textContent = `${(file.size / (1024 * 1024)).toFixed(2)} MB`;
            if (dropzone) dropzone.style.display = 'none';
            if (previewContainer) previewContainer.style.display = 'flex';
        };
        reader.readAsDataURL(file);
    }
}

// ------------------------------------------------------------------
// Event Listeners & Credit Calculation
// ------------------------------------------------------------------

function syncDueDateFromCredit() {
    const txInput = document.getElementById('transactionDate');
    const dueInput = document.getElementById('dueDate');
    const creditSelect = document.getElementById('creditDaysSelect');
    if (!txInput?.value || !dueInput || !creditSelect) return;

    const days = parseInt(creditSelect.value, 10) || 0;
    const base = new Date(txInput.value);
    if (isNaN(base.getTime())) return;
    base.setDate(base.getDate() + days);
    dueInput.value = toLocalIsoDate(base);
}

function setupEventListeners() {
    document.getElementById('btnAddRow')?.addEventListener('click', () => addExpenseRow({}));
    document.getElementById('vatTypeSelect')?.addEventListener('change', calculateTotals);
    document.getElementById('whtRateSelect')?.addEventListener('change', calculateTotals);
    document.getElementById('transactionDate')?.addEventListener('change', () => {
        syncDueDateFromCredit();
        previewNextDocNumber(document.getElementById('transactionDate').value);
    });
    document.getElementById('creditDaysSelect')?.addEventListener('change', syncDueDateFromCredit);

    document.getElementById('btnPrintExpense')?.addEventListener('click', () => {
        const expId = (typeof currentExpenseId !== 'undefined' && currentExpenseId) || new URLSearchParams(window.location.search).get('id');
        if (expId) {
            window.open(`../documents/print.html?id=${encodeURIComponent(expId)}&type=expense`, '_blank');
        } else {
            window.print();
        }
    });

    // Save Draft
    document.getElementById('btnSaveDraft')?.addEventListener('click', () => {
        const statusSelect = document.getElementById('paymentStatus');
        if (statusSelect) statusSelect.value = 'DRAFT';
        handleFormSubmit(null, true);
    });

    // Save Approve / Submit
    document.getElementById('btnSubmitExpense')?.addEventListener('click', () => {
        const statusSelect = document.getElementById('paymentStatus');
        if (statusSelect && statusSelect.value === 'DRAFT') {
            statusSelect.value = 'UNPAID';
        }
        handleFormSubmit(null, false);
    });

    document.getElementById('expenseForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        handleFormSubmit(e, false);
    });

    // Post-save tabs switching
    document.querySelectorAll('.exp-postsave-tab').forEach(tab => {
        tab.addEventListener('click', (e) => {
            document.querySelectorAll('.exp-postsave-tab').forEach(t => t.classList.remove('active'));
            e.currentTarget.classList.add('active');
            const target = e.currentTarget.getAttribute('data-tab');
            document.getElementById('tabPanelPayment').style.display = target === 'payment' ? 'block' : 'none';
            document.getElementById('tabPanelTaxInvoice').style.display = target === 'tax_invoice' ? 'block' : 'none';
        });
    });
}

// ------------------------------------------------------------------
// Line Items Table (Qty x Unit Price = Total)
// ------------------------------------------------------------------

function addExpenseRow(data = {}) {
    const tbody = document.getElementById('expenseItemsBody');
    if (!tbody) return;

    const rowIdx = tbody.children.length + 1;
    const defaultCat = document.getElementById('mainCategorySelect')?.value || 'ค่าใช้จ่ายทั่วไป';
    const qty = data.quantity !== undefined ? data.quantity : 1;
    const unit = data.unit || 'รายการ';
    const unitPrice = data.unit_price !== undefined ? data.unit_price : (data.amount !== undefined ? data.amount : '');
    const lineTotal = (parseFloat(qty) || 0) * (parseFloat(unitPrice) || 0);

    const tr = document.createElement('tr');
    tr.className = 'item-row';
    tr.innerHTML = `
        <td class="col-no text-center" style="width: 42px; vertical-align: middle;">
            <span class="row-num" style="font-weight: 600; color: #64748b;">${rowIdx}</span>
        </td>
        <td class="col-desc" style="vertical-align: middle;">
            <input type="text" class="table-input item-desc" placeholder="ระบุรายละเอียดค่าใช้จ่าย..." value="${escapeHtml(data.description || '')}" required style="width: 100%; height: 34px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 13px;">
        </td>
        <td style="width: 165px; vertical-align: middle;">
            <input type="text" class="table-input item-category" placeholder="หมวดหมู่ย่อย" value="${escapeHtml(data.category || defaultCat)}" style="width: 100%; height: 34px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 12px;">
        </td>
        <td style="width: 78px; vertical-align: middle;">
            <input type="number" class="table-input item-qty text-right" value="${qty}" min="0" step="any" style="width: 100%; height: 34px; padding: 0 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 13px; text-align: right;">
        </td>
        <td style="width: 76px; vertical-align: middle;">
            <input type="text" class="table-input item-unit text-center" value="${escapeHtml(unit)}" style="width: 100%; height: 34px; padding: 0 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 12px; text-align: center;">
        </td>
        <td style="width: 118px; vertical-align: middle;">
            <input type="number" class="table-input item-price text-right" placeholder="0.00" value="${unitPrice !== '' ? unitPrice : ''}" min="0" step="any" required style="width: 100%; height: 34px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 13px; text-align: right;">
        </td>
        <td class="col-total text-right" style="width: 125px; vertical-align: middle; font-weight: 700; color: #0f172a; font-size: 13.5px; padding-right: 8px;">
            <span class="item-line-total">${formatNumber(lineTotal)}</span>
        </td>
        <td class="col-del text-center" style="width: 36px; vertical-align: middle;">
            <button type="button" class="btn-del-row" title="ลบแถวนี้" style="background: none; border: none; color: #94a3b8; font-size: 20px; cursor: pointer; line-height: 1; padding: 4px;">&times;</button>
        </td>
    `;

    const recalcRow = () => {
        const q = parseFloat(tr.querySelector('.item-qty')?.value) || 0;
        const p = parseFloat(tr.querySelector('.item-price')?.value) || 0;
        const total = q * p;
        const totalSpan = tr.querySelector('.item-line-total');
        if (totalSpan) totalSpan.textContent = formatNumber(total);
        calculateTotals();
    };

    tr.querySelector('.item-qty')?.addEventListener('input', recalcRow);
    tr.querySelector('.item-price')?.addEventListener('input', recalcRow);

    tr.querySelector('.btn-del-row')?.addEventListener('click', () => {
        if (tbody.children.length > 1) {
            tr.remove();
            reindexRows();
            calculateTotals();
        } else {
            tr.querySelector('.item-desc').value = '';
            tr.querySelector('.item-qty').value = '1';
            tr.querySelector('.item-price').value = '';
            recalcRow();
        }
    });

    tbody.appendChild(tr);
    reindexRows();
    calculateTotals();
}

function reindexRows() {
    const rows = document.querySelectorAll('#expenseItemsBody tr');
    rows.forEach((tr, idx) => {
        const numEl = tr.querySelector('.row-num');
        if (numEl) numEl.textContent = idx + 1;
    });
}

function calculateTotals() {
    let subtotal = 0;
    document.querySelectorAll('#expenseItemsBody tr').forEach(tr => {
        const q = parseFloat(tr.querySelector('.item-qty')?.value) || 0;
        const p = parseFloat(tr.querySelector('.item-price')?.value) || 0;
        subtotal += q * p;
    });

    const vatType = document.getElementById('vatTypeSelect')?.value || 'exclude';
    const whtRate = parseFloat(document.getElementById('whtRateSelect')?.value) || 0;

    let vatAmount = 0;
    let baseForWht = subtotal;

    if (vatType === 'exclude') {
        vatAmount = subtotal * 0.07;
        baseForWht = subtotal;
    } else if (vatType === 'include') {
        vatAmount = subtotal - (subtotal / 1.07);
        baseForWht = subtotal - vatAmount;
    }

    const totalBeforeWht = vatType === 'exclude' ? (subtotal + vatAmount) : subtotal;
    const whtAmount = baseForWht * (whtRate / 100);
    const grandTotal = totalBeforeWht - whtAmount;

    const elSubtotal = document.getElementById('subtotalDisplay');
    const elVatAmount = document.getElementById('vatAmountDisplay');
    const elTotalBeforeWht = document.getElementById('totalBeforeWhtDisplay');
    const elWhtAmount = document.getElementById('whtAmountDisplay');
    const elGrandTotal = document.getElementById('grandTotalDisplay');
    const elHeaderTotal = document.getElementById('headerGrandTotal');
    const elThaiText = document.getElementById('thaiBahtTextDisplay');

    if (elSubtotal) elSubtotal.textContent = formatNumber(subtotal);
    if (elVatAmount) elVatAmount.textContent = formatNumber(vatAmount);
    if (elTotalBeforeWht) elTotalBeforeWht.textContent = formatNumber(totalBeforeWht);
    if (elWhtAmount) elWhtAmount.textContent = formatNumber(whtAmount);
    if (elGrandTotal) elGrandTotal.textContent = formatNumber(grandTotal);
    if (elHeaderTotal) elHeaderTotal.textContent = formatNumber(grandTotal);
    if (elThaiText) elThaiText.textContent = thaiBahtText(grandTotal);

    return { subtotal, vatType, vatAmount, totalBeforeWht, whtRate, whtAmount, grandTotal };
}

// ------------------------------------------------------------------
// Save Submission
// ------------------------------------------------------------------

async function handleFormSubmit(e, isDraft = false) {
    if (e) e.preventDefault();

    const totals = calculateTotals();
    const rows = document.querySelectorAll('#expenseItemsBody tr');

    const items = [];
    rows.forEach((tr, idx) => {
        const desc = tr.querySelector('.item-desc')?.value.trim() || '';
        const cat = tr.querySelector('.item-category')?.value.trim() || 'ทั่วไป';
        const qty = parseFloat(tr.querySelector('.item-qty')?.value) || 1;
        const unit = tr.querySelector('.item-unit')?.value.trim() || 'รายการ';
        const price = parseFloat(tr.querySelector('.item-price')?.value) || 0;
        const amt = qty * price;
        if (desc || amt > 0) {
            items.push({
                row_order: idx + 1,
                description: desc || 'ค่าใช้จ่าย',
                category: cat,
                quantity: qty,
                unit: unit,
                unit_price: price,
                amount: amt,
                vat_rate: totals.vatType !== 'none' ? 7 : 0,
                wht_rate: totals.whtRate,
                total_amount: amt
            });
        }
    });

    if (!isDraft && items.length === 0) {
        notify('warning', 'กรุณาระบุรายการ', 'กรุณาระบุรายการค่าใช้จ่ายอย่างน้อย 1 รายการ');
        return;
    }

    const vendorName = document.getElementById('vendorName')?.value.trim();
    if (!vendorName) {
        notify('warning', 'กรุณาระบุผู้จำหน่าย', 'กรุณาระบุชื่อผู้จำหน่าย / ผู้ให้บริการ');
        document.getElementById('vendorName')?.focus();
        return;
    }

    const payload = {
        doc_number: (!isCopyMode && editingExpenseId) ? document.getElementById('docNumber')?.value.trim() : 'AUTO',
        transaction_date: document.getElementById('transactionDate')?.value,
        due_date: document.getElementById('dueDate')?.value,
        credit_days: parseInt(document.getElementById('creditDaysSelect')?.value, 10) || 0,
        project_name: document.getElementById('projectName')?.value.trim() || '',
        ref_doc_number: document.getElementById('refDocNumber')?.value.trim(),
        ref_po_number: window._fromPoNumber || currentExpenseData?.ref_po_number || '',
        vendor_name: vendorName,
        vendor_tax_id: document.getElementById('vendorTaxId')?.value.trim(),
        vendor_branch: document.getElementById('vendorBranch')?.value.trim() || 'สำนักงานใหญ่',
        vendor_address: document.getElementById('vendorAddress')?.value.trim(),
        category: document.getElementById('mainCategorySelect')?.value || 'ค่าใช้จ่ายทั่วไป',
        payment_status: isDraft ? 'DRAFT' : (document.getElementById('paymentStatus')?.value || 'UNPAID'),
        payment_method: document.getElementById('paymentMethod')?.value || 'โอนเงิน',
        subtotal: totals.subtotal,
        vat_type: totals.vatType,
        vat_rate: totals.vatType !== 'none' ? 7 : 0,
        vat_amount: totals.vatAmount,
        wht_type: String(totals.whtRate),
        wht_rate: totals.whtRate,
        wht_amount: totals.whtAmount,
        net_total: totals.grandTotal,
        slip_url: uploadedSlipBase64 || '',
        remarks: document.getElementById('remarks')?.value.trim(),
        items
    };

    const submitBtn = isDraft ? document.getElementById('btnSaveDraft') : document.getElementById('btnSubmitExpense');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const isEdit = editingExpenseId && !isCopyMode;
        const url = isEdit ? `/api/expenses/${editingExpenseId}` : '/api/expenses';
        const res = await fetch(url, {
            method: isEdit ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || 'บันทึกข้อมูลไม่สำเร็จ');
        }

        const saved = await res.json();
        editingExpenseId = saved.id;
        isCopyMode = false;
        currentExpenseData = saved;

        history.replaceState(null, '', `?id=${saved.id}`);
        document.getElementById('docNumber').value = saved.doc_number;
        document.getElementById('editorDocBadge').textContent = `ค่าใช้จ่าย: ${saved.doc_number}`;
        document.getElementById('btnSubmitText').textContent = 'บันทึกการแก้ไข';
        updateStatusBadge(document.getElementById('editorStatusBadge'), saved.payment_status);
        updatePostSavePanel(saved);

        const actionWord = isDraft ? 'บันทึกแบบร่าง' : (isEdit ? 'บันทึกการแก้ไข' : 'บันทึกเอกสาร');
        notify('success', `${actionWord}สำเร็จ!`, `เอกสารค่าใช้จ่าย ${saved.doc_number} เรียบร้อยแล้ว`, {
            docNumber: saved.doc_number,
            grandTotal: Number(saved.net_total || 0),
            statusText: saved.payment_status === 'PAID' ? 'ชำระแล้ว' : (saved.payment_status === 'DRAFT' ? 'แบบร่าง' : 'รอชำระเงิน'),
            duration: 2800
        });
    } catch (err) {
        console.error('Save error:', err);
        notify('error', 'บันทึกไม่สำเร็จ', err.message, { duration: 4000 });
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

// ------------------------------------------------------------------
// Post-Save Panel & Modals (Payment / Received Tax Invoice / 50 ทวิ)
// ------------------------------------------------------------------

function updatePostSavePanel(exp) {
    const btnPay = document.getElementById('btnOpenPaymentModal');
    const btnTaxInv = document.getElementById('btnOpenTaxInvModal');
    const payStatusEl = document.getElementById('postSavePayStatus');
    const payHintEl = document.getElementById('postSavePayHint');
    const taxInvStatusEl = document.getElementById('postSaveTaxInvStatus');
    const taxInvHintEl = document.getElementById('postSaveTaxInvHint');
    const whtBar = document.getElementById('postSaveWhtBar');
    const whtActionWrap = document.getElementById('postSaveWhtActionWrap');

    if (!exp || !exp.id) {
        if (btnPay) { btnPay.disabled = true; btnPay.style.opacity = '0.55'; btnPay.style.cursor = 'not-allowed'; }
        if (btnTaxInv) { btnTaxInv.disabled = true; btnTaxInv.style.opacity = '0.55'; btnTaxInv.style.cursor = 'not-allowed'; }
        if (whtBar) whtBar.style.display = 'none';
        return;
    }

    if (btnPay) { btnPay.disabled = false; btnPay.style.opacity = '1'; btnPay.style.cursor = 'pointer'; }
    if (btnTaxInv) { btnTaxInv.disabled = false; btnTaxInv.style.opacity = '1'; btnTaxInv.style.cursor = 'pointer'; }
    const histBtn = document.getElementById('btnExpHistoryDrawer');
    if (histBtn) histBtn.style.display = 'inline-flex';

    // Render multi-payment history list if present
    let payHistEl = document.getElementById('expPaymentsHistoryWrap');
    if (!payHistEl && payHintEl?.parentElement) {
        payHistEl = document.createElement('div');
        payHistEl.id = 'expPaymentsHistoryWrap';
        payHistEl.style.marginTop = '8px';
        payHintEl.parentElement.appendChild(payHistEl);
    }
    if (payHistEl) {
        const list = Array.isArray(exp.payments) ? exp.payments : [];
        if (list.length > 0) {
            payHistEl.innerHTML = `
                <div style="font-size:12px; font-weight:700; color:#334155; margin-bottom:4px;">ประวัติการชำระเงิน (${list.length} รายการ):</div>
                ${list.map(p => `
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12px; padding:5px 8px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:6px; margin-bottom:4px;">
                        <span><strong>${escapeHtml(p.paid_date)}</strong> · ${escapeHtml(p.method)}${p.bank_name ? ` (${escapeHtml(p.bank_name)})` : ''}${Number(p.wht_amount) > 0 ? ` · WHT ฿${formatNumber(p.wht_amount)}` : ''}</span>
                        <span style="display:flex; align-items:center; gap:8px;">
                            <strong style="color:#059669;">฿ ${formatNumber(p.amount)}</strong>
                            <button type="button" class="exp-del-pay-btn" data-pid="${p.id}" style="border:none; background:#fee2e2; color:#dc2626; border-radius:4px; padding:2px 6px; cursor:pointer; font-size:11px;">ลบ</button>
                        </span>
                    </div>
                `).join('')}
            `;
            payHistEl.querySelectorAll('.exp-del-pay-btn').forEach(b => b.addEventListener('click', async () => {
                if (!confirm('ยืนยันลบรายการชำระเงินนี้และคืนยอดบัญชีธนาคาร?')) return;
                const r = await fetch(`/api/expenses/${exp.id}/payments/${b.dataset.pid}`, { method: 'DELETE' });
                if (r.ok) {
                    notify('info', 'ลบรายการสำเร็จ', 'ปรับปรุงยอดคงค้างเรียบร้อยแล้ว');
                    await loadExistingExpense(exp.id, false);
                }
            }));
        } else {
            payHistEl.innerHTML = '';
        }
    }

    if (payStatusEl && payHintEl) {
        if (exp.payment_status === 'PAID') {
            payStatusEl.innerHTML = `<span style="color: #059669; font-weight: 700;">ชำระเงินแล้ว</span> (${escapeHtml(exp.payment_method || 'โอนเงิน')})`;
            payHintEl.textContent = `วันที่ชำระ: ${exp.paid_date || exp.transaction_date || '-'} | ยอดชำระ: ฿ ${formatNumber(exp.paid_amount || exp.net_total)}${exp.payment_ref ? ` | อ้างอิง: ${exp.payment_ref}` : ''}`;
            if (btnPay) btnPay.textContent = 'แก้ไขการชำระเงิน';
        } else {
            payStatusEl.innerHTML = `<span style="color: #d97706; font-weight: 700;">รอชำระเงิน</span> (ยอดสุทธิ ฿ ${formatNumber(exp.net_total)})`;
            payHintEl.textContent = `กำหนดชำระ: ${exp.due_date || '-'} — คลิกปุ่มด้านขวาเพื่อบันทึกการจ่ายเงิน`;
            if (btnPay) btnPay.textContent = '+ เพิ่มการชำระเงิน';
        }
    }

    if (taxInvStatusEl && taxInvHintEl) {
        if (exp.tax_invoice_no) {
            taxInvStatusEl.innerHTML = `<span style="color: #0369a1; font-weight: 700;">เลขที่ ${escapeHtml(exp.tax_invoice_no)}</span> (${escapeHtml(exp.tax_invoice_form || 'ภ.พ.30')})`;
            taxInvHintEl.textContent = `วันที่ใบกำกับภาษี: ${exp.tax_invoice_date || '-'} | ภาษีซื้อ: ฿ ${formatNumber(exp.vat_amount)}`;
            if (btnTaxInv) btnTaxInv.textContent = 'แก้ไขใบกำกับภาษี';
        } else {
            taxInvStatusEl.textContent = 'ยังไม่ได้บันทึกเลขที่ใบกำกับภาษีซื้อ';
            taxInvHintEl.textContent = 'ใช้สำหรับบันทึกเลขที่ใบกำกับภาษีจากผู้ขายเพื่อยื่นภาษีซื้อ (ภ.พ.30 / ภ.พ.36)';
            if (btnTaxInv) btnTaxInv.textContent = '+ เพิ่มข้อมูลเอกสาร';
        }
    }

    if (whtBar && whtActionWrap) {
        if (Number(exp.wht_rate) > 0) {
            whtBar.style.display = 'flex';
            if (exp.wht_cert_id) {
                whtActionWrap.innerHTML = `
                    <a href="../withholding-tax/withholding-tax-new.html?id=${exp.wht_cert_id}" class="btn-save-approve" style="text-decoration: none; background: #059669; border-color: #059669;">
                        เปิดดูหนังสือรับรอง 50 ทวิ
                    </a>
                `;
            } else {
                whtActionWrap.innerHTML = `
                    <button type="button" class="btn-save-approve" id="btnCreateLinkedWht" style="background: #b45309; border-color: #b45309;">
                        ออกหนังสือรับรอง 50 ทวิ อัตโนมัติ (หัก ${exp.wht_rate}%)
                    </button>
                `;
                document.getElementById('btnCreateLinkedWht')?.addEventListener('click', createLinkedWhtCert);
            }
        } else {
            whtBar.style.display = 'none';
        }
    }
}

function setupPostSaveModals() {
    // Payment Modal
    const payModal = document.getElementById('expensePaymentModal');
    const closePay = () => { if (payModal) payModal.style.display = 'none'; };

    document.getElementById('btnOpenPaymentModal')?.addEventListener('click', () => {
        if (!currentExpenseData) return;
        if (typeof window.openFlowPaymentModal === 'function') {
            window.openFlowPaymentModal({
                mode: 'expense',
                id: currentExpenseData.id,
                docNumber: currentExpenseData.doc_number,
                partyName: currentExpenseData.vendor_name,
                subtotal: currentExpenseData.subtotal,
                grandTotal: currentExpenseData.net_total,
                balanceDue: currentExpenseData.balance_due > 0 ? currentExpenseData.balance_due : currentExpenseData.net_total,
                whtRate: currentExpenseData.wht_rate || 0,
                whtAmount: currentExpenseData.wht_amount || 0,
                onSuccess: () => loadExistingExpense(currentExpenseData.id, false)
            });
            return;
        }
        document.getElementById('payModalDocNo').textContent = currentExpenseData.doc_number;
        document.getElementById('payModalNetAmount').textContent = `฿ ${formatNumber(currentExpenseData.net_total)}`;
        document.getElementById('payModalDate').value = currentExpenseData.paid_date || toLocalIsoDate(new Date());
        document.getElementById('payModalMethod').value = currentExpenseData.payment_method || 'โอนเงิน';
        document.getElementById('payModalAmount').value = currentExpenseData.paid_amount || currentExpenseData.net_total || 0;
        document.getElementById('payModalRef').value = currentExpenseData.payment_ref || '';
        payModal.style.display = 'flex';
    });

    document.getElementById('btnClosePayModal')?.addEventListener('click', closePay);
    document.getElementById('btnCancelPayModal')?.addEventListener('click', closePay);

    document.getElementById('btnConfirmPayModal')?.addEventListener('click', async () => {
        if (!currentExpenseData) return;
        const btn = document.getElementById('btnConfirmPayModal');
        btn.disabled = true;
        try {
            const res = await fetch(`/api/expenses/${currentExpenseData.id}/pay`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    paid_date: document.getElementById('payModalDate').value,
                    payment_method: document.getElementById('payModalMethod').value,
                    paid_amount: parseFloat(document.getElementById('payModalAmount').value) || 0,
                    payment_ref: document.getElementById('payModalRef').value.trim()
                })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'บันทึกการชำระเงินไม่สำเร็จ');
            const updated = await res.json();
            currentExpenseData = { ...currentExpenseData, ...updated };
            document.getElementById('paymentStatus').value = 'PAID';
            document.getElementById('paymentMethod').value = updated.payment_method;
            updateStatusBadge(document.getElementById('editorStatusBadge'), 'PAID');
            updatePostSavePanel(currentExpenseData);
            closePay();
            notify('success', 'บันทึกการชำระเงินสำเร็จ', `เอกสาร ${updated.doc_number} เปลี่ยนสถานะเป็น ชำระแล้ว`);
        } catch (err) {
            notify('error', 'เกิดข้อผิดพลาด', err.message);
        } finally {
            btn.disabled = false;
        }
    });

    // Received Tax Invoice Modal
    const taxModal = document.getElementById('expenseTaxInvoiceModal');
    const closeTax = () => { if (taxModal) taxModal.style.display = 'none'; };

    document.getElementById('btnOpenTaxInvModal')?.addEventListener('click', () => {
        if (!currentExpenseData) return;
        document.getElementById('taxInvModalNo').value = currentExpenseData.tax_invoice_no || currentExpenseData.ref_doc_number || '';
        document.getElementById('taxInvModalDate').value = currentExpenseData.tax_invoice_date || currentExpenseData.transaction_date || toLocalIsoDate(new Date());
        const formVal = currentExpenseData.tax_invoice_form || 'ภ.พ.30';
        const radio = document.querySelector(`input[name="taxInvForm"][value="${formVal}"]`);
        if (radio) radio.checked = true;

        const base = currentExpenseData.vat_type === 'include'
            ? (Number(currentExpenseData.subtotal) - Number(currentExpenseData.vat_amount))
            : Number(currentExpenseData.subtotal);
        document.getElementById('taxInvModalBase').textContent = `฿ ${formatNumber(base)}`;
        document.getElementById('taxInvModalVat').textContent = `฿ ${formatNumber(currentExpenseData.vat_amount)}`;
        taxModal.style.display = 'flex';
    });

    document.getElementById('btnCloseTaxInvModal')?.addEventListener('click', closeTax);
    document.getElementById('btnCancelTaxInvModal')?.addEventListener('click', closeTax);

    document.getElementById('btnConfirmTaxInvModal')?.addEventListener('click', async () => {
        if (!currentExpenseData) return;
        const invNo = document.getElementById('taxInvModalNo').value.trim();
        if (!invNo) {
            alert('กรุณาระบุเลขที่ใบกำกับภาษี');
            return;
        }
        const btn = document.getElementById('btnConfirmTaxInvModal');
        btn.disabled = true;
        try {
            const formVal = document.querySelector('input[name="taxInvForm"]:checked')?.value || 'ภ.พ.30';
            const res = await fetch(`/api/expenses/${currentExpenseData.id}/tax-invoice`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tax_invoice_no: invNo,
                    tax_invoice_date: document.getElementById('taxInvModalDate').value,
                    tax_invoice_form: formVal
                })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'บันทึกข้อมูลใบกำกับภาษีไม่สำเร็จ');
            const updated = await res.json();
            currentExpenseData = { ...currentExpenseData, ...updated };
            updatePostSavePanel(currentExpenseData);
            closeTax();
            notify('success', 'บันทึกใบกำกับภาษีสำเร็จ', `บันทึกเลขที่ ${updated.tax_invoice_no} (${updated.tax_invoice_form}) เรียบร้อยแล้ว`);
        } catch (err) {
            notify('error', 'เกิดข้อผิดพลาด', err.message);
        } finally {
            btn.disabled = false;
        }
    });
}

async function createLinkedWhtCert() {
    if (!currentExpenseData) return;
    const btn = document.getElementById('btnCreateLinkedWht');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'กำลังออกหนังสือรับรอง 50 ทวิ...';
    }
    try {
        const res = await fetch(`/api/expenses/${currentExpenseData.id}/create-wht`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'ออกหนังสือรับรอง 50 ทวิ ไม่สำเร็จ');

        currentExpenseData.wht_cert_id = data.id;
        updatePostSavePanel(currentExpenseData);
        notify('success', 'ออกหนังสือรับรอง 50 ทวิ สำเร็จ!', `สร้างเลขที่ ${data.doc_number} เรียบร้อยแล้ว`, {
            docNumber: data.doc_number,
            grandTotal: Number(data.tax_amount || 0),
            statusText: 'สมบูรณ์',
            duration: 3000
        });
    } catch (err) {
        notify('error', 'ออก 50 ทวิ ไม่สำเร็จ', err.message, { duration: 4500 });
        if (btn) {
            btn.disabled = false;
            btn.textContent = `ออกหนังสือรับรอง 50 ทวิ อัตโนมัติ (หัก ${currentExpenseData.wht_rate}%)`;
        }
    }
}

// ------------------------------------------------------------------
// Utilities
// ------------------------------------------------------------------

function notify(type, title, message, extra = {}) {
    if (typeof window.showDocToast === 'function' && extra.docNumber) {
        window.showToast({ type, title, message, ...extra });
    } else if (typeof window.showToast === 'function') {
        window.showToast({ type, title, message, duration: 3500, ...extra });
    } else {
        alert(`${title}\n${message}`);
    }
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
            if (pos === 0 && digit === 1 && (value > 1 || hasHigher)) res += 'เอ็ด';
            else if (pos === 1 && digit === 2) res += 'ยี่สิบ';
            else if (pos === 1 && digit === 1) res += 'สิบ';
            else res += numbers[digit] + units[pos];
        }
        return res;
    }

    function convertInteger(intStr) {
        intStr = intStr.replace(/^0+/, '');
        if (!intStr) return '';
        if (intStr.length <= 6) return convertGroup(intStr);
        return convertInteger(intStr.slice(0, -6)) + 'ล้าน' + convertGroup(intStr.slice(-6), true);
    }

    const [integerPart, fractionPart] = amount.toFixed(2).split('.');
    const bahtWords = convertInteger(integerPart);
    const bahtText = bahtWords ? `${bahtWords}บาท` : '';
    const satangText = fractionPart === '00' ? 'ถ้วน' : `${convertGroup(fractionPart)}สตางค์`;
    return bahtText + satangText;
}
