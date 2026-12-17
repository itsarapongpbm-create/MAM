/**
 * Shared Bulk CSV Import Modal (Customers, Vendors, Products)
 * Auto-injects "นำเข้า CSV" button on Customers, Vendors, and Inventory pages (ADMIN/ACCOUNTANT only).
 * Strictly 0 emojis (SVG icons only).
 */
(function () {
    'use strict';

    if (window.openBulkImportModal) return;

    const ENTITY_META = {
        customers: {
            title: 'นำเข้าข้อมูลลูกค้าจากไฟล์ CSV',
            singular: 'ลูกค้า',
            templateName: 'MAM_Template_customers.csv'
        },
        vendors: {
            title: 'นำเข้าข้อมูลผู้ขาย / คู่ค้าจากไฟล์ CSV',
            singular: 'ผู้ขาย',
            templateName: 'MAM_Template_vendors.csv'
        },
        products: {
            title: 'นำเข้าข้อมูลสินค้า / สต็อกตั้งต้นจากไฟล์ CSV',
            singular: 'สินค้า',
            templateName: 'MAM_Template_products.csv'
        }
    };

    function escapeHtml(str) {
        if (str === undefined || str === null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function canBulkImport() {
        try {
            const raw = localStorage.getItem('flowUser') || sessionStorage.getItem('currentUser') || localStorage.getItem('user');
            const u = raw ? JSON.parse(raw) : null;
            const role = String(u?.role || '').toUpperCase();
            return role === 'ADMIN' || role === 'ACCOUNTANT';
        } catch (_) {
            return false;
        }
    }

    function injectStyles() {
        if (document.getElementById('mamBulkImportStyles')) return;
        const style = document.createElement('style');
        style.id = 'mamBulkImportStyles';
        style.textContent = `
            .mam-imp-overlay {
                position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55);
                backdrop-filter: blur(2px); z-index: 9999;
                display: none; align-items: center; justify-content: center; padding: 16px;
            }
            .mam-imp-overlay.open { display: flex; }
            .mam-imp-dialog {
                background: #fff; border-radius: 14px; width: 100%; max-width: 860px;
                max-height: 90vh; display: flex; flex-direction: column;
                box-shadow: 0 24px 48px rgba(15, 23, 42, 0.24); overflow: hidden;
            }
            .mam-imp-header {
                display: flex; align-items: center; justify-content: space-between;
                padding: 16px 22px; border-bottom: 1px solid #e2e8f0; background: #f8fafc;
            }
            .mam-imp-title { font-size: 16px; font-weight: 700; color: #0f172a; margin: 0; }
            .mam-imp-close {
                background: none; border: none; color: #64748b; cursor: pointer;
                width: 32px; height: 32px; border-radius: 8px; display: inline-flex;
                align-items: center; justify-content: center;
            }
            .mam-imp-close:hover { background: #e2e8f0; color: #0f172a; }
            .mam-imp-body { padding: 20px 22px; overflow-y: auto; flex: 1; }
            .mam-imp-top-row {
                display: flex; align-items: center; justify-content: space-between;
                flex-wrap: wrap; gap: 10px; margin-bottom: 14px;
            }
            .mam-imp-dropzone {
                border: 2px dashed #cbd5e1; border-radius: 12px; padding: 26px 18px;
                text-align: center; background: #f8fafc; cursor: pointer; transition: all 0.15s;
            }
            .mam-imp-dropzone:hover, .mam-imp-dropzone.dragover {
                border-color: #c1121f; background: #fff5f5;
            }
            .mam-imp-mode-row {
                display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
                margin-top: 14px; padding: 10px 14px; background: #f8fafc;
                border: 1px solid #e2e8f0; border-radius: 8px; font-size: 13px; color: #334155;
            }
            .mam-imp-mode-row label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
            .mam-imp-summary-grid {
                display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0 12px;
            }
            .mam-imp-stat {
                padding: 10px 12px; border-radius: 10px; border: 1px solid #e2e8f0; background: #fff;
            }
            .mam-imp-stat-label { font-size: 12px; color: #64748b; }
            .mam-imp-stat-val { font-size: 20px; font-weight: 700; margin-top: 2px; }
            .mam-imp-stat.new .mam-imp-stat-val { color: #059669; }
            .mam-imp-stat.upd .mam-imp-stat-val { color: #2563eb; }
            .mam-imp-stat.skip .mam-imp-stat-val { color: #64748b; }
            .mam-imp-stat.err .mam-imp-stat-val { color: #dc2626; }
            .mam-imp-table-wrap {
                max-height: 260px; overflow: auto; border: 1px solid #e2e8f0; border-radius: 8px;
            }
            .mam-imp-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
            .mam-imp-table th {
                position: sticky; top: 0; background: #f1f5f9; color: #334155;
                text-align: left; padding: 8px 10px; font-weight: 600; border-bottom: 1px solid #e2e8f0;
            }
            .mam-imp-table td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; color: #1e293b; }
            .mam-imp-badge {
                display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600;
            }
            .mam-imp-badge.NEW { background: #dcfce7; color: #166534; }
            .mam-imp-badge.UPDATE { background: #dbeafe; color: #1d4ed8; }
            .mam-imp-badge.SKIP { background: #f1f5f9; color: #475569; }
            .mam-imp-badge.ERROR { background: #fee2e2; color: #b91c1c; }
            .mam-imp-alert {
                padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-top: 12px; display: none;
            }
            .mam-imp-alert.error { display: block; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
            .mam-imp-alert.success { display: block; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
            .mam-imp-footer {
                display: flex; align-items: center; justify-content: flex-end; gap: 10px;
                padding: 14px 22px; border-top: 1px solid #e2e8f0; background: #f8fafc;
            }
            .mam-imp-btn {
                height: 38px; padding: 0 16px; border-radius: 8px; font-size: 13.5px;
                font-weight: 600; font-family: inherit; cursor: pointer;
                display: inline-flex; align-items: center; gap: 6px; border: 1px solid #cbd5e1;
                background: #fff; color: #1e293b;
            }
            .mam-imp-btn:hover:not(:disabled) { background: #f1f5f9; }
            .mam-imp-btn.primary { background: #c1121f; border-color: #c1121f; color: #fff; }
            .mam-imp-btn.primary:hover:not(:disabled) { background: #9f0f1a; }
            .mam-imp-btn:disabled { opacity: 0.45; cursor: not-allowed; }
            @media (max-width: 640px) {
                .mam-imp-summary-grid { grid-template-columns: repeat(2, 1fr); }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureModal() {
        let overlay = document.getElementById('mamBulkImportOverlay');
        if (overlay) return overlay;
        injectStyles();

        overlay = document.createElement('div');
        overlay.id = 'mamBulkImportOverlay';
        overlay.className = 'mam-imp-overlay';
        overlay.innerHTML = `
            <div class="mam-imp-dialog" role="dialog" aria-modal="true" aria-labelledby="mamImpTitle">
                <div class="mam-imp-header">
                    <h3 class="mam-imp-title" id="mamImpTitle">นำเข้าข้อมูล CSV</h3>
                    <button type="button" class="mam-imp-close" id="mamImpCloseBtn" aria-label="ปิด">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
                <div class="mam-imp-body">
                    <div class="mam-imp-top-row">
                        <div style="font-size: 13px; color: #475569;">
                            รองรับไฟล์ <strong>.CSV (UTF-8)</strong> สูงสุด 2,000 แถวต่อครั้ง (สามารถบันทึกจาก Excel เป็น CSV UTF-8 ได้)
                        </div>
                        <button type="button" class="mam-imp-btn" id="mamImpTemplateBtn" style="height: 34px; font-size: 12.5px;">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                            ดาวน์โหลดไฟล์ตัวอย่าง (Template)
                        </button>
                    </div>

                    <div class="mam-imp-dropzone" id="mamImpDropzone">
                        <input type="file" id="mamImpFileInput" accept=".csv,text/csv" style="display: none;">
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="1.8" style="margin-bottom: 6px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
                        <div id="mamImpFileLabel" style="font-weight: 600; color: #1e293b; font-size: 14px;">คลิกเพื่อเลือกไฟล์ CSV หรือลากไฟล์มาวางที่นี่</div>
                        <div style="font-size: 12px; color: #64748b; margin-top: 4px;">ระบบจะตรวจสอบความถูกต้องและแสดงตัวอย่างก่อนบันทึกลงฐานข้อมูลจริง</div>
                    </div>

                    <div class="mam-imp-mode-row">
                        <span style="font-weight: 600; color: #0f172a;">หากพบรหัสซ้ำในระบบ:</span>
                        <label><input type="radio" name="mamImpDupMode" value="skip" checked> ข้ามรายการซ้ำ (ปลอดภัย - แนะนำ)</label>
                        <label><input type="radio" name="mamImpDupMode" value="update"> อัปเดตทับรายการที่รหัสตรงกัน</label>
                    </div>

                    <div class="mam-imp-alert" id="mamImpAlert"></div>

                    <div id="mamImpPreviewSection" style="display: none;">
                        <div class="mam-imp-summary-grid">
                            <div class="mam-imp-stat new"><div class="mam-imp-stat-label">เพิ่มใหม่</div><div class="mam-imp-stat-val" id="mamImpStatNew">0</div></div>
                            <div class="mam-imp-stat upd"><div class="mam-imp-stat-label">อัปเดตทับ</div><div class="mam-imp-stat-val" id="mamImpStatUpd">0</div></div>
                            <div class="mam-imp-stat skip"><div class="mam-imp-stat-label">ข้ามซ้ำ</div><div class="mam-imp-stat-val" id="mamImpStatSkip">0</div></div>
                            <div class="mam-imp-stat err"><div class="mam-imp-stat-label">ข้อมูลผิดพลาด</div><div class="mam-imp-stat-val" id="mamImpStatErr">0</div></div>
                        </div>
                        <div id="mamImpDetectedCols" style="font-size: 12px; color: #64748b; margin-bottom: 8px;"></div>
                        <div class="mam-imp-table-wrap">
                            <table class="mam-imp-table">
                                <thead>
                                    <tr>
                                        <th style="width: 60px;">แถว</th>
                                        <th style="width: 90px;">สถานะ</th>
                                        <th style="width: 120px;">รหัส</th>
                                        <th>ชื่อรายการ</th>
                                        <th>รายละเอียด</th>
                                        <th>หมายเหตุ / ข้อผิดพลาด</th>
                                    </tr>
                                </thead>
                                <tbody id="mamImpPreviewBody"></tbody>
                            </table>
                        </div>
                    </div>
                </div>
                <div class="mam-imp-footer">
                    <button type="button" class="mam-imp-btn" id="mamImpCancelBtn">ปิด</button>
                    <button type="button" class="mam-imp-btn primary" id="mamImpCommitBtn" disabled>ยืนยันนำเข้าข้อมูล</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        return overlay;
    }

    let state = { entity: 'customers', csvText: '', duplicateMode: 'skip', readyCount: 0, onSuccess: null };

    function setAlert(msg, type) {
        const el = document.getElementById('mamImpAlert');
        if (!el) return;
        if (!msg) {
            el.className = 'mam-imp-alert';
            el.textContent = '';
            return;
        }
        el.className = `mam-imp-alert ${type}`;
        el.textContent = msg;
    }

    async function runPreview() {
        const previewSec = document.getElementById('mamImpPreviewSection');
        const commitBtn = document.getElementById('mamImpCommitBtn');
        setAlert('', '');
        if (!state.csvText) {
            if (previewSec) previewSec.style.display = 'none';
            if (commitBtn) commitBtn.disabled = true;
            return;
        }

        try {
            const res = await fetch(`/api/import/${state.entity}/preview`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ csvText: state.csvText, duplicateMode: state.duplicateMode })
            });
            const data = await res.json();
            if (!res.ok) {
                if (previewSec) previewSec.style.display = 'none';
                if (commitBtn) commitBtn.disabled = true;
                return setAlert(data.error || 'ไม่สามารถตรวจสอบไฟล์ CSV ได้', 'error');
            }

            const s = data.summary || {};
            document.getElementById('mamImpStatNew').textContent = s.validNew || 0;
            document.getElementById('mamImpStatUpd').textContent = s.duplicateUpdate || 0;
            document.getElementById('mamImpStatSkip').textContent = s.duplicateSkip || 0;
            document.getElementById('mamImpStatErr').textContent = s.invalid || 0;

            const colsEl = document.getElementById('mamImpDetectedCols');
            if (colsEl && Array.isArray(data.detectedColumns)) {
                colsEl.textContent = `คอลัมน์ที่ตรวจพบ (${data.detectedColumns.length}): ` +
                    data.detectedColumns.map(c => c.header).join(', ') +
                    (data.truncated ? ' — แสดงตัวอย่าง 100 แถวแรก' : '');
            }

            const statusLabels = { NEW: 'เพิ่มใหม่', UPDATE: 'อัปเดต', SKIP: 'ข้ามซ้ำ', ERROR: 'ผิดพลาด' };
            const tbody = document.getElementById('mamImpPreviewBody');
            tbody.innerHTML = (data.previewRows || []).map(r => {
                const n = r.normalized || {};
                const detail = state.entity === 'products'
                    ? `${n.type === 'SERVICE' ? 'บริการ' : 'สินค้า'} | ขาย ฿${Number(n.unit_price || 0).toLocaleString('th-TH')} | สต็อก ${n.quantity_on_hand || 0}`
                    : `${n.entity_type === 'JURISTIC' ? 'นิติบุคคล' : 'บุคคลธรรมดา'}${n.tax_id ? ' | ' + n.tax_id : ''}${n.phone ? ' | ' + n.phone : ''}`;
                const note = r.errors && r.errors.length
                    ? `<span style="color:#dc2626;">${escapeHtml(r.errors.join(', '))}</span>`
                    : (r.status === 'SKIP' ? 'รหัสซ้ำในระบบ (จะข้าม)' : (r.status === 'UPDATE' ? 'จะอัปเดตทับข้อมูลเดิม' : 'พร้อมนำเข้า'));
                return `
                    <tr>
                        <td>${r.rowNum}</td>
                        <td><span class="mam-imp-badge ${r.status}">${statusLabels[r.status] || r.status}</span></td>
                        <td>${escapeHtml(n.code || '-')}</td>
                        <td style="font-weight: 500;">${escapeHtml(n.name || '-')}</td>
                        <td>${escapeHtml(detail)}</td>
                        <td>${note}</td>
                    </tr>
                `;
            }).join('');

            if (previewSec) previewSec.style.display = 'block';
            state.readyCount = (s.validNew || 0) + (s.duplicateUpdate || 0);
            if (commitBtn) {
                commitBtn.disabled = state.readyCount === 0;
                commitBtn.textContent = state.readyCount > 0
                    ? `ยืนยันนำเข้า ${state.readyCount} รายการ`
                    : 'ไม่มีรายการที่นำเข้าได้';
            }
        } catch (err) {
            setAlert('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err.message, 'error');
        }
    }

    function wireModalEvents(overlay) {
        if (overlay.dataset.wired) return;
        overlay.dataset.wired = '1';

        const close = () => overlay.classList.remove('open');
        overlay.querySelector('#mamImpCloseBtn').addEventListener('click', close);
        overlay.querySelector('#mamImpCancelBtn').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

        const fileInput = overlay.querySelector('#mamImpFileInput');
        const dropzone = overlay.querySelector('#mamImpDropzone');
        const fileLabel = overlay.querySelector('#mamImpFileLabel');

        const handleFile = (file) => {
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) {
                return setAlert('ไฟล์มีขนาดใหญ่เกิน 5 MB กรุณาแบ่งไฟล์ก่อนนำเข้า', 'error');
            }
            fileLabel.textContent = `ไฟล์ที่เลือก: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
            const reader = new FileReader();
            reader.onload = (ev) => {
                state.csvText = String(ev.target.result || '');
                runPreview();
            };
            reader.readAsText(file, 'utf-8');
        };

        dropzone.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));
        dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
        });

        overlay.querySelectorAll('input[name="mamImpDupMode"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                state.duplicateMode = e.target.value;
                if (state.csvText) runPreview();
            });
        });

        overlay.querySelector('#mamImpTemplateBtn').addEventListener('click', async () => {
            try {
                const res = await fetch(`/api/import/template/${state.entity}`);
                if (!res.ok) throw new Error('ดาวน์โหลดไม่สำเร็จ');
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = (ENTITY_META[state.entity] && ENTITY_META[state.entity].templateName) || `MAM_Template_${state.entity}.csv`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            } catch (err) {
                setAlert(err.message, 'error');
            }
        });

        overlay.querySelector('#mamImpCommitBtn').addEventListener('click', async () => {
            const btn = overlay.querySelector('#mamImpCommitBtn');
            btn.disabled = true;
            btn.textContent = 'กำลังนำเข้าข้อมูล...';
            setAlert('', '');
            try {
                const res = await fetch(`/api/import/${state.entity}/commit`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ csvText: state.csvText, duplicateMode: state.duplicateMode })
                });
                const data = await res.json();
                if (!res.ok) {
                    btn.disabled = false;
                    btn.textContent = `ยืนยันนำเข้า ${state.readyCount} รายการ`;
                    return setAlert(data.error || 'นำเข้าไม่สำเร็จ', 'error');
                }
                setAlert(`นำเข้าสำเร็จ: เพิ่มใหม่ ${data.inserted} รายการ, อัปเดต ${data.updated} รายการ, ข้ามซ้ำ ${data.skipped} รายการ`, 'success');
                btn.textContent = 'นำเข้าเรียบร้อย';
                if (typeof state.onSuccess === 'function') {
                    try { await state.onSuccess(data); } catch (_) {}
                }
            } catch (err) {
                btn.disabled = false;
                btn.textContent = `ยืนยันนำเข้า ${state.readyCount} รายการ`;
                setAlert('เกิดข้อผิดพลาด: ' + err.message, 'error');
            }
        });
    }

    function openBulkImportModal(entity, options = {}) {
        const meta = ENTITY_META[entity] || ENTITY_META.customers;
        const overlay = ensureModal();
        wireModalEvents(overlay);

        state = {
            entity,
            csvText: '',
            duplicateMode: 'skip',
            readyCount: 0,
            onSuccess: options.onSuccess || null
        };

        overlay.querySelector('#mamImpTitle').textContent = meta.title;
        overlay.querySelector('#mamImpFileInput').value = '';
        overlay.querySelector('#mamImpFileLabel').textContent = 'คลิกเพื่อเลือกไฟล์ CSV หรือลากไฟล์มาวางที่นี่';
        overlay.querySelector('input[name="mamImpDupMode"][value="skip"]').checked = true;
        overlay.querySelector('#mamImpPreviewSection').style.display = 'none';
        const commitBtn = overlay.querySelector('#mamImpCommitBtn');
        commitBtn.disabled = true;
        commitBtn.textContent = 'ยืนยันนำเข้าข้อมูล';
        setAlert('', '');
        overlay.classList.add('open');
    }

    function injectToolbarButton() {
        if (!canBulkImport()) return;
        const path = window.location.pathname || '';
        let entity = null;
        if (path.includes('/contacts/customers')) entity = 'customers';
        else if (path.includes('/contacts/vendors')) entity = 'vendors';
        else if (path.includes('/inventory/inventory')) entity = 'products';
        if (!entity) return;

        if (document.getElementById('btnBulkImportCsv')) return;
        const exportBtn = document.getElementById('btnExportExcel');
        if (!exportBtn || !exportBtn.parentNode) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnBulkImportCsv';
        btn.className = 'btn-secondary';
        btn.style.cssText = 'height: 38px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 14px; font-weight: 600; font-size: 13px; cursor: pointer; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #1e293b; white-space: nowrap;';
        btn.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
            นำเข้า CSV
        `;
        btn.addEventListener('click', () => {
            openBulkImportModal(entity, {
                onSuccess: () => {
                    if (entity === 'products') {
                        if (typeof window.initInventory === 'function') window.initInventory();
                        else window.location.reload();
                    } else {
                        if (typeof window.loadContacts === 'function') window.loadContacts();
                        else window.location.reload();
                    }
                }
            });
        });

        exportBtn.parentNode.insertBefore(btn, exportBtn);
    }

    window.openBulkImportModal = openBulkImportModal;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectToolbarButton);
    } else {
        injectToolbarButton();
    }
})();
