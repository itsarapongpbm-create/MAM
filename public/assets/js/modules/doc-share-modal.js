/**
 * Shared Document Online Share & Customer Delivery Modal (Phase 5)
 * - Replaces legacy /documents/print.html copy links (which require login)
 * - Generates signed public links (/documents/shared.html?token=...) via POST /api/documents/:id/share
 * - Sends directly to customer Email / LINE via POST /api/documents/:id/send
 * - Lists active links (view counts, online approval status) and allows revoking links
 */

(function initDocShareModalModule() {
    if (typeof window === 'undefined' || window.__mamDocShareModalLoaded) return;
    window.__mamDocShareModalLoaded = true;

    const esc = (s) => String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    function ensureModalDom() {
        let modal = document.getElementById('mamDocShareModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'mamDocShareModal';
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:none;align-items:center;justify-content:center;z-index:10050;padding:16px;';
        modal.innerHTML = `
            <div style="background:#fff;width:100%;max-width:580px;max-height:90vh;overflow-y:auto;border-radius:14px;padding:24px;box-shadow:0 24px 55px rgba(15,23,42,0.24);font-family:'Prompt','Inter',sans-serif;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid #e2e8f0;">
                    <div>
                        <h3 id="dsmTitle" style="margin:0;font-size:17px;color:#0f172a;">แชร์และส่งเอกสารให้ลูกค้า</h3>
                        <div id="dsmSub" style="font-size:12.5px;color:#64748b;margin-top:2px;">ลิงก์ออนไลน์ปลอดภัย — ลูกค้าเปิดดู พิมพ์ PDF และกดอนุมัติใบเสนอราคาได้โดยไม่ต้องล็อกอิน</div>
                    </div>
                    <button type="button" id="dsmCloseBtn" style="border:none;background:none;font-size:22px;cursor:pointer;color:#64748b;line-height:1;">&times;</button>
                </div>

                <div id="dsmAlert" style="display:none;padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:14px;"></div>

                <!-- Section 1: Generate / Copy Signed Link -->
                <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:16px;">
                    <div style="font-size:13.5px;font-weight:600;color:#1e293b;margin-bottom:10px;">1. สร้างลิงก์แชร์ออนไลน์ (Signed Public Link)</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
                        <label style="font-size:12.5px;color:#475569;">อายุลิงก์:</label>
                        <select id="dsmExpiresDays" style="height:36px;padding:0 10px;border:1px solid #cbd5e1;border-radius:8px;font-family:inherit;font-size:13px;">
                            <option value="7">7 วัน</option>
                            <option value="14">14 วัน</option>
                            <option value="30" selected>30 วัน</option>
                            <option value="90">90 วัน</option>
                        </select>
                        <button type="button" id="dsmCreateLinkBtn" style="height:36px;padding:0 14px;border-radius:8px;border:none;background:#7D0A0A;color:#fff;font-weight:600;font-size:13px;cursor:pointer;font-family:inherit;">+ สร้างลิงก์แชร์</button>
                    </div>
                    <div id="dsmGeneratedWrap" style="display:none;">
                        <div style="display:flex;gap:8px;align-items:center;">
                            <input type="text" id="dsmGeneratedUrl" readonly style="flex:1;height:36px;padding:0 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;font-size:12.5px;color:#0f172a;">
                            <button type="button" id="dsmCopyBtn" style="height:36px;padding:0 12px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;font-weight:600;font-size:12.5px;cursor:pointer;font-family:inherit;">คัดลอก</button>
                            <a id="dsmOpenLink" href="#" target="_blank" style="height:36px;padding:0 12px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;font-weight:600;font-size:12.5px;text-decoration:none;color:#1e293b;display:inline-flex;align-items:center;">เปิดดู</a>
                        </div>
                    </div>
                </div>

                <!-- Section 2: Send Directly via Email / LINE -->
                <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:16px;">
                    <div style="font-size:13.5px;font-weight:600;color:#1e293b;margin-bottom:10px;">2. ส่งลิงก์เอกสารให้ลูกค้าโดยตรง (Email / LINE)</div>
                    <form id="dsmSendForm" style="display:flex;flex-direction:column;gap:10px;">
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;">อีเมลลูกค้า</label>
                                <input type="email" id="dsmEmail" placeholder="customer@company.com" style="width:100%;height:36px;padding:0 10px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;font-family:inherit;font-size:13px;">
                            </div>
                            <div>
                                <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;">LINE User ID (ถ้ามี)</label>
                                <input type="text" id="dsmLineId" placeholder="Uxxxxxxxxxxxxxxxx" style="width:100%;height:36px;padding:0 10px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;font-family:inherit;font-size:13px;">
                            </div>
                        </div>
                        <div>
                            <label style="display:block;font-size:12px;color:#475569;margin-bottom:4px;">ข้อความแนบ (ไม่บังคับ)</label>
                            <textarea id="dsmMessage" rows="2" placeholder="เรียนคุณลูกค้า ขอส่งเอกสารฉบับนี้เพื่อตรวจสอบและพิจารณาครับ" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;font-family:inherit;font-size:13px;"></textarea>
                        </div>
                        <div style="display:flex;justify-content:flex-end;">
                            <button type="submit" id="dsmSendBtn" style="height:36px;padding:0 16px;border-radius:8px;border:none;background:#059669;color:#fff;font-weight:600;font-size:13px;cursor:pointer;font-family:inherit;">ส่งเอกสารให้ลูกค้า</button>
                        </div>
                    </form>
                </div>

                <!-- Section 3: Active Share History -->
                <div>
                    <div style="font-size:13px;font-weight:600;color:#475569;margin-bottom:8px;">ประวัติลิงก์ที่สร้างไว้</div>
                    <div id="dsmHistoryList" style="font-size:12.5px;color:#64748b;">กำลังโหลด...</div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => { modal.style.display = 'none'; };
        modal.querySelector('#dsmCloseBtn').addEventListener('click', close);
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

        modal.querySelector('#dsmCopyBtn').addEventListener('click', async () => {
            const url = modal.querySelector('#dsmGeneratedUrl').value;
            if (!url) return;
            try {
                await navigator.clipboard.writeText(url);
                showDsmAlert('คัดลอกลิงก์แชร์ลงคลิปบอร์ดเรียบร้อยแล้ว!', true);
            } catch (_) {
                prompt('คัดลอกลิงก์แชร์เอกสาร:', url);
            }
        });

        modal.querySelector('#dsmCreateLinkBtn').addEventListener('click', async () => {
            const docId = modal.dataset.docId;
            if (!docId) return;
            const days = Number(modal.querySelector('#dsmExpiresDays').value) || 30;
            try {
                const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/share`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ expires_days: days })
                });
                const data = await res.json();
                if (!res.ok) return showDsmAlert(data.error || 'สร้างลิงก์แชร์ไม่สำเร็จ');
                modal.querySelector('#dsmGeneratedUrl').value = data.share_url;
                modal.querySelector('#dsmOpenLink').href = data.share_url;
                modal.querySelector('#dsmGeneratedWrap').style.display = 'block';
                showDsmAlert('สร้างลิงก์แชร์ออนไลน์เรียบร้อยแล้ว (คัดลอกส่งให้ลูกค้าได้ทันที)', true);
                loadShareHistory(docId);
            } catch (err) {
                showDsmAlert('เกิดข้อผิดพลาด: ' + err.message);
            }
        });

        modal.querySelector('#dsmSendForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const docId = modal.dataset.docId;
            if (!docId) return;
            const email = modal.querySelector('#dsmEmail').value.trim();
            const line_user_id = modal.querySelector('#dsmLineId').value.trim();
            const message = modal.querySelector('#dsmMessage').value.trim();
            const expires_days = Number(modal.querySelector('#dsmExpiresDays').value) || 30;

            if (!email && !line_user_id) {
                return showDsmAlert('กรุณากรอกอีเมลลูกค้า หรือ LINE User ID อย่างน้อย 1 ช่องทาง');
            }

            const btn = modal.querySelector('#dsmSendBtn');
            btn.disabled = true;
            btn.textContent = 'กำลังส่ง...';
            try {
                const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/send`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, line_user_id, message, expires_days })
                });
                const data = await res.json();
                if (!res.ok) {
                    showDsmAlert(data.error || 'ไม่สามารถส่งเอกสารได้');
                } else {
                    if (data.share_url) {
                        modal.querySelector('#dsmGeneratedUrl').value = data.share_url;
                        modal.querySelector('#dsmOpenLink').href = data.share_url;
                        modal.querySelector('#dsmGeneratedWrap').style.display = 'block';
                    }
                    showDsmAlert(data.message || 'ส่งเอกสารให้ลูกค้าเรียบร้อยแล้ว', true);
                    loadShareHistory(docId);
                }
            } catch (err) {
                showDsmAlert('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err.message);
            } finally {
                btn.disabled = false;
                btn.textContent = 'ส่งเอกสารให้ลูกค้า';
            }
        });

        return modal;
    }

    function showDsmAlert(msg, isSuccess = false) {
        const el = document.getElementById('dsmAlert');
        if (!el) return;
        el.textContent = msg;
        el.style.display = 'block';
        el.style.background = isSuccess ? '#ecfdf5' : '#fef2f2';
        el.style.color = isSuccess ? '#065f46' : '#991b1b';
        el.style.border = isSuccess ? '1px solid #a7f3d0' : '1px solid #fecaca';
    }

    async function loadShareHistory(docId) {
        const listEl = document.getElementById('dsmHistoryList');
        if (!listEl) return;
        listEl.textContent = 'กำลังโหลด...';
        try {
            const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/shares`);
            if (!res.ok) {
                listEl.textContent = 'ไม่สามารถโหลดประวัติลิงก์ได้';
                return;
            }
            const rows = await res.json();
            if (!Array.isArray(rows) || rows.length === 0) {
                listEl.textContent = 'ยังไม่มีลิงก์แชร์ที่สร้างไว้สำหรับเอกสารนี้';
                return;
            }
            listEl.innerHTML = rows.map(r => {
                const revoked = Boolean(r.revoked_at);
                const expired = r.expires_at && new Date(r.expires_at).getTime() < Date.now();
                const statusBadge = revoked
                    ? '<span style="color:#dc2626;font-weight:600;">ยกเลิกแล้ว</span>'
                    : (expired ? '<span style="color:#d97706;font-weight:600;">หมดอายุ</span>' : '<span style="color:#059669;font-weight:600;">ใช้งานได้</span>');
                const approvedTxt = r.customer_approved_at
                    ? ` · <strong style="color:#059669;">ลูกค้าอนุมัติแล้ว (${esc(r.customer_approver_name || '')})</strong>`
                    : '';
                const revokeBtn = (!revoked && !expired)
                    ? `<button type="button" class="dsm-revoke-btn" data-share-id="${r.id}" style="padding:3px 9px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:6px;font-size:11.5px;cursor:pointer;font-family:inherit;">เพิกถอน</button>`
                    : '';
                return `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid #f1f5f9;border-radius:8px;margin-bottom:6px;background:#fff;">
                        <div>
                            <div>ลิงก์ #${r.id} · ${statusBadge} · เปิดดู ${Number(r.view_count) || 0} ครั้ง${approvedTxt}</div>
                            <div style="font-size:11.5px;color:#94a3b8;">หมดอายุ: ${esc((r.expires_at || '').slice(0, 10))} · สร้างโดย ${esc(r.created_by_name || '-')}</div>
                        </div>
                        ${revokeBtn}
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.dsm-revoke-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    if (!confirm('ยืนยันเพิกถอนลิงก์แชร์นี้? (ลูกค้าจะไม่สามารถเปิดดูผ่านลิงก์เดิมได้อีก)')) return;
                    const sid = btn.dataset.shareId;
                    const r = await fetch(`/api/documents/${encodeURIComponent(docId)}/shares/${encodeURIComponent(sid)}`, { method: 'DELETE' });
                    if (r.ok) {
                        showDsmAlert('เพิกถอนลิงก์แชร์เรียบร้อยแล้ว', true);
                        loadShareHistory(docId);
                    }
                });
            });
        } catch (_) {
            listEl.textContent = 'ไม่สามารถโหลดประวัติลิงก์ได้';
        }
    }

    async function openDocShareModal(docId, docNumber = '') {
        const modal = ensureModalDom();
        modal.dataset.docId = String(docId);
        modal.querySelector('#dsmTitle').textContent = `แชร์และส่งเอกสาร ${docNumber || `#${docId}`}`;
        modal.querySelector('#dsmAlert').style.display = 'none';
        modal.querySelector('#dsmGeneratedWrap').style.display = 'none';
        modal.querySelector('#dsmGeneratedUrl').value = '';
        modal.querySelector('#dsmEmail').value = '';
        modal.querySelector('#dsmLineId').value = '';
        modal.querySelector('#dsmMessage').value = '';
        modal.style.display = 'flex';

        loadShareHistory(docId);
    }

    window.openDocShareModal = openDocShareModal;
    // Override legacy shareDocument(docNum, id) seamlessly
    window.shareDocument = function (docNum, id) {
        return openDocShareModal(id, docNum);
    };
})();
