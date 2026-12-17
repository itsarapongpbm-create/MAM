        // State
        let allGiftSets = [];         // Loaded catalog of 61 sets from /api/gift-sets
        let selectedHampers = [];     // Array of { set_id, code, name, theme, image_url, selling_price, cost_price, quantity }
        let currentSourcingItems = []; // Live calculated BOM aggregation
        let fullBOMCache = {};         // Cache of BOM items per hamper id
        let batchOrdersHistory = [];

        window.addEventListener('DOMContentLoaded', async () => {
            initDateDefaults();
            await loadGiftSetsCatalog();
            await generateNextOrderNumber();
            await fetchBatchOrdersHistory();
            renderSelectedHampers();
        });

        function initDateDefaults() {
            const today = new Date();
            const yyyy = today.getFullYear();
            const mm = String(today.getMonth() + 1).padStart(2, '0');
            const dd = String(today.getDate()).padStart(2, '0');
            const todayStr = `${yyyy}-${mm}-${dd}`;

            const dueDate = new Date();
            dueDate.setDate(dueDate.getDate() + 3);
            const dueYyyy = dueDate.getFullYear();
            const dueMm = String(dueDate.getMonth() + 1).padStart(2, '0');
            const dueDd = String(dueDate.getDate()).padStart(2, '0');
            const dueStr = `${dueYyyy}-${dueMm}-${dueDd}`;

            const ordDateInput = document.getElementById('orderDateInput');
            const dueDateInput = document.getElementById('dueDateInput');
            if (ordDateInput && !ordDateInput.value) ordDateInput.value = todayStr;
            if (dueDateInput && !dueDateInput.value) dueDateInput.value = dueStr;
        }

        async function loadGiftSetsCatalog() {
            try {
                const res = await fetch('/api/gift-sets');
                if (!res.ok) throw new Error('ไม่สามารถโหลดข้อมูลชุดกระเช้าได้');
                allGiftSets = await res.json();
            } catch (err) {
                console.error('Error loading gift sets catalog:', err);
            }
        }

        async function generateNextOrderNumber() {
            try {
                const res = await fetch('/api/gift-sets/batch-orders/next-number');
                const data = await res.json();
                if (data.next_number) {
                    const el = document.getElementById('orderNumberInput');
                    if (el) el.value = data.next_number;
                    updateDockDisplay();
                }
            } catch (err) {
                const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                const el = document.getElementById('orderNumberInput');
                if (el) el.value = `ORD-${ymd}-001`;
                updateDockDisplay();
            }
        }

        function switchTab(tab) {
            const tabOrder = document.getElementById('tabOrderContent');
            const tabHistory = document.getElementById('tabHistoryContent');
            const btnOrder = document.getElementById('tabBtnOrder');
            const btnHistory = document.getElementById('tabBtnHistory');

            if (tab === 'history') {
                tabOrder.style.display = 'none';
                tabHistory.style.display = 'block';
                btnOrder.classList.remove('active');
                btnHistory.classList.add('active');
                fetchBatchOrdersHistory();
            } else {
                tabOrder.style.display = 'block';
                tabHistory.style.display = 'none';
                btnOrder.classList.add('active');
                btnHistory.classList.remove('active');
            }
        }

        // ==========================================
        // HAMPER SELECTION & QUANTITY STEPPER
        // ==========================================

        function openHamperPickerModal() {
            document.getElementById('pickerSearchInput').value = '';
            renderPickerGrid(allGiftSets);
            document.getElementById('hamperPickerModal').style.display = 'flex';
        }

        function closeHamperPickerModal() {
            document.getElementById('hamperPickerModal').style.display = 'none';
        }

        function filterPickerHampers() {
            const q = (document.getElementById('pickerSearchInput')?.value || '').toLowerCase().trim();
            if (!q) {
                renderPickerGrid(allGiftSets);
                return;
            }
            const filtered = allGiftSets.filter(s =>
                (s.code && s.code.toLowerCase().includes(q)) ||
                (s.name && s.name.toLowerCase().includes(q)) ||
                (s.theme && s.theme.toLowerCase().includes(q))
            );
            renderPickerGrid(filtered);
        }

        function renderPickerGrid(sets) {
            const grid = document.getElementById('pickerGrid');
            if (!grid) return;

            if (sets.length === 0) {
                grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 30px; color: #94a3b8;">ไม่พบชุดกระเช้าที่ตรงกับคำค้นหา</div>`;
                return;
            }

            grid.innerHTML = sets.map(s => {
                const img = s.image_url || '/assets/images/default-hamper.png';
                const price = Number(s.selling_price) || 0;
                const isSelected = selectedHampers.some(h => h.set_id === s.id);
                return `
                    <div class="picker-card" onclick="addHamperToOrder(${s.id})" style="${isSelected ? 'border-color: #7D0A0A; background: #fff5f5;' : ''}">
                        <img src="${img}" class="picker-thumb" alt="${escapeHtml(s.name)}" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                            <span style="font-family: monospace; font-weight: 800; color: #7D0A0A; font-size: 13px;">${escapeHtml(s.code)}</span>
                            <span class="corp-badge corp-badge-slate">${escapeHtml(s.theme || 'มาตรฐาน')}</span>
                        </div>
                        <div style="font-size: 13px; font-weight: 700; color: #0f172a; line-height: 1.3;">${escapeHtml(s.name)}</div>
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: auto; padding-top: 6px; border-top: 1px dashed #e2e8f0;">
                            <span style="font-weight: 800; font-family: monospace; font-size: 14px; color: #0f172a;">฿ ${price.toLocaleString('th-TH')}</span>
                            <span style="font-size: 11.5px; font-weight: 600; color: ${isSelected ? '#7D0A0A' : '#0284c7'};">
                                ${isSelected ? '✓ เลือกแล้ว (+1)' : 'เลือกชุดนี้'}
                            </span>
                        </div>
                    </div>
                `;
            }).join('');
        }

        async function addHamperToOrder(setId) {
            const set = allGiftSets.find(s => s.id === setId);
            if (!set) return;

            const existing = selectedHampers.find(h => h.set_id === setId);
            if (existing) {
                existing.quantity += 1;
            } else {
                selectedHampers.push({
                    set_id: set.id,
                    code: set.code,
                    name: set.name,
                    theme: set.theme || 'มาตรฐาน',
                    image_url: set.image_url || '/assets/images/default-hamper.png',
                    selling_price: Number(set.selling_price) || 0,
                    cost_price: Number(set.cost_price) || 0,
                    quantity: 1
                });
            }

            renderSelectedHampers();
            await recalculateSourcing();
            closeHamperPickerModal();
        }

        function removeHamperFromOrder(index) {
            selectedHampers.splice(index, 1);
            renderSelectedHampers();
            recalculateSourcing();
        }

        function updateHamperQty(index, newQty) {
            const qty = Math.max(1, parseInt(newQty, 10) || 1);
            if (selectedHampers[index]) {
                selectedHampers[index].quantity = qty;
            }
            renderSelectedHampers();
            recalculateSourcing();
        }

        function stepHamperQty(index, delta) {
            if (!selectedHampers[index]) return;
            const current = selectedHampers[index].quantity || 1;
            const next = Math.max(1, current + delta);
            updateHamperQty(index, next);
        }

        function renderSelectedHampers() {
            const tbody = document.getElementById('selectedHampersTbody');
            const tfoot = document.getElementById('selectedHampersTfoot');
            if (!tbody) return;

            if (selectedHampers.length === 0) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="6" style="text-align: center; padding: 28px; color: #94a3b8;">
                            ยังไม่มีชุดกระเช้าในออเดอร์นี้ กดปุ่ม <strong>"เพิ่มชุดกระเช้า"</strong> ด้านขวาบนเพื่อเลือก
                        </td>
                    </tr>
                `;
                if (tfoot) tfoot.style.display = 'none';
                updateDockDisplay();
                return;
            }

            let totalQty = 0;
            let totalSales = 0;

            tbody.innerHTML = selectedHampers.map((h, idx) => {
                const subtotal = h.selling_price * h.quantity;
                totalQty += h.quantity;
                totalSales += subtotal;

                return `
                    <tr>
                        <td style="text-align: center; color: #94a3b8; font-weight: 500; font-size: 12px;">${idx + 1}</td>
                        <td>
                            <div class="doc-item-cell">
                                <img src="${h.image_url}" class="doc-item-thumb" alt="${escapeHtml(h.name)}" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                                <div style="min-width: 0;">
                                    <div class="doc-item-title">${escapeHtml(h.name)}</div>
                                    <div class="doc-item-meta">${escapeHtml(h.code)} &middot; ${escapeHtml(h.theme)}</div>
                                </div>
                            </div>
                        </td>
                        <td class="doc-num" style="color: #475569;">
                            ${h.selling_price.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </td>
                        <td style="text-align: center;">
                            <div class="stepper-wrap">
                                <button type="button" class="stepper-btn" onclick="stepHamperQty(${idx}, -1)">&minus;</button>
                                <input type="number" class="stepper-input" min="1" value="${h.quantity}" onchange="updateHamperQty(${idx}, this.value)">
                                <button type="button" class="stepper-btn" onclick="stepHamperQty(${idx}, 1)">&plus;</button>
                            </div>
                        </td>
                        <td class="doc-num" style="color: #0f172a; font-weight: 600;">
                            ${subtotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </td>
                        <td style="text-align: center;">
                            <button type="button" class="doc-remove-btn" onclick="removeHamperFromOrder(${idx})" title="ลบรายการนี้">
                                <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');

            if (tfoot) {
                tfoot.style.display = 'table-footer-group';
                document.getElementById('orderHampersTotalQty').textContent = `${totalQty} ชุด`;
                document.getElementById('orderHampersTotalSales').textContent = `฿ ${totalSales.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`;
            }

            updateDockDisplay();
        }

        // ==========================================
        // SOURCING & BOM AGGREGATION ENGINE
        // ==========================================

        async function recalculateSourcing() {
            if (selectedHampers.length === 0) {
                currentSourcingItems = [];
                renderSourcingTable();
                updateMetricBanner({
                    total_hampers: 0,
                    distinct_hampers: 0,
                    total_pieces: 0,
                    distinct_skus: 0,
                    shortage_items: 0,
                    shortage_pieces: 0,
                    shortage_budget: 0
                });
                return;
            }

            try {
                // Call calculate-sourcing API
                const payload = {
                    hampers: selectedHampers.map(h => ({
                        gift_set_id: h.set_id,
                        quantity: h.quantity
                    }))
                };

                const res = await fetch('/api/gift-sets/batch-orders/calculate-sourcing', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!res.ok) throw new Error('เกิดข้อผิดพลาดในการคำนวณวัตถุดิบ');
                const data = await res.json();

                currentSourcingItems = data.sourcing_items || [];
                renderSourcingTable();

                const hSum = data.hampers_summary || {};
                const sSum = data.sourcing_summary || {};

                updateMetricBanner({
                    total_hampers: hSum.total_hampers || 0,
                    distinct_hampers: selectedHampers.length,
                    total_pieces: sSum.total_pieces_required || 0,
                    distinct_skus: sSum.total_distinct_items || 0,
                    shortage_items: sSum.shortage_items_count || 0,
                    shortage_pieces: sSum.total_shortage_pieces || 0,
                    shortage_budget: sSum.total_shortage_budget || 0
                });
            } catch (err) {
                console.error('Error recalculating sourcing:', err);
            }
        }

        function updateMetricBanner(stats) {
            document.getElementById('metricTotalHampers').textContent = `${stats.total_hampers} ชุด`;
            document.getElementById('metricDistinctHampers').textContent = `${stats.distinct_hampers} แบบกระเช้า`;
            document.getElementById('metricTotalPieces').textContent = `${stats.total_pieces.toLocaleString('th-TH')} ชิ้น`;
            document.getElementById('metricDistinctSKUs').textContent = `${stats.distinct_skus} รายการ SKU`;
            document.getElementById('metricShortageItems').textContent = `${stats.shortage_items} รายการ`;
            document.getElementById('metricShortagePieces').textContent = `ขาด ${stats.shortage_pieces.toLocaleString('th-TH')} ชิ้น`;
            document.getElementById('metricShortageBudget').textContent = `฿ ${stats.shortage_budget.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`;

            updateDockDisplay(stats);
        }

        function updateDockDisplay(stats) {
            const ordNo = document.getElementById('orderNumberInput')?.value || '-';
            const dockOrd = document.getElementById('dockOrderNumber');
            if (dockOrd) dockOrd.textContent = ordNo;

            const totalHampers = selectedHampers.reduce((acc, h) => acc + (h.quantity || 0), 0);
            const dockHampers = document.getElementById('dockHamperCount');
            if (dockHampers) dockHampers.textContent = `${totalHampers} ชุด (${selectedHampers.length} แบบ)`;

            const shortageCount = currentSourcingItems.filter(it => it.is_shortage).length;
            const dockShortage = document.getElementById('dockShortageCount');
            if (dockShortage) dockShortage.textContent = `${shortageCount} รายการ`;
        }

        function renderSourcingTable() {
            const tbody = document.getElementById('sourcingTbody');
            const tfoot = document.getElementById('sourcingTfoot');
            if (!tbody) return;

            if (currentSourcingItems.length === 0) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" style="text-align: center; padding: 32px; color: #94a3b8;">
                            เมื่อเพิ่มชุดกระเช้าด้านบนแล้ว ระบบจะรวมรายการวัตถุดิบและยอดที่ต้องซื้อให้อัตโนมัติ
                        </td>
                    </tr>
                `;
                if (tfoot) tfoot.style.display = 'none';
                return;
            }

            const filterOnlyShortage = document.getElementById('filterShortageOnly')?.checked || false;
            let displayItems = currentSourcingItems;
            if (filterOnlyShortage) {
                displayItems = displayItems.filter(it => it.is_shortage);
            }

            if (displayItems.length === 0) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" style="text-align: center; padding: 28px; color: #15803d; font-weight: 600;">
                            วัตถุดิบทุกรายการมีสต็อกในคลังเพียงพอทั้งหมด ไม่มีรายการที่ต้องซื้อเพิ่ม
                        </td>
                    </tr>
                `;
                if (tfoot) tfoot.style.display = 'none';
                return;
            }

            let totalReqPieces = 0;
            let totalShortagePieces = 0;
            let totalShortageBudget = 0;

            const isPackagingItem = (it) => {
                const code = String(it.product_code || '').toUpperCase();
                const cat = String(it.category || '');
                return code.startsWith('BAG-') || code.startsWith('PRM-') || cat.includes('กระเป๋า') || cat.includes('กระเช้า') || cat.includes('โบว์') || cat.includes('พรีเมียม');
            };

            const pkgItems = displayItems.filter(isPackagingItem);
            const foodItems = displayItems.filter(it => !isPackagingItem(it));
            const useGroups = pkgItems.length > 0 && foodItems.length > 0;

            let seq = 0;
            const renderSourcingRow = (it) => {
                seq += 1;
                totalReqPieces += it.total_required_qty;
                totalShortagePieces += it.shortage_qty;
                totalShortageBudget += it.shortage_budget;

                const isShort = it.is_shortage;
                const remainAfter = it.current_stock - it.total_required_qty;
                const statusIndicator = isShort
                    ? `<span class="doc-status-inline doc-status-short" title="ขาดอีก ${it.shortage_qty} ${escapeHtml(it.unit)}"><span class="doc-status-dot"></span>ซื้อเพิ่ม ${it.shortage_qty} ${escapeHtml(it.unit)}</span>`
                    : `<span class="doc-status-inline doc-status-ok" title="สต็อกเพียงพอ (คงเหลือหลังหยิบ ${remainAfter} ${escapeHtml(it.unit)})"><span class="doc-status-dot"></span>พอใช้</span>`;

                const hampersTags = (it.hampers_used_in || []).map(hu =>
                    `<span class="doc-hamper-tag">${escapeHtml(hu.hamper_code)} &times;${hu.total_required}</span>`
                ).join('');

                return `
                    <tr>
                        <td style="text-align: center; color: #94a3b8; font-weight: 500; font-size: 12px;">${seq}</td>
                        <td>
                            <div class="doc-item-cell">
                                <img src="${it.image_url}" class="doc-item-thumb" alt="${escapeHtml(it.item_name)}" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                                <div style="min-width: 0;">
                                    <div class="doc-item-title">${escapeHtml(it.item_name)}</div>
                                    <div class="doc-item-meta">${escapeHtml(it.product_code)}</div>
                                </div>
                            </div>
                        </td>
                        <td>${hampersTags}</td>
                        <td style="text-align: center; white-space: nowrap;">
                            <strong style="color: #0f172a; font-family: 'Inter', monospace; font-weight: 600;">${it.total_required_qty}</strong>
                            <span style="font-size: 11.5px; color: #64748b;">${escapeHtml(it.unit)}</span>
                        </td>
                        <td style="text-align: center; font-family: 'Inter', monospace; font-size: 12.5px; color: #64748b;">
                            ${it.current_stock}
                        </td>
                        <td style="text-align: center;">${statusIndicator}</td>
                        <td class="doc-num" style="color: #64748b;">
                            ${it.unit_cost.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td class="doc-num" style="font-weight: ${isShort ? '600' : '400'}; color: ${isShort ? '#0f172a' : '#cbd5e1'};">
                            ${it.shortage_budget.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                    </tr>
                `;
            };

            if (useGroups) {
                tbody.innerHTML = `
                    <tr class="doc-group-row"><td colspan="8">บรรจุภัณฑ์และการตกแต่ง &middot; ${pkgItems.length} รายการ</td></tr>
                    ${pkgItems.map(renderSourcingRow).join('')}
                    <tr class="doc-group-row"><td colspan="8">สินค้าและของทานเล่น &middot; ${foodItems.length} รายการ</td></tr>
                    ${foodItems.map(renderSourcingRow).join('')}
                `;
            } else {
                tbody.innerHTML = displayItems.map(renderSourcingRow).join('');
            }

            if (tfoot) {
                tfoot.style.display = 'table-footer-group';
                document.getElementById('sourcingTotalItemsLabel').textContent = `รวมแสดง ${displayItems.length} รายการ`;
                document.getElementById('sourcingTotalPiecesReq').textContent = `${totalReqPieces.toLocaleString('th-TH')} ชิ้น`;
                document.getElementById('sourcingTotalShortagePieces').textContent = `${totalShortagePieces.toLocaleString('th-TH')} ชิ้น`;
                document.getElementById('sourcingTotalShortageBudget').textContent = `฿ ${totalShortageBudget.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`;
            }
        }

        // ==========================================
        // SAVE BATCH ORDER & ASSEMBLE
        // ==========================================

        async function saveBatchOrder() {
            if (selectedHampers.length === 0) {
                alert('กรุณาเลือกชุดกระเช้าในออเดอร์อย่างน้อย 1 รายการ');
                return;
            }

            const orderNo = (document.getElementById('orderNumberInput')?.value || '').trim();
            const customerName = (document.getElementById('customerNameInput')?.value || '').trim() || 'ลูกค้าทั่วไป';
            const eventName = (document.getElementById('eventNameInput')?.value || '').trim() || 'เทศกาลปีใหม่ 2026';
            const orderDate = document.getElementById('orderDateInput')?.value || '';
            const dueDate = document.getElementById('dueDateInput')?.value || '';
            const status = document.getElementById('orderStatusSelect')?.value || 'PENDING';
            const remarks = document.getElementById('orderRemarksInput')?.value || '';
            const existingId = document.getElementById('currentOrderId')?.value || null;

            const totalHampers = selectedHampers.reduce((acc, h) => acc + (h.quantity || 0), 0);
            const totalSales = selectedHampers.reduce((acc, h) => acc + (h.selling_price * h.quantity), 0);
            const totalCost = currentSourcingItems.reduce((acc, it) => acc + (it.total_required_qty * it.unit_cost), 0);

            const payload = {
                order_number: orderNo,
                customer_name: customerName,
                event_name: eventName,
                order_date: orderDate,
                due_date: dueDate,
                status: status,
                total_hampers: totalHampers,
                total_sales: totalSales,
                total_cost: totalCost,
                items: selectedHampers,
                sourcing: currentSourcingItems,
                remarks: remarks
            };

            const btnSave = document.getElementById('btnSaveOrder');
            if (btnSave) btnSave.disabled = true;

            try {
                let res;
                if (existingId) {
                    res = await fetch(`/api/gift-sets/batch-orders/${existingId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                } else {
                    res = await fetch('/api/gift-sets/batch-orders', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                }

                if (!res.ok) {
                    const errData = await res.json();
                    throw new Error(errData.error || 'บันทึกไม่สำเร็จ');
                }

                const result = await res.json();
                if (result.id) document.getElementById('currentOrderId').value = result.id;
                if (result.order_number) document.getElementById('orderNumberInput').value = result.order_number;

                document.getElementById('activeOrderBadge').className = 'corp-badge corp-badge-green';
                document.getElementById('activeOrderBadge').textContent = 'บันทึกแล้ว (SAVED)';

                if (typeof window.showToast === 'function') {
                    window.showToast({
                        type: 'success',
                        title: 'บันทึกใบออเดอร์สำเร็จ',
                        message: `บันทึกใบออเดอร์ [${result.order_number || orderNo}] เรียบร้อยแล้ว`,
                        duration: 3500
                    });
                } else {
                    alert(`บันทึกใบออเดอร์ [${result.order_number || orderNo}] สำเร็จ!`);
                }

                await fetchBatchOrdersHistory();
            } catch (err) {
                alert(`เกิดข้อผิดพลาด: ${err.message}`);
            } finally {
                if (btnSave) btnSave.disabled = false;
            }
        }

        async function confirmBatchAssemble() {
            const currentId = document.getElementById('currentOrderId')?.value;
            if (!currentId) {
                alert('กรุณากด "บันทึกใบออเดอร์" ก่อนทำการสั่งประกอบและตัดสต็อก');
                return;
            }

            const totalHampers = selectedHampers.reduce((acc, h) => acc + (h.quantity || 0), 0);
            const totalSKUs = currentSourcingItems.length;

            const confirmMsg = `ยืนยันการสั่งประกอบกระเช้าทั้งหมดตามใบออเดอร์นี้หรือไม่?\n\n` +
                `• ยอดรวมกระเช้าที่จะรับเข้าสต็อก: ${totalHampers} ชุด (${selectedHampers.length} แบบ)\n` +
                `• วัตถุดิบที่จะถูกตัดสต็อกจริง: ${totalSKUs} รายการ\n\n` +
                `*หมายเหตุ: เมื่อกดสั่งประกอบแล้ว ระบบจะบันทึกประวัติการเบิก-รับสินค้า และไม่สามารถแก้ไขได้อีก`;

            if (!confirm(confirmMsg)) return;

            const btnAssemble = document.getElementById('btnAssembleBatch');
            if (btnAssemble) btnAssemble.disabled = true;

            try {
                const res = await fetch(`/api/gift-sets/batch-orders/${currentId}/assemble`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });

                if (!res.ok) {
                    const err = await res.json();
                    throw new Error(err.error || 'การสั่งประกอบไม่สำเร็จ');
                }

                const data = await res.json();
                document.getElementById('orderStatusSelect').value = 'ASSEMBLED';
                document.getElementById('activeOrderBadge').className = 'corp-badge corp-badge-green';
                document.getElementById('activeOrderBadge').textContent = 'ประกอบแล้ว (ASSEMBLED)';

                if (typeof window.showToast === 'function') {
                    window.showToast({
                        type: 'success',
                        title: 'ประกอบและตัดสต็อกสำเร็จ',
                        message: data.message,
                        duration: 4500
                    });
                } else {
                    alert(data.message);
                }

                await fetchBatchOrdersHistory();
            } catch (err) {
                alert(`เกิดข้อผิดพลาด: ${err.message}`);
            } finally {
                if (btnAssemble) btnAssemble.disabled = false;
            }
        }

        function resetOrderForm() {
            document.getElementById('currentOrderId').value = '';
            document.getElementById('customerNameInput').value = '';
            document.getElementById('eventNameInput').value = '';
            document.getElementById('orderRemarksInput').value = '';
            document.getElementById('orderStatusSelect').value = 'PENDING';
            document.getElementById('activeOrderBadge').className = 'corp-badge corp-badge-blue';
            document.getElementById('activeOrderBadge').textContent = 'แบบร่างใหม่ (NEW)';
            selectedHampers = [];
            currentSourcingItems = [];
            initDateDefaults();
            generateNextOrderNumber();
            renderSelectedHampers();
            renderSourcingTable();
            switchTab('order');
        }

        // ==========================================
        // BATCH ORDER HISTORY
        // ==========================================

        async function fetchBatchOrdersHistory() {
            try {
                const res = await fetch('/api/gift-sets/batch-orders');
                if (!res.ok) throw new Error('โหลดประวัติไม่สำเร็จ');
                batchOrdersHistory = await res.json();

                const badge = document.getElementById('historyCountBadge');
                if (badge) badge.textContent = batchOrdersHistory.length;

                renderHistoryTable();
            } catch (err) {
                console.error('Error fetching batch orders:', err);
            }
        }

        function renderHistoryTable() {
            const tbody = document.getElementById('historyTbody');
            if (!tbody) return;

            if (batchOrdersHistory.length === 0) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" style="text-align: center; padding: 30px; color: #94a3b8;">
                            ยังไม่มีประวัติใบออเดอร์ในระบบ
                        </td>
                    </tr>
                `;
                return;
            }

            tbody.innerHTML = batchOrdersHistory.map((ord, idx) => {
                const hampersSummary = (ord.items || []).map(h => `${escapeHtml(h.code)} (&times;${h.quantity})`).join(', ');
                const statusBadge = ord.status === 'ASSEMBLED'
                    ? `<span class="corp-badge corp-badge-green">ประกอบแล้ว</span>`
                    : ord.status === 'CONFIRMED'
                    ? `<span class="corp-badge corp-badge-blue">ยืนยันแล้ว</span>`
                    : `<span class="corp-badge corp-badge-slate">${escapeHtml(ord.status || 'PENDING')}</span>`;

                return `
                    <tr>
                        <td style="text-align: center; color: #64748b; font-weight: 600;">${idx + 1}</td>
                        <td style="font-family: monospace; font-weight: 800; color: #7D0A0A; font-size: 13px;">
                            ${escapeHtml(ord.order_number)}
                        </td>
                        <td style="font-size: 12px; color: #334155;">
                            <div>${escapeHtml(ord.order_date || '-')}</div>
                            <div style="font-size: 11px; color: #64748b;">ส่ง: ${escapeHtml(ord.due_date || '-')}</div>
                        </td>
                        <td>
                            <div style="font-weight: 700; color: #0f172a; font-size: 13px;">${escapeHtml(ord.customer_name || '-')}</div>
                            <div style="font-size: 11px; color: #64748b; margin-top: 1px;">${escapeHtml(ord.event_name || '')}</div>
                        </td>
                        <td style="font-size: 12px; color: #334155;">
                            <div style="font-weight: 700;">${ord.total_hampers || 0} ชุด</div>
                            <div style="font-size: 11px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 220px;">
                                ${hampersSummary || '-'}
                            </div>
                        </td>
                        <td style="text-align: right; font-family: monospace; font-weight: 700; color: #0f172a; font-size: 13px;">
                            ฿ ${(Number(ord.total_sales) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </td>
                        <td style="text-align: center;">${statusBadge}</td>
                        <td style="text-align: center;">
                            <div style="display: flex; gap: 4px; justify-content: center;">
                                <button type="button" onclick="loadOrderToWorkspace(${ord.id})" title="เปิดดู/แก้ไขในหน้าทำงาน" style="padding: 4px 8px; font-size: 11.5px; border-radius: 5px; border: 1px solid #cbd5e1; background: #fff; color: #0284c7; cursor: pointer; font-weight: 600;">
                                    เปิดดู
                                </button>
                                <button type="button" onclick="printOrderSlipById(${ord.id})" title="พิมพ์ใบรวมซื้อของ" style="padding: 4px 8px; font-size: 11.5px; border-radius: 5px; border: 1px solid #cbd5e1; background: #fff; color: #15803d; cursor: pointer; font-weight: 600;">
                                    พิมพ์
                                </button>
                                <button type="button" onclick="deleteBatchOrder(${ord.id})" title="ลบออเดอร์นี้" style="padding: 4px 6px; font-size: 11.5px; border-radius: 5px; border: 1px solid #fecaca; background: #fff; color: #dc2626; cursor: pointer;">
                                    &times;
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        async function loadOrderToWorkspace(orderId) {
            try {
                const res = await fetch(`/api/gift-sets/batch-orders/${orderId}`);
                if (!res.ok) throw new Error('ไม่พบข้อมูลออเดอร์นี้');
                const ord = await res.json();

                document.getElementById('currentOrderId').value = ord.id;
                document.getElementById('orderNumberInput').value = ord.order_number;
                document.getElementById('customerNameInput').value = ord.customer_name || '';
                document.getElementById('eventNameInput').value = ord.event_name || '';
                document.getElementById('orderDateInput').value = ord.order_date || '';
                document.getElementById('dueDateInput').value = ord.due_date || '';
                document.getElementById('orderStatusSelect').value = ord.status || 'PENDING';
                document.getElementById('orderRemarksInput').value = ord.remarks || '';

                selectedHampers = (ord.items || []).map(h => ({
                    set_id: h.set_id || h.id || h.gift_set_id,
                    code: h.code,
                    name: h.name,
                    theme: h.theme || 'มาตรฐาน',
                    image_url: h.image_url || '/assets/images/default-hamper.png',
                    selling_price: Number(h.selling_price) || 0,
                    cost_price: Number(h.cost_price) || 0,
                    quantity: Number(h.quantity) || 1
                }));

                currentSourcingItems = ord.sourcing || [];

                document.getElementById('activeOrderBadge').className = ord.status === 'ASSEMBLED' ? 'corp-badge corp-badge-green' : 'corp-badge corp-badge-slate';
                document.getElementById('activeOrderBadge').textContent = `โหลดออเดอร์ [${ord.order_number}]`;

                renderSelectedHampers();
                renderSourcingTable();
                await recalculateSourcing();
                switchTab('order');
            } catch (err) {
                alert(`เกิดข้อผิดพลาด: ${err.message}`);
            }
        }

        async function deleteBatchOrder(orderId) {
            if (!confirm('ยืนยันการลบใบออเดอร์นี้ออกจากระบบ?')) return;
            try {
                const res = await fetch(`/api/gift-sets/batch-orders/${orderId}`, { method: 'DELETE' });
                if (!res.ok) throw new Error('ลบไม่สำเร็จ');
                if (typeof window.showToast === 'function') {
                    window.showToast({ type: 'success', title: 'ลบเรียบร้อยแล้ว', message: 'ลบใบออเดอร์สำเร็จ' });
                }
                await fetchBatchOrdersHistory();
            } catch (err) {
                alert(err.message);
            }
        }

        async function printOrderSlipById(orderId) {
            const ord = batchOrdersHistory.find(o => o.id === orderId);
            if (!ord) return;
            printConsolidatedSlipInternal(ord.order_number, ord.customer_name, ord.event_name, ord.order_date, ord.due_date, ord.items || [], ord.sourcing || []);
        }

        // ==========================================
        // CORPORATE A4 SOURCING SLIP PRINTING
        // ==========================================

        function printConsolidatedSlip() {
            if (currentSourcingItems.length === 0) {
                alert('ยังไม่มีรายการวัตถุดิบ กรุณาเลือกกระเช้าก่อนพิมพ์');
                return;
            }

            const orderNo = document.getElementById('orderNumberInput')?.value || 'ORD-PREVIEW';
            const customerName = document.getElementById('customerNameInput')?.value || 'ลูกค้าทั่วไป';
            const eventName = document.getElementById('eventNameInput')?.value || 'เทศกาลปีใหม่ 2026';
            const orderDate = document.getElementById('orderDateInput')?.value || '';
            const dueDate = document.getElementById('dueDateInput')?.value || '';

            printConsolidatedSlipInternal(orderNo, customerName, eventName, orderDate, dueDate, selectedHampers, currentSourcingItems);
        }

        function printConsolidatedSlipInternal(orderNo, customerName, eventName, orderDate, dueDate, hampers, sourcing) {
            const printWin = window.open('', '_blank', 'width=940,height=1000');
            const nowStr = new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });

            const totalHampersCount = hampers.reduce((acc, h) => acc + (h.quantity || 0), 0);
            const hampersListSummary = hampers.map(h => `${escapeHtml(h.code)} ${escapeHtml(h.name)} (${h.quantity} ชุด)`).join(' &nbsp;&middot;&nbsp; ');

            let totalReqPieces = 0;
            let totalShortagePieces = 0;
            let totalRefBudget = 0;

            const isPackagingItem = (it) => {
                const code = String(it.product_code || '').toUpperCase();
                const cat = String(it.category || '');
                return code.startsWith('BAG-') || code.startsWith('PRM-') || cat.includes('กระเป๋า') || cat.includes('กระเช้า') || cat.includes('โบว์') || cat.includes('พรีเมียม');
            };

            const pkgItems = sourcing.filter(isPackagingItem);
            const foodItems = sourcing.filter(it => !isPackagingItem(it));
            const useGroups = pkgItems.length > 0 && foodItems.length > 0;

            let seq = 0;
            const renderPrintRow = (it) => {
                seq += 1;
                totalReqPieces += (it.total_required_qty || 0);
                totalShortagePieces += (it.shortage_qty || 0);
                const lineBudget = (it.shortage_qty || 0) * (it.unit_cost || 0);
                totalRefBudget += lineBudget;
                const costSub = (it.shortage_qty || 0) > 1
                    ? `<div style="font-size: 8.5px; color: #94a3b8;">@${(it.unit_cost || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>`
                    : '';

                const shortageHtml = it.is_shortage
                    ? `<strong style="color: #7D0A0A; font-family: 'Inter', monospace; font-size: 11px;">${it.shortage_qty}</strong> <span style="font-size: 9.5px; color: #7D0A0A;">${escapeHtml(it.unit)}</span>`
                    : `<span style="color: #15803d; font-size: 9.5px; font-weight: 600;">พอใช้</span>`;

                const hampersTag = (it.hampers_used_in || []).map(hu => `${hu.hamper_code} ×${hu.total_required}`).join(', ');
                const metaParts = [it.product_code || ''].filter(Boolean);
                if (hampersTag) metaParts.push(hampersTag);

                return `
                    <tr>
                        <td style="text-align: center;">
                            <span class="chk-box"></span>
                        </td>
                        <td style="text-align: center; color: #94a3b8; font-size: 10px; font-family: 'Inter', monospace;">${seq}</td>
                        <td>
                            <div class="item-flex">
                                <img src="${it.image_url || '/assets/images/default-hamper.png'}" alt="${escapeHtml(it.item_name)}" class="item-img" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                                <div style="min-width: 0;">
                                    <div class="item-name">${escapeHtml(it.item_name)}</div>
                                    <div class="item-meta">${escapeHtml(metaParts.join(' · '))}</div>
                                </div>
                            </div>
                        </td>
                        <td style="text-align: center; white-space: nowrap;">
                            <strong style="font-family: 'Inter', monospace; font-size: 11px; color: #0f172a;">${it.total_required_qty}</strong>
                            <span style="font-size: 9.5px; color: #64748b;">${escapeHtml(it.unit)}</span>
                        </td>
                        <td style="text-align: center; color: #64748b; font-family: 'Inter', monospace; font-size: 10.5px;">
                            ${it.current_stock || 0}
                        </td>
                        <td style="text-align: center; white-space: nowrap;">
                            ${shortageHtml}
                        </td>
                        <td style="text-align: right; color: #475569; font-family: 'Inter', monospace; font-size: 10.5px; white-space: nowrap;">
                            ${lineBudget.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            ${costSub}
                        </td>
                        <td style="padding-left: 10px;">
                            <div class="write-line"></div>
                        </td>
                    </tr>
                `;
            };

            const rowsHtml = useGroups
                ? `
                    <tr class="group-row"><td colspan="8">บรรจุภัณฑ์และการตกแต่ง &middot; ${pkgItems.length} รายการ</td></tr>
                    ${pkgItems.map(renderPrintRow).join('')}
                    <tr class="group-row"><td colspan="8">สินค้าและของทานเล่น &middot; ${foodItems.length} รายการ</td></tr>
                    ${foodItems.map(renderPrintRow).join('')}
                `
                : sourcing.map(renderPrintRow).join('');

            const html = `
                <!DOCTYPE html>
                <html lang="th">
                <head>
                    <meta charset="UTF-8">
                    <title>ใบรวมซื้อและหยิบวัตถุดิบ - ${escapeHtml(orderNo)}</title>
                    <link rel="preconnect" href="https://fonts.googleapis.com">
                    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
                    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Prompt:wght@300;400;500;600;700&display=swap" rel="stylesheet">
                    <style>
                        @page {
                            size: A4 portrait;
                            margin: 10mm 10mm 10mm 10mm;
                        }
                        * {
                            box-sizing: border-box;
                            -webkit-print-color-adjust: exact;
                            print-color-adjust: exact;
                        }
                        html, body {
                            margin: 0;
                            padding: 0;
                            background: #e2e8f0;
                            color: #0f172a;
                            font-family: 'Prompt', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
                            font-size: 10.5px;
                            line-height: 1.35;
                            -webkit-font-smoothing: antialiased;
                        }
                        .page-container {
                            width: 210mm;
                            min-height: 297mm;
                            margin: 18px auto 76px auto;
                            padding: 12mm 13mm;
                            background: #ffffff;
                            box-shadow: 0 6px 24px rgba(15, 23, 42, 0.14);
                            border-radius: 4px;
                        }
                        .header-row {
                            display: flex;
                            justify-content: space-between;
                            align-items: flex-end;
                            border-bottom: 2px solid #7D0A0A;
                            padding-bottom: 8px;
                            margin-bottom: 10px;
                        }
                        .brand-title {
                            font-size: 14px;
                            font-weight: 700;
                            color: #0f172a;
                            margin: 0;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        }
                        .brand-sub {
                            font-size: 9px;
                            color: #64748b;
                            margin-top: 2px;
                            letter-spacing: 0.3px;
                        }
                        .doc-title {
                            font-size: 15px;
                            font-weight: 700;
                            color: #7D0A0A;
                            text-align: right;
                            line-height: 1.2;
                        }
                        .doc-meta {
                            font-size: 9.5px;
                            color: #475569;
                            text-align: right;
                            margin-top: 2px;
                        }
                        .meta-strip {
                            background: #f8fafc;
                            border: 1px solid #e2e8f0;
                            border-radius: 6px;
                            padding: 7px 12px;
                            margin-bottom: 10px;
                            display: grid;
                            grid-template-columns: 1.3fr 1fr auto;
                            gap: 4px 16px;
                            font-size: 10px;
                        }
                        .meta-label {
                            color: #64748b;
                            font-weight: 500;
                        }
                        .meta-val {
                            color: #0f172a;
                            font-weight: 600;
                        }
                        .meta-hampers {
                            grid-column: 1 / -1;
                            border-top: 1px solid #e2e8f0;
                            padding-top: 4px;
                            margin-top: 2px;
                            color: #334155;
                            font-size: 9.5px;
                        }
                        table.slip-table {
                            width: 100%;
                            border-collapse: collapse;
                            font-size: 10.5px;
                            margin-bottom: 10px;
                        }
                        table.slip-table thead th {
                            background: #f8fafc;
                            color: #475569;
                            font-weight: 600;
                            font-size: 9.5px;
                            padding: 6px 5px;
                            border-top: 1px solid #cbd5e1;
                            border-bottom: 1.5px solid #334155;
                            white-space: nowrap;
                        }
                        table.slip-table tbody td {
                            padding: 4.5px 5px;
                            border-bottom: 1px solid #e2e8f0;
                            vertical-align: middle;
                        }
                        table.slip-table tr.group-row td {
                            background: #f8fafc;
                            color: #475569;
                            font-size: 9.5px;
                            font-weight: 600;
                            padding: 4px 8px;
                            border-bottom: 1px solid #cbd5e1;
                        }
                        table.slip-table tfoot td {
                            background: #f8fafc;
                            border-top: 1.5px solid #334155;
                            border-bottom: 1px solid #cbd5e1;
                            padding: 6px 5px;
                            font-weight: 700;
                            font-size: 10.5px;
                        }
                        .chk-box {
                            display: inline-block;
                            width: 13px;
                            height: 13px;
                            border: 1.25px solid #64748b;
                            border-radius: 2px;
                            background: #ffffff;
                            vertical-align: middle;
                        }
                        .item-flex {
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        }
                        .item-img {
                            width: 28px;
                            height: 28px;
                            min-width: 28px;
                            object-fit: cover;
                            border-radius: 4px;
                            border: 1px solid #e2e8f0;
                            background: #fff;
                            display: block;
                        }
                        .item-name {
                            font-size: 10.5px;
                            font-weight: 600;
                            color: #0f172a;
                            line-height: 1.25;
                        }
                        .item-meta {
                            font-size: 9px;
                            color: #64748b;
                            font-family: 'Inter', ui-monospace, monospace;
                            line-height: 1.2;
                            margin-top: 1px;
                        }
                        .write-line {
                            border-bottom: 1px dotted #94a3b8;
                            height: 14px;
                            width: 100%;
                        }
                        .notes-bar {
                            display: flex;
                            align-items: flex-end;
                            gap: 8px;
                            margin-top: 8px;
                            font-size: 10px;
                            color: #475569;
                        }
                        .notes-line {
                            flex: 1;
                            border-bottom: 1px dotted #94a3b8;
                            height: 14px;
                        }
                        .footer-meta {
                            margin-top: 8px;
                            display: flex;
                            justify-content: space-between;
                            font-size: 8.5px;
                            color: #94a3b8;
                        }
                        .floating-bar {
                            position: fixed;
                            bottom: 18px;
                            right: 22px;
                            z-index: 9999;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                            background: rgba(255, 255, 255, 0.96);
                            backdrop-filter: blur(8px);
                            padding: 7px 10px;
                            border-radius: 9px;
                            box-shadow: 0 6px 24px rgba(15, 23, 42, 0.18);
                            border: 1px solid #cbd5e1;
                        }
                        .btn-print {
                            background: #7D0A0A;
                            color: #ffffff;
                            border: none;
                            padding: 7px 16px;
                            font-size: 12.5px;
                            font-weight: 600;
                            border-radius: 6px;
                            cursor: pointer;
                            display: inline-flex;
                            align-items: center;
                            gap: 6px;
                            font-family: 'Prompt', sans-serif;
                        }
                        .btn-print:hover { background: #5b0707; }
                        .btn-close {
                            background: #ffffff;
                            color: #475569;
                            border: 1px solid #cbd5e1;
                            padding: 7px 14px;
                            font-size: 12.5px;
                            font-weight: 500;
                            border-radius: 6px;
                            cursor: pointer;
                            display: inline-flex;
                            align-items: center;
                            gap: 5px;
                            font-family: 'Prompt', sans-serif;
                        }
                        .btn-close:hover { background: #f8fafc; color: #0f172a; }
                        @media print {
                            .no-print { display: none !important; }
                            html, body { background: #ffffff !important; margin: 0 !important; padding: 0 !important; }
                            .page-container {
                                width: 100% !important;
                                min-height: auto !important;
                                margin: 0 !important;
                                padding: 0 !important;
                                box-shadow: none !important;
                                border-radius: 0 !important;
                            }
                            tr, .meta-strip { page-break-inside: avoid; break-inside: avoid; }
                            thead { display: table-header-group; }
                        }
                    </style>
                </head>
                <body>
                    <div class="page-container">
                        <!-- Header -->
                        <div class="header-row">
                            <div>
                                <h1 class="brand-title">
                                    <img src="/assets/images/mam-logo.png" alt="MAM" style="height: 22px; width: auto; object-fit: contain;" onerror="this.style.display='none'">
                                    <span>บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด</span>
                                </h1>
                                <div class="brand-sub">MAM DESIGN AND SERVICE CO., LTD.</div>
                            </div>
                            <div>
                                <div class="doc-title">ใบรวมซื้อและหยิบวัตถุดิบ</div>
                                <div class="doc-meta">
                                    เลขที่ <strong style="font-family: 'Inter', monospace; color: #0f172a;">${escapeHtml(orderNo)}</strong> &middot; พิมพ์ ${nowStr}
                                </div>
                            </div>
                        </div>

                        <!-- Order Info Strip -->
                        <div class="meta-strip">
                            <div><span class="meta-label">ลูกค้า:</span> <span class="meta-val">${escapeHtml(customerName)}</span></div>
                            <div><span class="meta-label">ชื่องาน:</span> <span class="meta-val">${escapeHtml(eventName)}</span></div>
                            <div style="text-align: right;">
                                <span class="meta-label">กำหนดส่ง:</span> <span class="meta-val">${escapeHtml(dueDate || '-')}</span>
                                &nbsp;&middot;&nbsp;
                                <strong style="color: #7D0A0A;">${totalHampersCount} ชุด</strong> <span class="meta-label">(${hampers.length} แบบ)</span>
                            </div>
                            <div class="meta-hampers">
                                <span class="meta-label">ชุดกระเช้าในออเดอร์:</span> ${hampersListSummary || '-'}
                            </div>
                        </div>

                        <!-- Clean Horizontal-Rule Sourcing Table -->
                        <table class="slip-table">
                            <thead>
                                <tr>
                                    <th style="width: 28px; text-align: center;">เช็ค</th>
                                    <th style="width: 24px; text-align: center;">#</th>
                                    <th style="text-align: left;">รายการสินค้า / SKU</th>
                                    <th style="width: 58px; text-align: center;">ต้องใช้</th>
                                    <th style="width: 42px; text-align: center;">สต็อก</th>
                                    <th style="width: 64px; text-align: center;">ซื้อเพิ่ม</th>
                                    <th style="width: 72px; text-align: right;">งบอ้างอิง (฿)</th>
                                    <th style="width: 96px; text-align: right;">ซื้อจริง (฿)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rowsHtml}
                            </tbody>
                            <tfoot>
                                <tr>
                                    <td colspan="3" style="text-align: right; color: #334155;">
                                        รวมทั้งหมด ${sourcing.length} รายการ (${totalHampersCount} ชุด)
                                    </td>
                                    <td style="text-align: center; font-family: 'Inter', monospace; color: #0f172a;">
                                        ${totalReqPieces} ชิ้น
                                    </td>
                                    <td style="text-align: center; color: #94a3b8; font-weight: 400;">—</td>
                                    <td style="text-align: center; font-family: 'Inter', monospace; color: #7D0A0A;">
                                        ${totalShortagePieces} ชิ้น
                                    </td>
                                    <td style="text-align: right; font-family: 'Inter', monospace; color: #0f172a; white-space: nowrap;">
                                        ฿ ${totalRefBudget.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </td>
                                    <td style="padding-left: 10px;">
                                        <div class="write-line"></div>
                                    </td>
                                </tr>
                            </tfoot>
                        </table>

                        <!-- Clean Notes Line -->
                        <div class="notes-bar">
                            <strong style="white-space: nowrap;">หมายเหตุ:</strong>
                            <div class="notes-line"></div>
                        </div>

                        <!-- Minimal Footer -->
                        <div class="footer-meta">
                            <div>MAM DESIGN AND SERVICE CO., LTD.</div>
                            <div>เอกสารสำหรับหยิบและจัดซื้อวัตถุดิบ</div>
                        </div>
                    </div>

                    <!-- Bottom-Right Floating Action Controls (Hidden when Print) -->
                    <div class="floating-bar no-print">
                        <button type="button" class="btn-close" onclick="window.close()">
                            <svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                            <span>ปิดหน้าต่าง</span>
                        </button>
                        <button type="button" class="btn-print" onclick="window.print()">
                            <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                            <span>สั่งพิมพ์ A4</span>
                        </button>
                    </div>
                </body>
                </html>
            `;

            printWin.document.write(html);
            printWin.document.close();
        }

        function escapeHtml(str) {
            if (!str) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        }
