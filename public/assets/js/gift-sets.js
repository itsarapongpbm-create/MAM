        let allGiftSets = [];
        let currentTheme = 'ALL';
        let currentPriceFilter = 'ALL';
        let currentSort = 'CODE_ASC';
        let activeModalSet = null;

        document.addEventListener('DOMContentLoaded', () => {
            fetchGiftSets();
            setupFilters();
            document.addEventListener('click', (e) => {
                if (!e.target.closest('.bom-dropdown-wrap')) {
                    closeBomDropdowns();
                }
            });
        });

        async function fetchGiftSets() {
            try {
                const res = await fetch('/api/gift-sets');
                if (!res.ok) throw new Error('Failed to fetch gift sets');
                allGiftSets = await res.json();
                document.getElementById('kpiTotalSets').textContent = `${allGiftSets.length} ชุด`;
                document.getElementById('hamperLoading').style.display = 'none';
                document.getElementById('hamperGridContainer').style.display = 'grid';
                renderHamperCards();
            } catch (err) {
                console.error(err);
                document.getElementById('hamperLoading').innerHTML = `<div style="color: #ef4444;">เกิดข้อผิดพลาดในการโหลดข้อมูล: ${err.message}</div>`;
            }
        }

        function setupFilters() {
            // Theme pills
            document.querySelectorAll('.theme-filter-pill').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    document.querySelectorAll('.theme-filter-pill').forEach(b => b.classList.remove('active'));
                    e.currentTarget.classList.add('active');
                    currentTheme = e.currentTarget.getAttribute('data-theme') || 'ALL';
                    renderHamperCards();
                });
            });

            // Search input
            document.getElementById('hamperSearchInput').addEventListener('input', () => {
                renderHamperCards();
            });

            // Price filter
            document.getElementById('priceFilterSelect').addEventListener('change', (e) => {
                currentPriceFilter = e.target.value;
                renderHamperCards();
            });

            // Sort
            document.getElementById('sortSelect').addEventListener('change', (e) => {
                currentSort = e.target.value;
                renderHamperCards();
            });
        }

        function renderHamperCards() {
            const container = document.getElementById('hamperGridContainer');
            const searchVal = (document.getElementById('hamperSearchInput').value || '').trim().toLowerCase();

            let filtered = allGiftSets.filter(s => {
                // Theme filter
                if (currentTheme !== 'ALL' && s.theme !== currentTheme) {
                    return false;
                }

                // Price filter
                const price = Number(s.selling_price) || 0;
                if (currentPriceFilter === 'UNDER_1500' && price >= 1500) return false;
                if (currentPriceFilter === '1500_2500' && (price < 1500 || price > 2500)) return false;
                if (currentPriceFilter === 'OVER_2500' && price <= 2500) return false;

                // Search
                if (searchVal) {
                    const matchName = (s.name || '').toLowerCase().includes(searchVal);
                    const matchCode = (s.code || '').toLowerCase().includes(searchVal);
                    const matchPkg = (s.packaging_desc || '').toLowerCase().includes(searchVal);
                    if (!matchName && !matchCode && !matchPkg) return false;
                }

                return true;
            });

            // Sorting
            filtered.sort((a, b) => {
                if (currentSort === 'PRICE_ASC') return (a.selling_price || 0) - (b.selling_price || 0);
                if (currentSort === 'PRICE_DESC') return (b.selling_price || 0) - (a.selling_price || 0);
                if (currentSort === 'ITEMS_DESC') return (b.item_count || 0) - (a.item_count || 0);
                return (a.code || '').localeCompare(b.code || '');
            });

            if (filtered.length === 0) {
                container.innerHTML = `
                    <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: #64748b;">
                        <svg viewBox="0 0 24 24" width="48" height="48" stroke="#cbd5e1" stroke-width="1.5" fill="none" style="margin: 0 auto 12px auto; display: block;">
                            <circle cx="11" cy="11" r="8"></circle>
                            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                        </svg>
                        <div style="font-size: 15px; font-weight: 600; color: #1e293b;">ไม่พบชุดกระเช้าที่ตรงตามเงื่อนไข</div>
                        <div style="font-size: 13px; margin-top: 4px;">ลองเปลี่ยนคำค้นหา หรือเลือกระดับราคาอื่น</div>
                    </div>
                `;
                return;
            }

            container.innerHTML = filtered.map(s => {
                const assembledStock = Number(s.assembled_stock || 0);
                const isAssembledInStock = assembledStock > 0;

                return `
                <div class="hamper-card">
                    <div class="hamper-img-wrap">
                        <img src="${s.image_url || '/assets/images/default-hamper.png'}" alt="${escapeHtml(s.name)}" class="hamper-img" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                        <span class="hamper-badge-code">${s.code}</span>
                        <span class="hamper-badge-theme">${escapeHtml(s.theme || 'Festive')}</span>
                    </div>

                    <div class="hamper-body">
                        <div class="hamper-title">${escapeHtml(s.name)}</div>
                        <div class="hamper-packaging" title="${escapeHtml(s.packaging_desc || '')}">
                            <svg viewBox="0 0 24 24" width="14" height="14" stroke="#64748b" stroke-width="2" fill="none" style="flex-shrink: 0; margin-top: 2px;">
                                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
                            </svg>
                            <span>${escapeHtml(s.packaging_desc || 'กระเช้าของขวัญมาตรฐาน')}</span>
                        </div>

                        <div class="hamper-meta-row">
                            <div class="hamper-items-count">
                                <svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none">
                                    <circle cx="12" cy="12" r="10"></circle>
                                    <polyline points="12 6 12 12 16 14"></polyline>
                                </svg>
                                <span>${s.item_count || 0} รายการในชุด</span>
                            </div>
                            <div class="hamper-stock-badge ${isAssembledInStock ? 'in-stock' : 'out-of-stock'}" title="${isAssembledInStock ? 'มีกระเช้าสำเร็จรูปพร้อมส่งทันที' : 'ยังไม่มีกระเช้าสำเร็จรูปค้างสต็อก (สั่งประกอบตามสูตร BOM)'}">
                                <span class="stock-dot"></span>
                                <span>พร้อมขาย: <strong>${assembledStock}</strong> ชุด</span>
                            </div>
                        </div>

                        <div class="hamper-footer">
                            <div>
                                <div class="hamper-price-unit">ราคาชุดละ</div>
                                <div class="hamper-price-tag">฿ ${Number(s.selling_price || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</div>
                            </div>

                            <div style="display: flex; gap: 6px;">
                                <button type="button" class="btn-secondary" onclick="openBomModal(${s.id})" style="height: 34px; padding: 0 10px; font-size: 12px; font-weight: 600; border-radius: 6px;" title="ดูรายการของในชุด">
                                    <span>ดูของ</span>
                                </button>
                                <button type="button" class="btn-primary" data-code="${escapeHtml(s.code)}" data-name="${escapeHtml(s.name)}" data-price="${s.selling_price || 0}" onclick="goToQuotation(this.dataset.code, this.dataset.name, Number(this.dataset.price))" style="height: 34px; padding: 0 10px; font-size: 12px; font-weight: 600; border-radius: 6px;" title="ออกใบเสนอราคาด้วยชุดนี้">
                                    <span>ใบเสนอราคา</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
                `;
            }).join('');
        }

        async function openBomModal(setId) {
            try {
                const res = await fetch(`/api/gift-sets/${setId}`);
                if (!res.ok) throw new Error('Failed to fetch set details');
                const data = await res.json();
                activeModalSet = data;

                document.getElementById('bomModalCode').textContent = data.code;
                document.getElementById('bomModalTitle').textContent = data.name;
                document.getElementById('bomModalImg').src = data.image_url || '/assets/images/default-hamper.png';
                document.getElementById('bomModalPkg').textContent = data.packaging_desc || '-';
                document.getElementById('bomModalRibbon').textContent = data.ribbon_desc || '-';
                document.getElementById('bomModalTheme').textContent = data.theme || '-';
                const asmEl = document.getElementById('bomModalAssembledStock');
                if (asmEl) {
                    const asmQty = Number(data.assembled_stock || 0);
                    asmEl.textContent = `${asmQty} ชุด`;
                    asmEl.style.color = asmQty > 0 ? '#059669' : '#64748b';
                }
                document.getElementById('bomModalItemCount').textContent = `${(data.items || []).length} รายการ`;

                const simInput = document.getElementById('bomSimulateQtyInput');
                if (simInput) simInput.value = 1;

                renderBomTable(1);

                document.getElementById('btnExportToQuotation').onclick = () => {
                    exportActiveSetToDoc('QUOTATION');
                };

                closeBomDropdowns();
                document.getElementById('bomModal').style.display = 'flex';
            } catch (err) {
                if (typeof window.showToast === 'function') {
                    window.showToast({ type: 'error', title: 'เกิดข้อผิดพลาด', message: err.message });
                } else {
                    alert(`เกิดข้อผิดพลาด: ${err.message}`);
                }
            }
        }

        function renderBomTable(simulateQty = 1) {
            if (!activeModalSet || !activeModalSet.items) return;
            const items = activeModalSet.items;
            simulateQty = Math.max(1, parseInt(simulateQty, 10) || 1);

            // 1. Calculate Maximum Buildable Sets based on weakest link
            let maxBuildable = 999999;
            items.forEach(it => {
                const st = it.current_stock !== null && it.current_stock !== undefined ? Number(it.current_stock) : 0;
                const req = Number(it.quantity) || 1;
                const canMake = Math.floor(st / req);
                if (canMake < maxBuildable) maxBuildable = canMake;
            });
            if (maxBuildable === 999999) maxBuildable = 0;

            // 2. Update Slim Stock & Quantity Bar
            const fCard = document.getElementById('bomFeasibilityCard');
            const fIcon = document.getElementById('bomFeasibilityIcon');
            const fText = document.getElementById('bomFeasibilityText');

            const shortageItems = items.filter(it => {
                const st = it.current_stock !== null && it.current_stock !== undefined ? Number(it.current_stock) : 0;
                const req = (Number(it.quantity) || 1) * simulateQty;
                return st < req;
            });

            const asmBtn = document.getElementById('btnAssembleGiftSet');
            if (maxBuildable <= 0) {
                fCard.className = 'bom-inline-status status-danger';
                if (fIcon) fIcon.style.background = '#ef4444';
                fText.textContent = `สต็อกไม่พอประกอบ (ขาด ${shortageItems.length}/${items.length} รายการ)`;
                if (asmBtn) {
                    asmBtn.style.background = '#94a3b8';
                    asmBtn.style.cursor = 'not-allowed';
                }
            } else if (simulateQty > maxBuildable) {
                fCard.className = 'bom-inline-status status-warning';
                if (fIcon) fIcon.style.background = '#f59e0b';
                fText.textContent = `ประกอบได้สูงสุด ${maxBuildable} ชุด (ขาด ${shortageItems.length} รายการ)`;
                if (asmBtn) {
                    asmBtn.style.background = '#d97706';
                    asmBtn.style.cursor = 'pointer';
                }
            } else {
                fCard.className = 'bom-inline-status';
                if (fIcon) fIcon.style.background = '#10b981';
                fText.textContent = `พร้อมประกอบได้สูงสุด ${maxBuildable} ชุด`;
                if (asmBtn) {
                    asmBtn.style.background = '#15803d';
                    asmBtn.style.cursor = 'pointer';
                }
            }

            // 3. Render Clean Grouped Table Rows + Summary Footer
            let totalCost = 0;
            let totalRetail = 0;
            let totalPieces = 0;
            const tbody = document.getElementById('bomTableBody');
            const tfoot = document.getElementById('bomTableFoot');

            const isPackagingItem = (it) => {
                const code = String(it.product_code || '').toUpperCase();
                const cat = String(it.product_category || '');
                return code.startsWith('BAG-') || code.startsWith('PRM-') || cat.includes('กระเป๋า') || cat.includes('กระเช้า') || cat.includes('โบว์') || cat.includes('พรีเมียม');
            };

            const indexedItems = items.map((it, origIdx) => ({ it, origIdx }));
            const pkgItems = indexedItems.filter(x => isPackagingItem(x.it));
            const foodItems = indexedItems.filter(x => !isPackagingItem(x.it));
            const useGroups = pkgItems.length > 0 && foodItems.length > 0;

            let displaySeq = 0;
            const renderRow = ({ it, origIdx }) => {
                displaySeq += 1;
                const cost = Number(it.unit_cost) || 0;
                const retail = Number(it.unit_price) || 0;
                const reqQty = Number(it.quantity) || 1;
                const totalReq = reqQty * simulateQty;
                totalCost += cost * reqQty;
                totalRetail += retail * reqQty;
                totalPieces += totalReq;

                const stock = it.current_stock !== null && it.current_stock !== undefined ? Number(it.current_stock) : null;
                const unit = it.product_unit || 'ชิ้น';
                const sku = it.product_code || 'SKU';
                const name = it.product_real_name || it.item_name || '-';
                const img = it.product_image || '/assets/images/default-hamper.png';
                const isShort = stock !== null && stock < totalReq;
                const shortQty = totalReq - (stock || 0);

                let stockIndicator = '';
                if (stock === null) {
                    stockIndicator = `<span class="bom-stock-inline bom-stock-none" title="ยังไม่ได้ผูกสต็อกคลัง">—</span>`;
                } else if (stock <= 0) {
                    stockIndicator = `<span class="bom-stock-inline bom-stock-out" title="สต็อกคงเหลือ 0 ${escapeHtml(unit)} (ขาด ${shortQty} ${escapeHtml(unit)})"><span class="bom-stock-dot"></span>หมด</span>`;
                } else if (isShort) {
                    stockIndicator = `<span class="bom-stock-inline bom-stock-low" title="คงเหลือ ${stock} จากที่ต้องการ ${totalReq} ${escapeHtml(unit)} (ขาด ${shortQty})"><span class="bom-stock-dot"></span>มี ${stock}</span>`;
                } else {
                    stockIndicator = `<span class="bom-stock-inline bom-stock-ok" title="คงเหลือในคลัง ${stock} ${escapeHtml(unit)} (เพียงพอ)"><span class="bom-stock-dot"></span>${stock}</span>`;
                }

                const qtySub = simulateQty > 1 ? `<div style="font-size: 10px; color: #94a3b8;">(${reqQty}/ชุด)</div>` : '';

                return `
                    <tr>
                        <td style="text-align: center; color: #94a3b8; font-weight: 500; font-size: 12px;">${displaySeq}</td>
                        <td>
                            <div class="bom-item-cell" onclick="openProductQuickCard(${origIdx})" title="คลิกดูรายละเอียดสินค้า">
                                <img src="${img}" class="bom-item-thumb-sm" alt="${escapeHtml(name)}" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                                <div style="min-width: 0;">
                                    <div class="bom-item-title">${escapeHtml(name)}</div>
                                    <div class="bom-item-sku">${escapeHtml(sku)}</div>
                                </div>
                            </div>
                        </td>
                        <td style="text-align: center; white-space: nowrap;">
                            <strong style="color: #0f172a; font-family: 'Inter', monospace; font-weight: 600;">${totalReq}</strong>
                            <span style="font-size: 11.5px; color: #64748b;">${escapeHtml(unit)}</span>
                            ${qtySub}
                        </td>
                        <td style="text-align: center;">${stockIndicator}</td>
                        <td class="bom-num-cell" style="color: #64748b;">${cost.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td class="bom-num-cell" style="color: #0f172a; font-weight: 500;">${retail.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                `;
            };

            if (useGroups) {
                tbody.innerHTML = `
                    <tr class="bom-group-row"><td colspan="6">บรรจุภัณฑ์และการตกแต่ง · ${pkgItems.length} รายการ</td></tr>
                    ${pkgItems.map(renderRow).join('')}
                    <tr class="bom-group-row"><td colspan="6">สินค้าและของทานเล่น · ${foodItems.length} รายการ</td></tr>
                    ${foodItems.map(renderRow).join('')}
                `;
            } else {
                tbody.innerHTML = indexedItems.map(renderRow).join('');
            }

            if (tfoot) {
                const costTotalDisplay = totalCost * simulateQty;
                const retailTotalDisplay = totalRetail * simulateQty;
                tfoot.innerHTML = `
                    <tr>
                        <td colspan="2" style="text-align: right; color: #475569; font-weight: 600;">
                            รวมทั้งหมด ${items.length} รายการ${simulateQty > 1 ? ` (${simulateQty} ชุด)` : ''}
                        </td>
                        <td style="text-align: center; font-family: 'Inter', monospace;">${totalPieces} <span style="font-weight: 500; color: #64748b;">ชิ้น</span></td>
                        <td style="text-align: center; color: #cbd5e1; font-weight: 400;">—</td>
                        <td class="bom-num-cell" style="color: #334155;">฿ ${costTotalDisplay.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td class="bom-num-cell" style="color: #7D0A0A;">฿ ${retailTotalDisplay.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                `;
            }

            // 4. Update Right Sidebar Price, Total & Cost Summary
            const price = Number(activeModalSet.selling_price) || 0;
            const profit = price - totalCost;
            const marginPct = price > 0 ? ((profit / price) * 100).toFixed(0) : 0;

            document.getElementById('bomCostSummary').textContent = `฿ ${(totalCost * simulateQty).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            const retailEl = document.getElementById('bomRetailSummary');
            if (retailEl) retailEl.textContent = `฿ ${(totalRetail * simulateQty).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            document.getElementById('bomPriceSummary').textContent = `฿ ${price.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

            const totalSalesRow = document.getElementById('bomTotalSalesRow');
            const totalSalesLabel = document.getElementById('bomTotalSalesLabel');
            const totalSalesVal = document.getElementById('bomTotalSalesValue');
            if (totalSalesRow) {
                if (simulateQty > 1) {
                    totalSalesRow.style.display = 'flex';
                    if (totalSalesLabel) totalSalesLabel.textContent = `ยอดขายรวม (${simulateQty} ชุด)`;
                    if (totalSalesVal) totalSalesVal.textContent = `฿ ${(price * simulateQty).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
                } else {
                    totalSalesRow.style.display = 'none';
                }
            }

            const marginEl = document.getElementById('bomMarginSummary');
            if (marginEl) {
                marginEl.textContent = `฿ ${(profit * simulateQty).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${marginPct}%)`;
                marginEl.style.color = profit >= 0 ? '#059669' : '#dc2626';
            }
        }

        function updateBuildSimulation(val) {
            renderBomTable(val);
        }

        function stepBomSimulateQty(delta) {
            const input = document.getElementById('bomSimulateQtyInput');
            if (!input) return;
            const cur = parseInt(input.value, 10) || 1;
            const next = Math.max(1, Math.min(999, cur + delta));
            input.value = next;
            renderBomTable(next);
        }

        function openProductQuickCard(idx) {
            if (!activeModalSet || !activeModalSet.items || !activeModalSet.items[idx]) return;
            const it = activeModalSet.items[idx];

            const sku = it.product_code || 'SKU';
            const name = it.product_real_name || it.item_name;
            const category = it.product_category || it.notes || 'วัตถุดิบกระเช้า';
            const unit = it.product_unit || 'ชิ้น';
            const img = it.product_image || '/assets/images/default-hamper.png';
            const stock = it.current_stock !== null && it.current_stock !== undefined ? Number(it.current_stock) : 0;
            const minStock = it.min_stock !== null && it.min_stock !== undefined ? Number(it.min_stock) : 5;
            const cost = Number(it.live_cost_price || it.unit_cost || 0);
            const price = Number(it.live_unit_price || it.unit_price || 0);
            const diff = price - cost;
            const marginPct = price > 0 ? ((diff / price) * 100).toFixed(1) : 0;

            document.getElementById('quickCardSku').textContent = sku;
            document.getElementById('quickCardCategory').textContent = category;
            document.getElementById('quickCardName').textContent = name;
            document.getElementById('quickCardNotes').textContent = it.product_desc || it.notes || 'ส่วนประกอบและวัตถุดิบสำหรับจัดชุดของขวัญ';
            document.getElementById('quickCardImg').src = img;

            const badge = document.getElementById('quickCardStockBadge');
            if (stock <= 0) {
                badge.className = 'corp-badge corp-badge-out';
                badge.innerHTML = `<span class="corp-dot corp-dot-out"></span>หมดสต็อก (0 ${escapeHtml(unit)})`;
            } else if (stock <= minStock) {
                badge.className = 'corp-badge corp-badge-low';
                badge.innerHTML = `<span class="corp-dot corp-dot-low"></span>ใกล้หมด (${stock} ${escapeHtml(unit)})`;
            } else {
                badge.className = 'corp-badge corp-badge-ok';
                badge.innerHTML = `<span class="corp-dot corp-dot-ok"></span>พร้อมจัด (${stock} ${escapeHtml(unit)})`;
            }

            document.getElementById('quickCardMinStock').textContent = `${minStock} ${unit}`;
            document.getElementById('quickCardCost').textContent = `฿ ${cost.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`;
            document.getElementById('quickCardPrice').textContent = `฿ ${price.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`;
            document.getElementById('quickCardMargin').textContent = `฿ ${diff.toLocaleString('th-TH', { minimumFractionDigits: 2 })} (${marginPct}%)`;

            const stockLink = document.getElementById('quickCardStockLink');
            if (stockLink) {
                stockLink.href = `../inventory/inventory.html?search=${encodeURIComponent(sku)}`;
            }

            document.getElementById('bomProductDetailModal').style.display = 'flex';
        }

        function closeProductQuickCard() {
            const modal = document.getElementById('bomProductDetailModal');
            if (modal) modal.style.display = 'none';
        }

        function printHamperPackingSlip() {
            if (!activeModalSet) return;
            const s = activeModalSet;
            const simQty = Math.max(1, parseInt(document.getElementById('bomSimulateQtyInput')?.value, 10) || 1);
            const unitSellingPrice = Number(s.selling_price) || 0;
            const totalSellingPrice = unitSellingPrice * simQty;
            const printWin = window.open('', '_blank', 'width=920,height=1000');

            let totalRefCost = 0;
            let totalItemPieces = 0;

            const rowsHtml = (s.items || []).map((it, idx) => {
                const reqQty = Number(it.quantity) || 1;
                const totalReq = reqQty * simQty;
                totalItemPieces += totalReq;
                const unitCost = Number(it.unit_cost) || 0;
                const lineRefCost = unitCost * totalReq;
                totalRefCost += lineRefCost;

                const sku = it.product_code || '-';
                const name = it.product_real_name || it.item_name || '-';
                const unit = it.product_unit || 'ชิ้น';
                const img = it.product_image || '/assets/images/default-hamper.png';
                const note = it.product_desc || it.notes || '';

                return `
                    <tr>
                        <td style="text-align: center; padding: 4px 2px; vertical-align: middle;">
                            <div style="width: 14px; height: 14px; border: 1.5px solid #475569; margin: 0 auto; background: #fff;"></div>
                        </td>
                        <td style="text-align: center; color: #475569; font-weight: 600; padding: 4px 2px; font-size: 11px; vertical-align: middle;">${idx + 1}</td>
                        <td style="text-align: center; padding: 3px; vertical-align: middle;">
                            <img src="${img}" alt="${escapeHtml(name)}" style="width: 38px; height: 38px; object-fit: cover; border: 1px solid #cbd5e1; background: #fff; display: block; margin: 0 auto;" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                        </td>
                        <td style="text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-weight: 700; color: #7D0A0A; padding: 4px 6px; font-size: 11.5px; white-space: nowrap; vertical-align: middle;">
                            ${escapeHtml(sku)}
                        </td>
                        <td style="padding: 4px 8px; vertical-align: middle;">
                            <div style="font-size: 11.5px; font-weight: 700; color: #0f172a; line-height: 1.25;">${escapeHtml(name)}</div>
                            ${note ? `<div style="font-size: 9.5px; color: #64748b; margin-top: 1px; line-height: 1.2;">${escapeHtml(note)}</div>` : ''}
                        </td>
                        <td style="text-align: center; padding: 4px 6px; white-space: nowrap; vertical-align: middle;">
                            <div style="font-weight: 800; font-size: 12px; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
                                ${totalReq} <span style="font-size: 10px; font-weight: 600; color: #475569;">${escapeHtml(unit)}</span>
                            </div>
                            <div style="font-size: 9px; color: #64748b; margin-top: 1px;">(${reqQty} ${escapeHtml(unit)}/ชุด)</div>
                        </td>
                        <td style="text-align: right; color: #0f172a; padding: 4px 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; white-space: nowrap; vertical-align: middle;">
                            <div style="font-weight: 700;">฿ ${lineRefCost.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                            <div style="font-size: 9px; color: #64748b;">(@ ฿${unitCost.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</div>
                        </td>
                        <td style="text-align: center; padding: 4px 6px; vertical-align: middle;">
                            <div style="font-size: 10.5px; color: #94a3b8; font-family: monospace; letter-spacing: 1px; text-align: left; padding-left: 6px;">
                                ฿ ....................
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');

            const nowStr = new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'medium' });
            const workOrderNo = `WO-${escapeHtml(s.code)}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;

            const orderTotalDisplay = simQty > 1
                ? `${simQty} ชุด (@ ฿${unitSellingPrice.toLocaleString('th-TH', { minimumFractionDigits: 0 })} = ฿${totalSellingPrice.toLocaleString('th-TH', { minimumFractionDigits: 0 })})`
                : `1 ชุด (@ ฿${unitSellingPrice.toLocaleString('th-TH', { minimumFractionDigits: 0 })})`;

            const html = `
                <!DOCTYPE html>
                <html lang="th">
                <head>
                    <meta charset="UTF-8">
                    <title>ใบหยิบสินค้าและประกอบกระเช้า (PICKING LIST) - ${escapeHtml(s.code)}</title>
                    <!-- Google Fonts for Prompt and Inter -->
                    <link rel="preconnect" href="https://fonts.googleapis.com">
                    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
                    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Prompt:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
                    <style>
                        @page {
                            size: A4 portrait;
                            margin: 8mm 8mm 8mm 8mm;
                        }
                        * {
                            box-sizing: border-box;
                            -webkit-print-color-adjust: exact;
                            print-color-adjust: exact;
                        }
                        html, body {
                            margin: 0;
                            padding: 0;
                            background: #ffffff;
                            color: #0f172a;
                            font-family: 'Prompt', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                            font-size: 10px;
                            line-height: 1.3;
                            -webkit-font-smoothing: antialiased;
                        }
                        .page-container {
                            width: 100%;
                            max-width: 100%;
                            margin: 0 auto;
                        }
                        .btn-print {
                            background: #15803d;
                            color: #ffffff;
                            border: 1px solid #166534;
                            padding: 6px 14px;
                            font-size: 12px;
                            font-weight: 700;
                            border-radius: 5px;
                            cursor: pointer;
                            display: inline-flex;
                            align-items: center;
                            gap: 5px;
                            box-shadow: 0 1px 2px rgba(0,0,0,0.06);
                        }
                        .btn-close {
                            background: #ffffff;
                            color: #475569;
                            border: 1px solid #cbd5e1;
                            padding: 6px 12px;
                            font-size: 12px;
                            font-weight: 600;
                            border-radius: 5px;
                            cursor: pointer;
                            display: inline-flex;
                            align-items: center;
                            gap: 4px;
                        }
                        @media print {
                            .no-print { display: none !important; }
                            html, body { width: 100%; padding: 0 !important; margin: 0 !important; }
                            .page-container { width: 100% !important; max-width: 194mm !important; margin: 0 auto !important; }
                            tr, .spec-table-box { page-break-inside: avoid; break-inside: avoid; }
                            thead { display: table-header-group; }
                        }
                        /* Header */
                        .header-row {
                            display: flex;
                            justify-content: space-between;
                            align-items: center;
                            border-bottom: 1.5px solid #0f172a;
                            padding-bottom: 6px;
                            margin-bottom: 6px;
                        }
                        .brand-title {
                            font-size: 14.5px;
                            font-weight: 800;
                            color: #0f172a;
                            margin: 0;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        }
                        .doc-title {
                            font-size: 14.5px;
                            font-weight: 800;
                            color: #0f172a;
                            text-align: right;
                            margin: 0;
                        }
                        /* 2-Column Key-Value Spec Box */
                        .spec-table-box {
                            border: 1px solid #cbd5e1;
                            margin-bottom: 8px;
                            display: flex;
                            align-items: stretch;
                            background: #ffffff;
                        }
                        .spec-thumb-col {
                            width: 82px;
                            padding: 6px;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            border-right: 1px solid #cbd5e1;
                            background: #f8fafc;
                            flex-shrink: 0;
                        }
                        .hamper-thumb {
                            width: 70px;
                            height: 70px;
                            object-fit: cover;
                            border: 1px solid #cbd5e1;
                            background: #ffffff;
                        }
                        .spec-info-grid {
                            flex-grow: 1;
                            display: grid;
                            grid-template-columns: 1fr 1fr;
                            gap: 3px 14px;
                            padding: 6px 12px;
                            font-size: 10.5px;
                            align-content: center;
                        }
                        /* Table: Corporate Hairline Grid */
                        table.slip-table {
                            width: 100%;
                            border-collapse: collapse;
                            font-size: 10.5px;
                            margin-bottom: 6px;
                            border: 1px solid #94a3b8;
                        }
                        table.slip-table th {
                            background: #f1f5f9;
                            border: 1px solid #94a3b8;
                            color: #0f172a;
                            font-weight: 700;
                            padding: 5px 4px;
                            font-size: 10.5px;
                        }
                        table.slip-table td {
                            border: 1px solid #cbd5e1;
                        }
                        table.slip-table tr:nth-child(even) td {
                            background: #fafbfc;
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
                                <div style="font-size: 9.5px; color: #475569; margin-top: 1px; letter-spacing: 0.2px;">MAM DESIGN AND SERVICE CO., LTD. &bull; ERP INVENTORY &amp; PRODUCTION</div>
                            </div>
                            <div>
                                <div class="doc-title">ใบหยิบสินค้าและประกอบกระเช้า (PICKING LIST)</div>
                                <div style="font-size: 9.5px; color: #475569; text-align: right; margin-top: 1px;">
                                    <strong>เลขที่สั่งงาน:</strong> <span style="font-family: monospace; font-weight: 700; color: #0f172a;">${workOrderNo}</span> | พิมพ์เมื่อ: ${nowStr}
                                </div>
                            </div>
                        </div>

                        <!-- 2-Column Key-Value Spec Box -->
                        <div class="spec-table-box">
                            <div class="spec-thumb-col">
                                <img src="${s.image_url || '/assets/images/default-hamper.png'}" class="hamper-thumb" alt="${escapeHtml(s.name)}" onerror="this.onerror=null; this.src='/assets/images/default-hamper.png';">
                            </div>
                            <div class="spec-info-grid">
                                <div><strong style="color:#475569;">รหัสชุดกระเช้า:</strong> <span style="font-family: monospace; font-weight: 800; color: #7D0A0A;">${escapeHtml(s.code)}</span></div>
                                <div><strong style="color:#475569;">ยอดสั่งผลิต:</strong> <span style="font-weight: 800; color: #0f172a;">${orderTotalDisplay}</span></div>

                                <div><strong style="color:#475569;">ชื่อชุดของขวัญ:</strong> <span style="font-weight: 700; color: #0f172a;">${escapeHtml(s.name)}</span> <span style="color:#64748b;">(${escapeHtml(s.theme || 'มาตรฐาน')})</span></div>
                                <div><strong style="color:#475569;">รายการในชุด:</strong> <span style="font-weight: 700; color: #0f172a;">${(s.items || []).length} รายการ (รวม ${totalItemPieces} ชิ้น)</span></div>

                                <div><strong style="color:#475569;">ภาชนะหลัก:</strong> <span style="color:#0f172a;">${escapeHtml(s.packaging_desc || '-')}</span></div>
                                <div><strong style="color:#475569;">ใบสั่งขาย/ลูกค้า:</strong> <span style="color:#94a3b8;">___________________________________________</span></div>

                                <div><strong style="color:#475569;">การตกแต่ง:</strong> <span style="color:#0f172a;">${escapeHtml(s.ribbon_desc || '-')}</span></div>
                                <div><strong style="color:#475569;">วันที่กำหนดส่ง:</strong> <span style="color:#94a3b8;">_______ / _______ / 2026</span></div>
                            </div>
                        </div>

                        <!-- Table: Visual Picking & Sourcing List -->
                        <table class="slip-table">
                            <thead>
                                <tr>
                                    <th style="width: 26px; text-align: center;">เช็ค</th>
                                    <th style="width: 22px; text-align: center;">#</th>
                                    <th style="width: 44px; text-align: center;">รูปถ่าย</th>
                                    <th style="width: 78px; text-align: center;">รหัส SKU</th>
                                    <th style="text-align: left;">รายการวัตถุดิบ / ขนม / บรรจุภัณฑ์</th>
                                    <th style="width: 86px; text-align: center;">ต้องหยิบ/ซื้อ</th>
                                    <th style="width: 90px; text-align: right;">ทุนอ้างอิง</th>
                                    <th style="width: 105px; text-align: center;">ราคาซื้อจริง (จดมือ)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rowsHtml}
                            </tbody>
                            <tfoot>
                                <tr style="background: #f1f5f9; font-weight: 700; border-top: 1.5px solid #0f172a;">
                                    <td colspan="5" style="padding: 5px 8px; text-align: right; color: #0f172a; font-size: 10.5px;">
                                        รวมทั้งสิ้น ${(s.items || []).length} รายการ (คำนวณตามยอดสั่งทำ ${simQty} ชุด):
                                    </td>
                                    <td style="text-align: center; padding: 5px; font-size: 11px; font-weight: 800; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
                                        รวม ${totalItemPieces} ชิ้น
                                    </td>
                                    <td style="text-align: right; padding: 5px 8px; font-size: 11.5px; font-weight: 800; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
                                        ฿ ${totalRefCost.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </td>
                                    <td style="text-align: center; padding: 5px 6px; font-size: 9.5px; color: #475569;">
                                        รวมจ่ายจริง: ฿ ..........
                                    </td>
                                </tr>
                            </tfoot>
                        </table>

                        <!-- Minimal Notes Strip -->
                        <div style="margin-top: 6px; padding: 6px 10px; border: 1px solid #cbd5e1; font-size: 10px; color: #334155; background: #ffffff; display: flex; align-items: center; justify-content: space-between;">
                            <div style="display: flex; align-items: center; gap: 4px; flex-grow: 1;">
                                <strong>หมายเหตุเพิ่มเติม:</strong>
                                <span style="color: #cbd5e1; letter-spacing: 1px;">____________________________________________________________________________________________________</span>
                            </div>
                        </div>

                        <!-- Footer Meta -->
                        <div style="margin-top: 5px; display: flex; justify-content: space-between; font-size: 9px; color: #64748b;">
                            <div>MAM DESIGN AND SERVICE CO., LTD. &bull; ERP WAREHOUSE &amp; PRODUCTION SYSTEM</div>
                            <div>พิมพ์เมื่อ: ${nowStr}</div>
                        </div>

                        <!-- Bottom-Right Floating Action Controls (Hidden when Print) -->
                        <div class="no-print" style="position: fixed; bottom: 20px; right: 24px; z-index: 9999; display: flex; align-items: center; gap: 8px; background: rgba(255, 255, 255, 0.96); backdrop-filter: blur(6px); padding: 6px 8px; border-radius: 8px; box-shadow: 0 4px 20px rgba(15, 23, 42, 0.18); border: 1px solid #cbd5e1;">
                            <button type="button" class="btn-close" onclick="window.close()" title="ปิดหน้าต่างนี้">
                                <svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                <span>ปิดหน้าต่าง</span>
                            </button>
                            <button type="button" class="btn-print" onclick="window.print()" title="สั่งพิมพ์เอกสาร A4">
                                <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                                <span>สั่งพิมพ์เอกสาร</span>
                            </button>
                        </div>
                    </div>

                    <script>
                        window.onload = function() {
                            // Focus window and ready for print
                        };
                    <\/script>
                </body>
                </html>
            `;
            printWin.document.write(html);
            printWin.document.close();
        }

        async function assembleGiftSetNow() {
            if (!activeModalSet) return;
            const s = activeModalSet;
            const buildQty = Math.max(1, parseInt(document.getElementById('bomSimulateQtyInput')?.value, 10) || 1);

            const confirmMsg = `ยืนยันการสั่งประกอบชุดกระเช้า [${s.code}] ${s.name}\nจำนวน: ${buildQty} ชุด\n\n• ระบบจะตัดสต็อกวัตถุดิบ (กระเช้า/โบว์/ขนม) ทั้ง ${(s.items || []).length} รายการตามสูตร BOM\n• เพิ่มยอดสต็อกกระเช้าสำเร็จรูป [${s.code}] อีก +${buildQty} ชุด ทันที`;
            if (!confirm(confirmMsg)) return;

            const btn = document.getElementById('btnAssembleGiftSet');
            const origText = btn ? btn.innerHTML : '';
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg> <span>กำลังตัดสต็อก...</span></span>';
            }

            try {
                const res = await fetch(`/api/gift-sets/${s.id}/assemble`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ quantity: buildQty })
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || 'ไม่สามารถประกอบชุดกระเช้าได้');
                }

                if (typeof window.showToast === 'function') {
                    window.showToast({
                        type: 'success',
                        title: 'สั่งประกอบและตัดสต็อกสำเร็จ!',
                        message: `${data.message} (เลขที่อ้างอิง: ${data.ref_doc_number})`,
                        duration: 4000
                    });
                } else {
                    alert(data.message);
                }

                await openBomModal(s.id);
                await fetchGiftSets();
            } catch (err) {
                if (typeof window.showToast === 'function') {
                    window.showToast({
                        type: 'error',
                        title: 'ไม่สามารถประกอบชุดกระเช้าได้',
                        message: err.message,
                        duration: 5000
                    });
                } else {
                    alert(err.message);
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = origText;
                }
            }
        }

        function editInBuilder() {
            if (!activeModalSet) return;
            const s = activeModalSet;
            sessionStorage.setItem('MAM_CUSTOM_BUILDER_DRAFT', JSON.stringify({
                edit_id: s.id,
                source_code: s.code,
                code: s.code,
                name: s.name,
                theme: s.theme,
                packaging_desc: s.packaging_desc,
                ribbon_desc: s.ribbon_desc,
                selling_price: s.selling_price,
                cost_price: s.cost_price,
                image_url: s.image_url,
                items: s.items || []
            }));
            window.location.href = `gift-set-builder.html?edit_id=${encodeURIComponent(s.id)}`;
        }

        function duplicateToBuilder() {
            if (!activeModalSet) return;
            const s = activeModalSet;
            sessionStorage.setItem('MAM_CUSTOM_BUILDER_DRAFT', JSON.stringify({
                source_code: s.code,
                name: `${s.name} (Custom)`,
                theme: s.theme,
                packaging_desc: s.packaging_desc,
                ribbon_desc: s.ribbon_desc,
                selling_price: s.selling_price,
                cost_price: s.cost_price,
                items: s.items || []
            }));
            window.location.href = `gift-set-builder.html?from_hmp=${encodeURIComponent(s.code)}`;
        }

        async function deleteCurrentGiftSet() {
            if (!activeModalSet) return;
            const s = activeModalSet;
            if (!confirm(`ยืนยันการลบชุดกระเช้า [${s.code}] "${s.name}" ออกจากแคตตาล็อกหรือไม่?`)) return;

            try {
                const res = await fetch(`/api/gift-sets/${s.id}`, { method: 'DELETE' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'ลบชุดกระเช้าไม่สำเร็จ');

                closeBomModal();
                if (typeof window.showToast === 'function') {
                    window.showToast({
                        type: 'success',
                        title: 'ลบชุดกระเช้าสำเร็จ',
                        message: `ลบชุด [${s.code}] "${s.name}" ออกจากระบบเรียบร้อยแล้ว`,
                        duration: 3000
                    });
                }
                await fetchGiftSets();
            } catch (err) {
                if (typeof window.showToast === 'function') {
                    window.showToast({ type: 'error', title: 'ลบไม่สำเร็จ', message: err.message });
                } else {
                    alert(err.message);
                }
            }
        }

        function closeBomDropdowns() {
            document.querySelectorAll('.bom-dropdown-menu.open').forEach(m => m.classList.remove('open'));
        }

        function toggleBomDropdown(menuId, event) {
            if (event) event.stopPropagation();
            const target = document.getElementById(menuId);
            if (!target) return;
            const willOpen = !target.classList.contains('open');
            closeBomDropdowns();
            if (willOpen) target.classList.add('open');
        }

        function closeBomModal() {
            closeBomDropdowns();
            document.getElementById('bomModal').style.display = 'none';
        }

        const DOC_EDITOR_ROUTES = {
            QUOTATION: '../documents/quotation-new.html',
            BILLING_NOTE: '../documents/billing-note-new.html',
            INVOICE: '../documents/invoice-new.html',
            RECEIPT: '../documents/cash-invoice-new.html',
            CASH_SALE: '../documents/cash-sale-new.html'
        };

        function goToDocument(docType, code, name, price, qty = 1, includeItems = true) {
            const route = DOC_EDITOR_ROUTES[docType] || DOC_EDITOR_ROUTES.QUOTATION;
            const safeQty = Math.max(1, parseInt(qty, 10) || 1);
            const includeFlag = includeItems ? '1' : '0';
            sessionStorage.setItem('MAM_SELECTED_HAMPER', JSON.stringify({
                code: code,
                name: name,
                price: price,
                qty: safeQty,
                includeItems: Boolean(includeItems)
            }));
            window.location.href = `${route}?prefill_hmp=${encodeURIComponent(code)}&prefill_qty=${safeQty}&include_items=${includeFlag}`;
        }

        function exportActiveSetToDoc(docType) {
            if (!activeModalSet) return;
            closeBomDropdowns();
            const qty = Math.max(1, parseInt(document.getElementById('bomSimulateQtyInput')?.value, 10) || 1);
            const includeItems = document.getElementById('chkIncludeHamperItems')?.checked !== false;
            goToDocument(docType, activeModalSet.code, activeModalSet.name, Number(activeModalSet.selling_price) || 0, qty, includeItems);
        }

        function goToQuotation(code, name, price) {
            goToDocument('QUOTATION', code, name, price, 1);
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
