/**
 * MAM Omnichannel Channels, Shopee SKU Mapping & LINE Status Controller
 */
(function () {
    'use strict';

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function showToast(msg) {
        const el = document.getElementById('chToast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(el._timer);
        el._timer = setTimeout(() => el.classList.remove('show'), 4000);
    }

    async function loadMamSkuDatalist() {
        try {
            const res = await fetch('/api/gift-sets');
            if (!res.ok) return;
            const sets = await res.json();
            const list = document.getElementById('mamSkuList');
            if (!list) return;
            list.innerHTML = (sets || [])
                .map(s => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.code)} — ${escapeHtml(s.name)}</option>`)
                .join('');
        } catch (_) {}
    }

    async function loadStatuses() {
        const origin = window.location.origin;
        document.getElementById('lineWebhookUrl').textContent = `${origin}/api/line/webhook`;
        document.getElementById('shopeeWebhookUrl').textContent = `${origin}/api/shopee/webhook`;

        // LINE Status
        try {
            const r = await fetch('/api/line/status');
            const d = await r.json();
            const pill = document.getElementById('lineStatusPill');
            const desc = document.getElementById('lineStatusDesc');
            if (d.configured) {
                pill.textContent = 'พร้อมใช้งาน';
                pill.className = 'ch-pill ok';
                desc.textContent = `ตั้งค่า Token/Secret แล้ว • ออเดอร์จาก LINE สะสม ${d.lineOrdersCount || 0} รายการ`;
            } else {
                pill.textContent = 'รอตั้งค่า .env';
                pill.className = 'ch-pill warn';
                desc.textContent = 'เพิ่ม LINE_CHANNEL_ACCESS_TOKEN และ LINE_CHANNEL_SECRET ใน MAM/.env เพื่อเปิดรับ Webhook และแจ้งเตือนอัตโนมัติ';
            }
        } catch (_) {}

        // Shopee Status
        try {
            const r = await fetch('/api/shopee/status');
            const d = await r.json();
            const pill = document.getElementById('shopeeStatusPill');
            const desc = document.getElementById('shopeeStatusDesc');
            const btnDisconnect = document.getElementById('btnDisconnectShopee');

            if (d.connection && d.connection.status === 'CONNECTED') {
                pill.textContent = `เชื่อมต่อแล้ว (${d.env})`;
                pill.className = 'ch-pill ok';
                desc.textContent = `Shop ID: ${d.connection.shopId} • ผูก SKU แล้ว ${d.activeMappingsCount}/${d.mappingsCount} รายการ`;
                btnDisconnect.style.display = 'inline-flex';
            } else if (d.configured) {
                pill.textContent = `พร้อมเชื่อม (${d.env})`;
                pill.className = 'ch-pill warn';
                desc.textContent = `Partner ID: ${d.partnerId} พร้อมแล้ว กดปุ่มเชื่อมต่อร้าน Shopee เพื่อทำ OAuth2`;
                btnDisconnect.style.display = 'none';
            } else {
                pill.textContent = 'รอ Partner Key';
                pill.className = 'ch-pill warn';
                desc.textContent = 'ยังไม่ได้ตั้งค่า SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY (สามารถผูก SKU และทดสอบคำนวณสต็อกแบบ Dry-run ได้ทันที)';
                btnDisconnect.style.display = 'none';
            }
        } catch (_) {}
    }

    async function loadMappings() {
        const tbody = document.getElementById('mappingsTableBody');
        try {
            const res = await fetch('/api/shopee/mappings');
            const rows = await res.json();
            if (!rows || rows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:28px;color:#64748b;">ยังไม่มีรายการผูก SKU กับ Shopee กรุณาเพิ่มด้านบน</td></tr>';
                return;
            }

            tbody.innerHTML = rows.map(m => `
                <tr>
                    <td>
                        <div style="font-weight:600;color:#7D0A0A;font-family:monospace;">${escapeHtml(m.mam_sku)}</div>
                        <div style="font-size:11px;color:#64748b;">${escapeHtml(m.mam_product_name || '-')}</div>
                    </td>
                    <td style="font-family:monospace;">${escapeHtml(m.external_item_id)} : ${escapeHtml(m.external_model_id || '0')}</td>
                    <td>${escapeHtml(m.stock_mode)}</td>
                    <td>${m.buffer_stock} ชุด</td>
                    <td style="font-weight:600;">${m.last_synced_stock !== null && m.last_synced_stock !== undefined ? m.last_synced_stock : '-'}</td>
                    <td>
                        <div style="font-size:11.5px;color:${m.last_sync_error ? '#b45309' : '#166534'};">
                            ${escapeHtml(m.last_sync_error || (m.last_synced_at ? 'อัปเดตล่าสุด ' + String(m.last_synced_at).slice(0, 16).replace('T', ' ') : 'ยังไม่เคย Sync'))}
                        </div>
                    </td>
                    <td style="text-align:right;white-space:nowrap;">
                        <button type="button" class="ch-btn" data-sync-id="${m.id}">Sync</button>
                        <button type="button" class="ch-btn ch-btn-danger" data-del-id="${m.id}" style="margin-left:4px;">ลบ</button>
                    </td>
                </tr>
            `).join('');

            tbody.querySelectorAll('[data-sync-id]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    btn.disabled = true;
                    try {
                        const r = await fetch('/api/shopee/sync-stock', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ mapping_id: Number(btn.dataset.syncId) })
                        });
                        const data = await r.json();
                        const first = data.results && data.results[0];
                        showToast(first ? `คำนวณ/ส่งสต็อก ${first.sku} = ${first.pushedStock} (${first.mode || first.status})` : 'Sync เรียบร้อย');
                        await Promise.all([loadMappings(), loadLogs()]);
                    } catch (err) {
                        alert(err.message);
                    } finally {
                        btn.disabled = false;
                    }
                });
            });

            tbody.querySelectorAll('[data-del-id]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    if (!confirm('ยืนยันลบการผูก SKU รายการนี้?')) return;
                    await fetch(`/api/shopee/mappings/${btn.dataset.delId}`, { method: 'DELETE' });
                    showToast('ลบการผูก SKU เรียบร้อยแล้ว');
                    await Promise.all([loadStatuses(), loadMappings()]);
                });
            });
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
        }
    }

    async function loadLogs() {
        const tbody = document.getElementById('syncLogsTableBody');
        try {
            const res = await fetch('/api/shopee/logs?limit=40');
            const rows = await res.json();
            if (!rows || rows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:24px;color:#64748b;">ยังไม่มีประวัติการ Sync</td></tr>';
                return;
            }
            tbody.innerHTML = rows.map(l => `
                <tr>
                    <td style="font-size:11.5px;color:#64748b;white-space:nowrap;">${escapeHtml(String(l.created_at || '').slice(0, 19).replace('T', ' '))}</td>
                    <td><strong>${escapeHtml(l.channel)}</strong></td>
                    <td>${escapeHtml(l.direction)}</td>
                    <td style="font-family:monospace;font-size:11.5px;">${escapeHtml(l.mam_sku || l.external_ref || '-')}</td>
                    <td>${l.pushed_stock !== null && l.pushed_stock !== undefined ? l.pushed_stock : '-'}</td>
                    <td><span class="ch-pill ${l.status === 'SUCCESS' ? 'ok' : 'warn'}">${escapeHtml(l.status)}</span></td>
                    <td style="font-size:12px;">${escapeHtml(l.message || '-')}</td>
                </tr>
            `).join('');
        } catch (_) {}
    }

    function init() {
        document.getElementById('btnReloadAll').addEventListener('click', () => {
            loadStatuses();
            loadMappings();
            loadLogs();
            showToast('รีเฟรชข้อมูลช่องทางขายแล้ว');
        });

        document.getElementById('btnConnectShopee').addEventListener('click', async () => {
            try {
                const res = await fetch('/api/shopee/auth-url');
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'ยังไม่พร้อมเชื่อมต่อ Shopee');
                window.open(data.url, '_blank', 'noopener');
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('btnDisconnectShopee').addEventListener('click', async () => {
            if (!confirm('ยืนยันตัดการเชื่อมต่อร้าน Shopee?')) return;
            await fetch('/api/shopee/disconnect', { method: 'POST' });
            showToast('ตัดการเชื่อมต่อ Shopee แล้ว');
            loadStatuses();
        });

        document.getElementById('btnTestLine').addEventListener('click', async () => {
            try {
                const res = await fetch('/api/line/test-notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'ไม่สามารถส่งได้');
                showToast(data.result?.sent ? 'ส่งข้อความทดสอบเข้า LINE สำเร็จ' : `บันทึก Dry-run Log แล้ว (${data.result?.reason || 'รอตั้งค่า Token'})`);
                loadLogs();
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('btnSyncAllShopee').addEventListener('click', async () => {
            const btn = document.getElementById('btnSyncAllShopee');
            btn.disabled = true;
            try {
                const res = await fetch('/api/shopee/sync-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                const data = await res.json();
                showToast(`ประมวลผล Sync สต็อกทั้งหมด ${data.count || 0} รายการเรียบร้อย`);
                await Promise.all([loadMappings(), loadLogs()]);
            } catch (err) {
                alert(err.message);
            } finally {
                btn.disabled = false;
            }
        });

        document.getElementById('mappingForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const payload = {
                    mam_sku: document.getElementById('mapMamSku').value.trim().toUpperCase(),
                    external_item_id: document.getElementById('mapItemId').value.trim(),
                    external_model_id: document.getElementById('mapModelId').value.trim() || '0',
                    stock_mode: document.getElementById('mapStockMode').value,
                    buffer_stock: Number(document.getElementById('mapBuffer').value) || 0,
                    sync_enabled: true
                };
                const res = await fetch('/api/shopee/mappings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');
                document.getElementById('mapMamSku').value = '';
                document.getElementById('mapItemId').value = '';
                showToast('บันทึกการผูก SKU เรียบร้อยแล้ว');
                await Promise.all([loadStatuses(), loadMappings()]);
            } catch (err) {
                alert(err.message);
            }
        });

        loadMamSkuDatalist();
        loadStatuses();
        loadMappings();
        loadLogs();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
