/**
 * Reports & Thai Tax Center Client Script (v2 — Clean 6-Tab + Sub-Tab Architecture)
 */

document.addEventListener('DOMContentLoaded', () => {
    const fmt = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esc = (s) => String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;
    const curYm = `${curYear}-${String(curMonth).padStart(2, '0')}`;
    const todayIso = `${curYm}-${String(now.getDate()).padStart(2, '0')}`;
    const firstOfMonth = `${curYm}-01`;

    const alertEl = document.getElementById('reportsAlert');
    function showAlert(msg, type = 'error') {
        if (!alertEl) return;
        alertEl.textContent = msg;
        alertEl.className = `rep-alert ${type === 'success' ? 'success' : ''}`;
        alertEl.style.display = 'block';
    }
    function hideAlert() {
        if (alertEl) alertEl.style.display = 'none';
    }

    async function apiGet(url) {
        hideAlert();
        const res = await fetch(url);
        if (!res.ok) {
            let msg = `โหลดข้อมูลไม่สำเร็จ (HTTP ${res.status})`;
            try {
                const err = await res.json();
                if (err && err.error) msg = err.error;
            } catch (_) {}
            showAlert(msg, 'error');
            return null;
        }
        return res.json();
    }

    async function downloadExport(url, fallbackName) {
        hideAlert();
        try {
            const res = await fetch(url);
            if (!res.ok) {
                let msg = `ส่งออกไฟล์ไม่สำเร็จ (HTTP ${res.status})`;
                try {
                    const err = await res.json();
                    if (err && err.error) msg = err.error;
                } catch (_) {}
                showAlert(msg, 'error');
                return;
            }
            const blob = await res.blob();
            const disp = res.headers.get('Content-Disposition') || '';
            const match = disp.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
            const filename = match ? decodeURIComponent(match[1]) : fallbackName;
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        } catch (err) {
            showAlert('ส่งออกไฟล์ไม่สำเร็จ: ' + err.message, 'error');
        }
    }

    // Inputs
    const vatMonthInput = document.getElementById('vatMonthInput');
    const whtMonthInput = document.getElementById('whtMonthInput');
    const whtFormSelect = document.getElementById('whtFormSelect');
    const pnlFromInput = document.getElementById('pnlFromInput');
    const pnlToInput = document.getElementById('pnlToInput');
    const agingAsOfInput = document.getElementById('agingAsOfInput');
    const lockPeriodInput = document.getElementById('lockPeriodInput');
    const auditEntitySelect = document.getElementById('auditEntitySelect');
    const auditSearchInput = document.getElementById('auditSearchInput');
    const stockCardMonthInput = document.getElementById('stockCardMonthInput');
    const stockCardSearchInput = document.getElementById('stockCardSearchInput');

    if (vatMonthInput) vatMonthInput.value = curYm;
    if (whtMonthInput) whtMonthInput.value = curYm;
    if (pnlFromInput) pnlFromInput.value = firstOfMonth;
    if (pnlToInput) pnlToInput.value = todayIso;
    if (agingAsOfInput) agingAsOfInput.value = todayIso;
    if (lockPeriodInput) lockPeriodInput.value = curYm;
    if (stockCardMonthInput) stockCardMonthInput.value = curYm;

    // Tab State Management
    let activeTab = 'vat';
    const loadedTabs = new Set();

    function loadTabData(tab) {
        if (tab === 'vat') return loadVat();
        if (tab === 'wht') return loadWht();
        if (tab === 'pnl') return loadPnl();
        if (tab === 'aging') return loadAging();
        if (tab === 'periods') return loadPeriods();
        if (tab === 'audit') return loadAuditLogs();
        if (tab === 'ops') return loadOpsHealth();
    }

    function activateTab(tab, forceReload = false) {
        const validTabs = ['vat', 'wht', 'pnl', 'aging', 'periods', 'audit', 'ops'];
        if (!validTabs.includes(tab)) tab = 'vat';
        activeTab = tab;
        hideAlert();

        document.querySelectorAll('.rep-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        document.querySelectorAll('.rep-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${tab}`));

        if (window.location.hash !== `#${tab}`) {
            history.replaceState(null, '', `#${tab}`);
        }

        if (forceReload || !loadedTabs.has(tab)) {
            loadedTabs.add(tab);
            loadTabData(tab);
        }
    }

    document.querySelectorAll('.rep-tab').forEach(btn => {
        btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    });

    document.getElementById('btnRefreshCurrent')?.addEventListener('click', () => loadTabData(activeTab));
    document.getElementById('btnPrintReport')?.addEventListener('click', () => window.print());

    // VAT Sub-tabs (Sales / Purchase / Both)
    document.querySelectorAll('[data-vat-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            const view = btn.dataset.vatView;
            document.querySelectorAll('[data-vat-view]').forEach(b => b.classList.toggle('active', b === btn));
            const salesCard = document.getElementById('vatSalesCard');
            const purchaseCard = document.getElementById('vatPurchaseCard');
            if (salesCard) salesCard.style.display = (view === 'sales' || view === 'both') ? '' : 'none';
            if (purchaseCard) purchaseCard.style.display = (view === 'purchase' || view === 'both') ? '' : 'none';
        });
    });

    // Aging Sub-tabs (AR / AP)
    document.querySelectorAll('[data-aging-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            const view = btn.dataset.agingView;
            document.querySelectorAll('[data-aging-view]').forEach(b => b.classList.toggle('active', b === btn));
            const arCard = document.getElementById('arAgingCard');
            const apCard = document.getElementById('apAgingCard');
            if (arCard) arCard.style.display = view === 'ar' ? '' : 'none';
            if (apCard) apCard.style.display = view === 'ap' ? '' : 'none';
        });
    });

    // P&L Quick Presets
    function applyPnlPreset(preset) {
        let from = firstOfMonth;
        let to = todayIso;
        if (preset === 'last_month') {
            const dStart = new Date(curYear, curMonth - 2, 1);
            const dEnd = new Date(curYear, curMonth - 1, 0);
            from = `${dStart.getFullYear()}-${String(dStart.getMonth() + 1).padStart(2, '0')}-01`;
            to = `${dEnd.getFullYear()}-${String(dEnd.getMonth() + 1).padStart(2, '0')}-${String(dEnd.getDate()).padStart(2, '0')}`;
        } else if (preset === 'this_quarter') {
            const qIdx = Math.floor((curMonth - 1) / 3);
            const qStartM = qIdx * 3 + 1;
            const dEnd = new Date(curYear, qStartM + 2, 0);
            from = `${curYear}-${String(qStartM).padStart(2, '0')}-01`;
            to = `${dEnd.getFullYear()}-${String(dEnd.getMonth() + 1).padStart(2, '0')}-${String(dEnd.getDate()).padStart(2, '0')}`;
        } else if (preset === 'this_year') {
            from = `${curYear}-01-01`;
            to = `${curYear}-12-31`;
        }
        if (pnlFromInput) pnlFromInput.value = from;
        if (pnlToInput) pnlToInput.value = to;
    }

    document.querySelectorAll('[data-pnl-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-pnl-preset]').forEach(b => b.classList.toggle('active', b === btn));
            applyPnlPreset(btn.dataset.pnlPreset);
            loadPnl();
        });
    });

    // =========================================================================
    // 1. VAT (PP30)
    // =========================================================================
    async function loadVat() {
        const month = vatMonthInput?.value || curYm;
        const data = await apiGet(`/api/reports/vat?month=${encodeURIComponent(month)}`);
        if (!data) return;
        const s = data.summary || {};

        document.getElementById('vatKpiGrid').innerHTML = `
            <div class="rep-kpi-card info">
                <div class="rep-kpi-label">ยอดขายก่อน VAT (${s.outputCount || 0} รายการ)</div>
                <div class="rep-kpi-value">฿${fmt(s.outputBase)}</div>
                <div class="rep-kpi-note">ภาษีขาย 7% รวม: <strong>฿${fmt(s.outputVat)}</strong></div>
            </div>
            <div class="rep-kpi-card warning">
                <div class="rep-kpi-label">ยอดซื้อที่มี VAT (${s.inputCount || 0} รายการ)</div>
                <div class="rep-kpi-value">฿${fmt(s.inputBase)}</div>
                <div class="rep-kpi-note">ภาษีซื้อ 7% รวม: <strong>฿${fmt(s.inputVat)}</strong></div>
            </div>
            <div class="rep-kpi-card ${s.netVat >= 0 ? 'accent' : 'success'}">
                <div class="rep-kpi-label">${s.netVat >= 0 ? 'ภาษีที่ต้องชำระเพิ่ม (ภ.พ.30)' : 'ภาษีที่ชำระเกิน / ขอคืน'}</div>
                <div class="rep-kpi-value ${s.netVat >= 0 ? 'accent' : 'positive'}">฿${fmt(Math.abs(s.netVat || 0))}</div>
                <div class="rep-kpi-note">ภาษีขาย ฿${fmt(s.outputVat)} − ภาษีซื้อ ฿${fmt(s.inputVat)}</div>
            </div>
        `;

        const sales = data.outputItems || [];
        const purchases = data.inputItems || [];
        const salesCountEl = document.getElementById('vatSalesCount');
        const purchaseCountEl = document.getElementById('vatPurchaseCount');
        if (salesCountEl) salesCountEl.textContent = `${sales.length} รายการ`;
        if (purchaseCountEl) purchaseCountEl.textContent = `${purchases.length} รายการ`;

        const salesHtml = sales.map(r => `
            <tr>
                <td>${esc(r.issue_date)}</td>
                <td><strong>${esc(r.doc_number)}</strong></td>
                <td><span class="status-pill ${r.doc_type === 'CREDIT_NOTE' ? 'locked' : 'info'}">${esc(r.doc_type)}</span></td>
                <td>${esc(r.party_name)}</td>
                <td>${esc(r.tax_id || '-')}</td>
                <td class="num ${r.base_amount < 0 ? 'neg' : ''}">${fmt(r.base_amount)}</td>
                <td class="num ${r.vat_amount < 0 ? 'neg' : ''}">${fmt(r.vat_amount)}</td>
                <td class="num ${r.grand_total < 0 ? 'neg' : ''}">${fmt(r.grand_total)}</td>
            </tr>
        `).join('');
        document.getElementById('vatSalesBody').innerHTML = salesHtml
            ? salesHtml + `<tr class="summary-row"><td colspan="5">รวมภาษีขายทั้งสิ้น</td><td class="num">${fmt(s.outputBase)}</td><td class="num">${fmt(s.outputVat)}</td><td class="num">${fmt((s.outputBase || 0) + (s.outputVat || 0))}</td></tr>`
            : '<tr><td colspan="8" class="rep-empty">ไม่มีรายการภาษีขายในงวดนี้</td></tr>';

        const purchaseHtml = purchases.map(r => `
            <tr>
                <td>${esc(r.tax_invoice_date)}</td>
                <td><strong>${esc(r.tax_invoice_no)}</strong></td>
                <td>${esc(r.doc_number)}</td>
                <td>${esc(r.party_name)}</td>
                <td>${esc(r.tax_id || '-')}</td>
                <td class="num">${fmt(r.base_amount)}</td>
                <td class="num">${fmt(r.vat_amount)}</td>
                <td class="num">${fmt(r.grand_total)}</td>
            </tr>
        `).join('');
        document.getElementById('vatPurchaseBody').innerHTML = purchaseHtml
            ? purchaseHtml + `<tr class="summary-row"><td colspan="5">รวมภาษีซื้อทั้งสิ้น</td><td class="num">${fmt(s.inputBase)}</td><td class="num">${fmt(s.inputVat)}</td><td class="num">${fmt((s.inputBase || 0) + (s.inputVat || 0))}</td></tr>`
            : '<tr><td colspan="8" class="rep-empty">ไม่มีรายการภาษีซื้อในงวดนี้</td></tr>';
    }

    document.getElementById('btnLoadVat')?.addEventListener('click', loadVat);
    document.getElementById('btnExportVatSales')?.addEventListener('click', () => {
        const m = vatMonthInput.value || curYm;
        downloadExport(`/api/reports/vat/export?month=${encodeURIComponent(m)}&side=sales`, `pp30-sales-${m}.csv`);
    });
    document.getElementById('btnExportVatPurchase')?.addEventListener('click', () => {
        const m = vatMonthInput.value || curYm;
        downloadExport(`/api/reports/vat/export?month=${encodeURIComponent(m)}&side=purchase`, `pp30-purchase-${m}.csv`);
    });
    document.getElementById('btnExportVatAll')?.addEventListener('click', () => {
        const m = vatMonthInput.value || curYm;
        downloadExport(`/api/reports/vat/export?month=${encodeURIComponent(m)}&side=all`, `pp30-all-${m}.csv`);
    });

    // =========================================================================
    // 2. WHT (PND 3 / 53 + RD Prep)
    // =========================================================================
    async function loadWht() {
        const month = whtMonthInput?.value || curYm;
        const formType = whtFormSelect?.value || 'ALL';
        const data = await apiGet(`/api/reports/wht?month=${encodeURIComponent(month)}&form_type=${encodeURIComponent(formType)}`);
        if (!data) return;
        const s = data.summary || {};

        const formCards = (s.byForm || []).map(f => `
            <div class="rep-kpi-card info">
                <div class="rep-kpi-label">${esc(f.form_type)} (${f.count} รายการ)</div>
                <div class="rep-kpi-value">฿${fmt(f.tax_amount)}</div>
                <div class="rep-kpi-note">ฐานเงินได้: ฿${fmt(f.income_amount)}</div>
            </div>
        `).join('');

        document.getElementById('whtKpiGrid').innerHTML = `
            <div class="rep-kpi-card accent">
                <div class="rep-kpi-label">ภาษีหัก ณ ที่จ่ายนำส่งรวม (${s.totalCount || 0} ใบ)</div>
                <div class="rep-kpi-value accent">฿${fmt(s.totalTax)}</div>
                <div class="rep-kpi-note">ยอดเงินได้รวม: ฿${fmt(s.totalIncome)}</div>
            </div>
            ${formCards}
        `;

        const items = data.items || [];
        const whtCountEl = document.getElementById('whtCount');
        if (whtCountEl) whtCountEl.textContent = `${items.length} ใบ`;

        const rows = items.map(r => `
            <tr>
                <td>${esc(r.payment_date || r.doc_date)}</td>
                <td><strong>${esc(r.doc_number)}</strong></td>
                <td><span class="status-pill info">${esc(r.form_type)}</span></td>
                <td>${esc(r.payee_name)}</td>
                <td>${esc(r.payee_tax_id)}</td>
                <td>${esc(r.income_type)}</td>
                <td class="num">${Number(r.tax_rate || 0).toFixed(2)}%</td>
                <td class="num">${fmt(r.income_amount)}</td>
                <td class="num"><strong>${fmt(r.tax_amount)}</strong></td>
            </tr>
        `).join('');
        document.getElementById('whtBody').innerHTML = rows
            ? rows + `<tr class="summary-row"><td colspan="7">รวมทั้งสิ้น (${items.length} ใบ)</td><td class="num">${fmt(s.totalIncome)}</td><td class="num">${fmt(s.totalTax)}</td></tr>`
            : '<tr><td colspan="9" class="rep-empty">ไม่มีรายการหัก ณ ที่จ่ายในงวดนี้</td></tr>';
    }

    document.getElementById('btnLoadWht')?.addEventListener('click', loadWht);
    document.getElementById('btnExportWhtCsv')?.addEventListener('click', () => {
        const rawM = whtMonthInput.value || curYm;
        const m = encodeURIComponent(rawM);
        const f = encodeURIComponent(whtFormSelect.value || 'ALL');
        downloadExport(`/api/reports/wht/export?month=${m}&form_type=${f}&format=csv`, `wht-${rawM}.csv`);
    });
    document.getElementById('btnExportWhtRdPrep')?.addEventListener('click', () => {
        const rawM = whtMonthInput.value || curYm;
        const m = encodeURIComponent(rawM);
        const f = encodeURIComponent(whtFormSelect.value || 'ALL');
        downloadExport(`/api/reports/wht/export?month=${m}&form_type=${f}&format=rdprep`, `wht-rdprep-${rawM}.txt`);
    });

    // =========================================================================
    // 3. P&L
    // =========================================================================
    async function loadPnl() {
        const from = pnlFromInput?.value || firstOfMonth;
        const to = pnlToInput?.value || todayIso;
        const data = await apiGet(`/api/reports/pnl?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
        if (!data) return;

        const netRev = Number(data.revenue?.netRevenue) || 0;
        const pct = (val) => netRev > 0 ? `${((Number(val) || 0) / netRev * 100).toFixed(1)}%` : '-';

        document.getElementById('pnlKpiGrid').innerHTML = `
            <div class="rep-kpi-card info">
                <div class="rep-kpi-label">รายได้สุทธิ (ก่อน VAT)</div>
                <div class="rep-kpi-value">฿${fmt(netRev)}</div>
                <div class="rep-kpi-note">หักใบลดหนี้ ฿${fmt(data.revenue?.creditNotes)}</div>
            </div>
            <div class="rep-kpi-card warning">
                <div class="rep-kpi-label">ต้นทุนขาย (COGS)</div>
                <div class="rep-kpi-value">฿${fmt(data.cogs)}</div>
                <div class="rep-kpi-note">กำไรขั้นต้น: ฿${fmt(data.grossProfit)} (${data.grossMargin || 0}%)</div>
            </div>
            <div class="rep-kpi-card danger">
                <div class="rep-kpi-label">ค่าใช้จ่ายดำเนินงาน (ก่อน VAT)</div>
                <div class="rep-kpi-value">฿${fmt(data.operatingExpenses?.total)}</div>
                <div class="rep-kpi-note">${(data.operatingExpenses?.categories || []).length} หมวดหมู่</div>
            </div>
            <div class="rep-kpi-card ${data.netProfit >= 0 ? 'success' : 'danger'}">
                <div class="rep-kpi-label">กำไร (ขาดทุน) สุทธิ</div>
                <div class="rep-kpi-value ${data.netProfit >= 0 ? 'positive' : 'negative'}">฿${fmt(data.netProfit)}</div>
                <div class="rep-kpi-note">อัตรากำไรสุทธิ: ${data.netMargin || 0}%</div>
            </div>
        `;

        const cats = data.operatingExpenses?.categories || [];
        const catRows = cats.map(c => `
            <tr>
                <td style="padding-left: 28px; color: #475569;">• ${esc(c.category)} (${c.count} รายการ)</td>
                <td class="num">${fmt(c.amount)}</td>
                <td class="num">${pct(c.amount)}</td>
            </tr>
        `).join('');

        document.getElementById('pnlBody').innerHTML = `
            <tr><td>รายได้จากการขาย (ก่อน VAT)</td><td class="num">${fmt(data.revenue?.grossSales)}</td><td class="num">${pct(data.revenue?.grossSales)}</td></tr>
            <tr><td>บวก: ใบเพิ่มหนี้ (Debit Notes)</td><td class="num">${fmt(data.revenue?.debitNotes)}</td><td class="num">${pct(data.revenue?.debitNotes)}</td></tr>
            <tr><td>หัก: ใบลดหนี้ (Credit Notes)</td><td class="num neg">-${fmt(data.revenue?.creditNotes)}</td><td class="num">${pct(data.revenue?.creditNotes)}</td></tr>
            <tr class="summary-row"><td>รายได้สุทธิ (Net Revenue)</td><td class="num">${fmt(netRev)}</td><td class="num">100.0%</td></tr>
            <tr><td>หัก: ต้นทุนสินค้าขาย (COGS)</td><td class="num neg">-${fmt(data.cogs)}</td><td class="num">${pct(data.cogs)}</td></tr>
            <tr class="summary-row"><td>กำไรขั้นต้น (Gross Profit)</td><td class="num">${fmt(data.grossProfit)}</td><td class="num">${data.grossMargin || 0}%</td></tr>
            <tr><td><strong>ค่าใช้จ่ายดำเนินงานรวม</strong></td><td class="num neg"><strong>-${fmt(data.operatingExpenses?.total)}</strong></td><td class="num">${pct(data.operatingExpenses?.total)}</td></tr>
            ${catRows}
            <tr class="grand-row"><td>กำไร (ขาดทุน) สุทธิ (Net Profit)</td><td class="num">฿${fmt(data.netProfit)}</td><td class="num">${data.netMargin || 0}%</td></tr>
        `;

        const totalExp = Number(data.operatingExpenses?.total) || 0;
        const barsEl = document.getElementById('pnlExpenseBars');
        if (barsEl) {
            if (cats.length === 0) {
                barsEl.innerHTML = '<div class="rep-empty">ไม่มีรายการค่าใช้จ่ายในช่วงเวลานี้</div>';
            } else {
                barsEl.innerHTML = cats.map(c => {
                    const share = totalExp > 0 ? Math.round((c.amount / totalExp) * 100) : 0;
                    return `
                        <div class="rep-bar-row">
                            <div class="rep-bar-meta">
                                <span><strong>${esc(c.category)}</strong> (${c.count})</span>
                                <span>฿${fmt(c.amount)} (${share}%)</span>
                            </div>
                            <div class="rep-bar-track">
                                <div class="rep-bar-fill" style="width: ${Math.max(4, share)}%;"></div>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }
    }
    document.getElementById('btnLoadPnl')?.addEventListener('click', loadPnl);

    // =========================================================================
    // 4. AR / AP AGING
    // =========================================================================
    async function loadAging() {
        const asOf = agingAsOfInput?.value || todayIso;
        const data = await apiGet(`/api/reports/aging?as_of=${encodeURIComponent(asOf)}`);
        if (!data) return;
        const ar = data.ar || { totals: {}, byParty: [] };
        const ap = data.ap || { totals: {}, byParty: [] };

        const arOverdue = (ar.totals.d1_30 || 0) + (ar.totals.d31_60 || 0) + (ar.totals.d61_90 || 0) + (ar.totals.d90_plus || 0);
        const apOverdue = (ap.totals.d1_30 || 0) + (ap.totals.d31_60 || 0) + (ap.totals.d61_90 || 0) + (ap.totals.d90_plus || 0);

        document.getElementById('agingKpiGrid').innerHTML = `
            <div class="rep-kpi-card accent">
                <div class="rep-kpi-label">ลูกหนี้ค้างรับรวม (AR)</div>
                <div class="rep-kpi-value accent">฿${fmt(ar.totals.total)}</div>
                <div class="rep-kpi-note">${ar.totals.count || 0} บิลค้างรับ</div>
            </div>
            <div class="rep-kpi-card danger">
                <div class="rep-kpi-label">ลูกหนี้เกินกำหนดชำระ</div>
                <div class="rep-kpi-value negative">฿${fmt(arOverdue)}</div>
                <div class="rep-kpi-note">เกิน 90 วัน: ฿${fmt(ar.totals.d90_plus)}</div>
            </div>
            <div class="rep-kpi-card info">
                <div class="rep-kpi-label">เจ้าหนี้ค้างจ่ายรวม (AP)</div>
                <div class="rep-kpi-value">฿${fmt(ap.totals.total)}</div>
                <div class="rep-kpi-note">${ap.totals.count || 0} บิลค้างจ่าย</div>
            </div>
            <div class="rep-kpi-card warning">
                <div class="rep-kpi-label">เจ้าหนี้เกินกำหนดจ่าย</div>
                <div class="rep-kpi-value">฿${fmt(apOverdue)}</div>
                <div class="rep-kpi-note">เกิน 90 วัน: ฿${fmt(ap.totals.d90_plus)}</div>
            </div>
        `;

        const renderPartyRows = (list, totals) => {
            if (!list || list.length === 0) return '<tr><td colspan="8" class="rep-empty">ไม่มีรายการค้างชำระ ณ วันที่เลือก</td></tr>';
            const body = list.map(p => `
                <tr>
                    <td><strong>${esc(p.party_name)}</strong></td>
                    <td class="num">${p.count}</td>
                    <td class="num">${fmt(p.current)}</td>
                    <td class="num">${fmt(p.d1_30)}</td>
                    <td class="num ${p.d31_60 > 0 ? 'warn-cell' : ''}">${fmt(p.d31_60)}</td>
                    <td class="num ${p.d61_90 > 0 ? 'warn-cell' : ''}">${fmt(p.d61_90)}</td>
                    <td class="num ${p.d90_plus > 0 ? 'danger-cell' : ''}">${fmt(p.d90_plus)}</td>
                    <td class="num"><strong>${fmt(p.total)}</strong></td>
                </tr>
            `).join('');
            return body + `
                <tr class="summary-row">
                    <td>รวมทั้งหมด</td>
                    <td class="num">${totals.count || 0}</td>
                    <td class="num">${fmt(totals.current)}</td>
                    <td class="num">${fmt(totals.d1_30)}</td>
                    <td class="num">${fmt(totals.d31_60)}</td>
                    <td class="num">${fmt(totals.d61_90)}</td>
                    <td class="num">${fmt(totals.d90_plus)}</td>
                    <td class="num">${fmt(totals.total)}</td>
                </tr>
            `;
        };

        document.getElementById('arAgingBody').innerHTML = renderPartyRows(ar.byParty, ar.totals);
        document.getElementById('apAgingBody').innerHTML = renderPartyRows(ap.byParty, ap.totals);
    }

    document.getElementById('btnLoadAging')?.addEventListener('click', loadAging);
    document.getElementById('btnExportArAging')?.addEventListener('click', () => {
        const asOf = agingAsOfInput.value || todayIso;
        downloadExport(`/api/reports/aging/export?type=ar&as_of=${encodeURIComponent(asOf)}`, `ar-aging-${asOf}.csv`);
    });
    document.getElementById('btnExportApAging')?.addEventListener('click', () => {
        const asOf = agingAsOfInput.value || todayIso;
        downloadExport(`/api/reports/aging/export?type=ap&as_of=${encodeURIComponent(asOf)}`, `ap-aging-${asOf}.csv`);
    });

    // =========================================================================
    // 5. ACCOUNTING PERIOD LOCK
    // =========================================================================
    async function loadPeriods() {
        const data = await apiGet('/api/reports/periods');
        if (!data) return;
        const user = typeof window.getCurrentUser === 'function' ? window.getCurrentUser() : null;
        const isAdmin = user && user.role === 'ADMIN';

        const rows = (data.periods || []).map(p => {
            const isLocked = p.status === 'LOCKED';
            const btnHtml = isLocked
                ? (isAdmin ? `<button type="button" class="rep-btn rep-btn-outline rep-btn-sm btn-unlock-period" data-period="${esc(p.period)}">ปลดล็อก (Admin)</button>` : '<span style="color:#94a3b8;font-size:12px;">เฉพาะ Admin</span>')
                : `<button type="button" class="rep-btn rep-btn-danger rep-btn-sm btn-lock-row" data-period="${esc(p.period)}">ปิดงวด</button>`;
            return `
                <tr>
                    <td><strong>${esc(p.period)}</strong></td>
                    <td><span class="status-pill ${isLocked ? 'locked' : 'open'}">${isLocked ? '🔒 ปิดงวดแล้ว (LOCKED)' : '✓ เปิดอยู่ (OPEN)'}</span></td>
                    <td>${esc(p.locked_by_name || '-')}</td>
                    <td>${esc(p.locked_at || '-')}</td>
                    <td>${esc(p.notes || '-')}</td>
                    <td class="no-print">${btnHtml}</td>
                </tr>
            `;
        }).join('');
        document.getElementById('periodsBody').innerHTML = rows || '<tr><td colspan="6" class="rep-empty">ไม่มีข้อมูลงวดบัญชี</td></tr>';

        document.querySelectorAll('.btn-lock-row').forEach(btn => {
            btn.addEventListener('click', async () => {
                const period = btn.dataset.period;
                const notes = prompt(`ยืนยันปิดงวดบัญชีเดือน ${period}\nหมายเหตุ (เช่น ยื่น ภ.พ.30 เรียบร้อยแล้ว):`, 'ปิดงวดบัญชีหลังยื่นภาษี');
                if (notes === null) return;
                const r = await fetch('/api/reports/periods/lock', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ period, notes })
                });
                const j = await r.json();
                if (!r.ok) return showAlert(j.error || 'ไม่สามารถปิดงวดได้');
                showAlert(j.message || `ปิดงวด ${period} สำเร็จ`, 'success');
                loadPeriods();
                loadedTabs.delete('audit');
            });
        });

        document.querySelectorAll('.btn-unlock-period').forEach(btn => {
            btn.addEventListener('click', async () => {
                const period = btn.dataset.period;
                const reason = prompt(`กรุณาระบุเหตุผลในการปลดล็อกงวดบัญชี ${period} (จะถูกบันทึกใน Audit Log):`);
                if (!reason) return;
                const r = await fetch('/api/reports/periods/unlock', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ period, reason })
                });
                const j = await r.json();
                if (!r.ok) return showAlert(j.error || 'ไม่สามารถปลดล็อกงวดได้');
                showAlert(j.message || `ปลดล็อกงวด ${period} สำเร็จ`, 'success');
                loadPeriods();
                loadedTabs.delete('audit');
            });
        });
    }

    document.getElementById('btnLockPeriod')?.addEventListener('click', async () => {
        const period = lockPeriodInput?.value;
        const notes = document.getElementById('lockNotesInput')?.value || '';
        if (!period) return showAlert('กรุณาเลือกงวดบัญชีที่ต้องการปิด');
        const r = await fetch('/api/reports/periods/lock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ period, notes })
        });
        const j = await r.json();
        if (!r.ok) return showAlert(j.error || 'ไม่สามารถปิดงวดได้');
        showAlert(j.message || `ปิดงวด ${period} สำเร็จ`, 'success');
        loadPeriods();
        loadedTabs.delete('audit');
    });

    // =========================================================================
    // 6. SYSTEM AUDIT LOG
    // =========================================================================
    async function loadAuditLogs() {
        const entityType = auditEntitySelect?.value || 'ALL';
        const search = auditSearchInput?.value || '';
        const data = await apiGet(`/api/reports/audit-logs?limit=150&entity_type=${encodeURIComponent(entityType)}&search=${encodeURIComponent(search)}`);
        if (!data) return;

        const logs = data.logs || [];
        const countEl = document.getElementById('auditCount');
        if (countEl) countEl.textContent = `${data.total || logs.length} รายการ`;

        const rows = logs.map(l => `
            <tr>
                <td>${esc(l.created_at)}</td>
                <td><strong>${esc(l.user_name || '-')}</strong></td>
                <td><span class="status-pill info">${esc(l.user_role || '-')}</span></td>
                <td><span class="status-pill warn">${esc(l.action)}</span></td>
                <td>${esc(l.entity_type)}</td>
                <td>${esc(l.entity_ref || '-')}</td>
                <td style="white-space: normal; max-width: 420px;">${esc(l.summary || '-')}</td>
            </tr>
        `).join('');
        document.getElementById('auditBody').innerHTML = rows || '<tr><td colspan="7" class="rep-empty">ยังไม่มีประวัติการทำงานตามเงื่อนไขที่เลือก</td></tr>';
    }

    document.getElementById('btnLoadAudit')?.addEventListener('click', loadAuditLogs);
    auditEntitySelect?.addEventListener('change', loadAuditLogs);
    auditSearchInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') loadAuditLogs();
    });

    // =========================================================================
    // 7. OPS HEALTH, STOCK CARD & EMAIL QUEUE MONITOR
    // =========================================================================
    document.querySelectorAll('[data-ops-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            const v = btn.dataset.opsView;
            document.querySelectorAll('[data-ops-view]').forEach(b => b.classList.toggle('active', b === btn));
            document.getElementById('opsHealthView').style.display = v === 'health' ? '' : 'none';
            document.getElementById('opsStockCardView').style.display = v === 'stockcard' ? '' : 'none';
            document.getElementById('opsEmailQueueView').style.display = v === 'emailqueue' ? '' : 'none';
            if (v === 'health') loadOpsHealth();
            else if (v === 'stockcard') loadStockCard();
            else if (v === 'emailqueue') loadEmailQueue();
        });
    });

    async function loadOpsHealth() {
        const data = await apiGet('/api/reports/ops-health');
        if (!data) return;

        const backupText = data.backup?.exists
            ? `${data.backup.ageHours} ชม. ที่แล้ว`
            : 'ยังไม่มีไฟล์ Backup';
        const shopee = data.operations?.shopee || {};
        const shopeeNote = shopee.status === 'CONNECTED'
            ? `เหลืออายุ ${shopee.expiresInHours ?? '-'} ชม.`
            : 'ยังไม่เชื่อมต่อ';

        document.getElementById('opsHealthKpiGrid').innerHTML = `
            <div class="rep-kpi-card ${data.database?.connected ? 'success' : 'danger'}">
                <div class="rep-kpi-label">ฐานข้อมูล (${esc(data.database?.engine || '-')})</div>
                <div class="rep-kpi-value ${data.database?.connected ? 'positive' : 'negative'}">${data.database?.connected ? 'ONLINE' : 'OFFLINE'}</div>
                <div class="rep-kpi-note">Latency: ${data.database?.latencyMs ?? '-'} ms · Uptime ${Math.floor((data.uptimeSeconds || 0) / 60)} นาที</div>
            </div>
            <div class="rep-kpi-card ${data.backup?.exists && !data.backup?.stale ? 'success' : 'warning'}">
                <div class="rep-kpi-label">การสำรองข้อมูลล่าสุด (Backup)</div>
                <div class="rep-kpi-value" style="font-size:18px;">${esc(backupText)}</div>
                <div class="rep-kpi-note">${esc(data.backup?.latest || 'รัน scripts/backup-db.js')}</div>
            </div>
            <div class="rep-kpi-card info">
                <div class="rep-kpi-label">หน่วยความจำ &amp; Storage</div>
                <div class="rep-kpi-value">${data.memoryMb?.rss || 0} MB</div>
                <div class="rep-kpi-note">MinIO: ${esc(data.storage?.status || '-')} · Shopee: ${esc(shopeeNote)}</div>
            </div>
            <div class="rep-kpi-card ${(data.operations?.lowStockCount || 0) > 0 || (data.operations?.overdueArCount || 0) > 0 ? 'warning' : 'success'}">
                <div class="rep-kpi-label">เฝ้าระวังสต็อก / ลูกหนี้</div>
                <div class="rep-kpi-value" style="font-size:18px;">สต็อกต่ำ ${data.operations?.lowStockCount || 0} · ค้าง ${data.operations?.overdueArCount || 0}</div>
                <div class="rep-kpi-note">ลูกหนี้เลยกำหนด: ฿${fmt(data.operations?.overdueArTotal)}</div>
            </div>
        `;

        const alertsBox = document.getElementById('opsAlertsBox');
        const items = [];
        if ((data.operations?.lowStockCount || 0) > 0) items.push(`⚠️ มีสินค้าต่ำกว่าจุดสั่งซื้อ ${data.operations.lowStockCount} รายการ`);
        if ((data.operations?.overdueArCount || 0) > 0) items.push(`⚠️ มีลูกหนี้เกินกำหนดชำระ ${data.operations.overdueArCount} ใบ (฿${fmt(data.operations.overdueArTotal)})`);
        if ((data.operations?.emailQueue?.FAILED || 0) > 0) items.push(`⚠️ มีอีเมลในคิวส่งล้มเหลว ${data.operations.emailQueue.FAILED} ฉบับ`);
        if (!data.backup?.exists || data.backup?.stale) items.push('⚠️ ยังไม่มี Backup ล่าสุดภายใน 36 ชม. (แนะนำตั้ง Cron scripts/backup-db.js)');
        if (alertsBox) {
            alertsBox.innerHTML = items.length > 0
                ? items.map(t => `<div style="padding:10px 12px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:13px;">${esc(t)}</div>`).join('')
                : '<div style="padding:12px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:13px;">✓ ไม่พบรายการแจ้งเตือนผิดปกติในระบบ</div>';
        }
    }

    document.getElementById('btnReloadOpsHealth')?.addEventListener('click', loadOpsHealth);
    document.getElementById('btnRunWatchdog')?.addEventListener('click', async () => {
        const res = await fetch('/api/reports/ops-watchdog/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notify: true, force: true })
        });
        const j = await res.json();
        if (!res.ok) return showAlert(j.error || 'ไม่สามารถรัน Watchdog ได้');
        showAlert(`ตรวจ Watchdog สำเร็จ — พบ ${j.alertCount} รายการแจ้งเตือน (ส่ง LINE แล้ว ${j.notifiedCount} รายการ)`, 'success');
        loadOpsHealth();
    });

    async function loadStockCard() {
        const month = stockCardMonthInput?.value || curYm;
        const search = stockCardSearchInput?.value || '';
        const data = await apiGet(`/api/reports/stock-card?month=${encodeURIComponent(month)}&search=${encodeURIComponent(search)}`);
        if (!data) return;
        const s = data.summary || {};

        document.getElementById('stockCardKpiGrid').innerHTML = `
            <div class="rep-kpi-card info"><div class="rep-kpi-label">รายการเคลื่อนไหวทั้งหมด</div><div class="rep-kpi-value">${s.totalMovements || 0}</div></div>
            <div class="rep-kpi-card success"><div class="rep-kpi-label">รับเข้าสต็อกรวม</div><div class="rep-kpi-value positive">+${Number(s.totalInQty || 0).toLocaleString('th-TH')}</div></div>
            <div class="rep-kpi-card warning"><div class="rep-kpi-label">จ่ายออกสต็อกรวม</div><div class="rep-kpi-value negative">-${Number(s.totalOutQty || 0).toLocaleString('th-TH')}</div></div>
            <div class="rep-kpi-card accent"><div class="rep-kpi-label">มูลค่าต้นทุนที่จ่ายออก</div><div class="rep-kpi-value">฿${fmt(s.totalOutCost)}</div></div>
        `;
        const countEl = document.getElementById('stockCardCount');
        if (countEl) countEl.textContent = `${(data.items || []).length} รายการ`;

        const rows = (data.items || []).map(r => {
            const q = Number(r.change_qty) || 0;
            return `
                <tr>
                    <td>${esc(r.created_at)}</td>
                    <td><strong>${esc(r.product_code || '-')}</strong></td>
                    <td>${esc(r.product_name || '-')}</td>
                    <td><span class="status-pill ${q >= 0 ? 'open' : 'warn'}">${esc(r.movement_type)}</span></td>
                    <td class="num ${q < 0 ? 'neg' : ''}">${q >= 0 ? '+' : ''}${q}</td>
                    <td class="num"><strong>${Number(r.balance_after) || 0}</strong></td>
                    <td class="num">${fmt(r.unit_cost)}</td>
                    <td>${esc(r.ref_doc_number || '-')}</td>
                    <td>${esc(r.created_by || '-')}</td>
                </tr>
            `;
        }).join('');
        document.getElementById('stockCardBody').innerHTML = rows || '<tr><td colspan="9" class="rep-empty">ไม่มีความเคลื่อนไหวสต็อกในงวดนี้</td></tr>';
    }

    document.getElementById('btnLoadStockCard')?.addEventListener('click', loadStockCard);
    document.getElementById('btnExportStockCard')?.addEventListener('click', () => {
        const m = encodeURIComponent(stockCardMonthInput?.value || curYm);
        const s = encodeURIComponent(stockCardSearchInput?.value || '');
        window.location.href = `/api/reports/stock-card/export?month=${m}&search=${s}`;
    });

    async function loadEmailQueue() {
        const data = await apiGet('/api/email/queue?limit=80');
        if (!data) return;
        const c = data.counts || {};
        const pLabel = document.getElementById('emailProviderLabel');
        if (pLabel) pLabel.textContent = `ผู้ให้บริการส่งอีเมลปัจจุบัน: ${data.provider || 'UNCONFIGURED'}`;

        document.getElementById('emailQueueKpiGrid').innerHTML = `
            <div class="rep-kpi-card info"><div class="rep-kpi-label">รอส่ง (PENDING)</div><div class="rep-kpi-value">${c.PENDING || 0}</div></div>
            <div class="rep-kpi-card success"><div class="rep-kpi-label">ส่งสำเร็จ (SENT)</div><div class="rep-kpi-value positive">${c.SENT || 0}</div></div>
            <div class="rep-kpi-card danger"><div class="rep-kpi-label">ส่งไม่สำเร็จ (FAILED)</div><div class="rep-kpi-value negative">${c.FAILED || 0}</div></div>
            <div class="rep-kpi-card warning"><div class="rep-kpi-label">ข้ามตาม PDPA Unsubscribe</div><div class="rep-kpi-value">${c.SKIPPED_UNSUBSCRIBED || 0}</div></div>
        `;

        const rows = (data.items || []).map(it => `
            <tr>
                <td>#${it.id}</td>
                <td>${esc(it.campaign_name || '-')}</td>
                <td>${esc(it.to_email)}</td>
                <td>${esc(it.subject)}</td>
                <td><span class="status-pill ${it.status === 'SENT' ? 'open' : (it.status === 'FAILED' ? 'locked' : 'info')}">${esc(it.status)}</span></td>
                <td class="num">${it.attempts}/${it.max_attempts}</td>
                <td>${esc(it.provider || '-')}</td>
                <td style="white-space:normal;max-width:260px;">${esc(it.last_error || it.sent_at || '-')}</td>
            </tr>
        `).join('');
        document.getElementById('emailQueueBody').innerHTML = rows || '<tr><td colspan="8" class="rep-empty">ยังไม่มีรายการในคิวส่งอีเมล</td></tr>';
    }

    document.getElementById('btnReloadEmailQueue')?.addEventListener('click', loadEmailQueue);
    document.getElementById('btnProcessEmailQueue')?.addEventListener('click', async () => {
        const res = await fetch('/api/email/queue/process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ limit: 15 })
        });
        const j = await res.json();
        if (!res.ok) return showAlert(j.error || 'ประมวลผลคิวไม่สำเร็จ');
        showAlert(`ประมวลผลคิวแล้ว ${j.processed} ฉบับ (ส่งสำเร็จ ${j.sent}, ข้าม PDPA ${j.skipped}, ล้มเหลว ${j.failed})`, 'success');
        loadEmailQueue();
    });

    // Initial Tab Load (respect URL hash)
    const initialTab = (window.location.hash || '#vat').replace('#', '');
    activateTab(initialTab, true);
});
