/**
 * FlowAccount Advance - Global Standard Navigation Bar Component
 * MAM DESIGN AND SERVICE CO., LTD.
 *
 * Provides a unified, consistent top header across all pages with:
 * - Fixed 64px height and responsive flexbox alignment
 * - Universal company brand identity and logo
 * - Responsive sidebar toggle (desktop collapse & mobile drawer)
 * - User profile dropdown with live user session sync
 * - Notification bell and help/guide shortcuts
 */

(function () {
    'use strict';

    if (window.__MAM_GLOBAL_NAVBAR_LOADED__) return;
    window.__MAM_GLOBAL_NAVBAR_LOADED__ = true;

    // Golden HTML template for the Top Navbar
    const GLOBAL_NAVBAR_HTML = `
        <div class="nav-left">
            <button class="btn-toggle-sidebar" id="toggleSidebarBtn" aria-label="Toggle menu" title="เปิด/ปิด เมนูด้านข้าง">
                <svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2" fill="none">
                    <line x1="3" y1="12" x2="21" y2="12"></line>
                    <line x1="3" y1="6" x2="21" y2="6"></line>
                    <line x1="3" y1="18" x2="21" y2="18"></line>
                </svg>
            </button>
            <a href="/dashboard/index.html" class="topbar-logo" title="หน้าหลักภาพรวมธุรกิจ">
                <img src="/assets/images/mam-logo.png" alt="MAM DESIGN AND SERVICE" style="height: 38px; width: auto; object-fit: contain;">
            </a>
            <div class="topbar-divider"></div>
            <div class="topbar-company-info">
                <span class="topbar-company-name" id="topbarCompanyName">บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด</span>
                <span class="badge-advance">INTERNAL CRM</span>
            </div>
        </div>

        <div class="nav-right">
            <!-- Notification Bell -->
            <button class="icon-button" id="topbarNotificationBtn" title="การแจ้งเตือน">
                <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                </svg>
                <span class="notification-badge" id="topbarNotificationBadge" style="display: none;">0</span>
            </button>

            <!-- Help & Support -->
            <button class="icon-button" id="topbarHelpBtn" title="ช่วยเหลือ / คู่มือ">
                <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none">
                    <circle cx="12" cy="12" r="10"></circle>
                    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
                    <line x1="12" y1="17" x2="12.01" y2="17"></line>
                </svg>
            </button>

            <div class="topbar-divider"></div>

            <!-- User Menu -->
            <div class="user-profile-menu">
                <button class="user-avatar-btn" id="userMenuBtn" type="button" aria-expanded="false" title="โปรไฟล์ผู้ใช้งาน">
                    <img src="https://ui-avatars.com/api/?name=Itsarapong+Po&background=7D0A0A&color=fff&size=64" alt="User Avatar" class="user-avatar-img" id="topbarUserAvatar">
                    <span class="user-display-name" id="topbarUserDisplayName">คุณอิศรพงศ์ โพธิ์งาม</span>
                    <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                </button>
                <div class="user-dropdown-menu" id="userDropdownContent">
                    <div class="user-dropdown-header">
                        <strong id="dropdownUserFullName">Itsarapong P.</strong>
                        <small id="dropdownUserEmail">itsarapong@mamdesign.co.th</small>
                    </div>
                    <a href="/settings/users.html" class="dropdown-item">
                        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
                        <span>จัดการผู้ใช้งานและสิทธิ์</span>
                    </a>
                    <a href="/admin-web/settings.html" class="dropdown-item" id="openCompanyInfoLink">
                        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"></rect><line x1="9" y1="22" x2="9" y2="22.01"></line><line x1="15" y1="22" x2="15" y2="22.01"></line><line x1="9" y1="6" x2="9" y2="6.01"></line><line x1="15" y1="6" x2="15" y2="6.01"></line><line x1="9" y1="10" x2="9" y2="10.01"></line><line x1="15" y1="10" x2="15" y2="10.01"></line><line x1="9" y1="14" x2="9" y2="14.01"></line><line x1="15" y1="14" x2="15" y2="14.01"></line><line x1="9" y1="18" x2="9" y2="18.01"></line><line x1="15" y1="18" x2="15" y2="18.01"></line></svg>
                        <span>ข้อมูลองค์กร (MAM DESIGN AND SERVICE)</span>
                    </a>
                    <div class="dropdown-divider"></div>
                    <a href="/auth/login.html" class="dropdown-item text-danger" id="topbarLogoutBtn">
                        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
                        <span>ออกจากระบบ (Logout)</span>
                    </a>
                </div>
            </div>
        </div>
    `;

    function initGlobalNavbar() {
        const topNavbar = document.querySelector('header.top-navbar');
        if (!topNavbar) return;

        const existingSmtpPill = topNavbar.querySelector('#smtpStatusPill');
        const smtpPillClone = existingSmtpPill ? existingSmtpPill.cloneNode(true) : null;

        // If the navbar is missing critical elements (like dropdown or user menu), standardize it
        const hasCompleteNav = topNavbar.querySelector('#userDropdownContent') &&
                               topNavbar.querySelector('#topbarNotificationBtn') &&
                               topNavbar.querySelector('#topbarHelpBtn');

        if (!hasCompleteNav) {
            topNavbar.innerHTML = GLOBAL_NAVBAR_HTML;
            if (smtpPillClone) {
                const navRight = topNavbar.querySelector('.nav-right');
                if (navRight) {
                    navRight.insertBefore(smtpPillClone, navRight.firstChild);
                }
            }
        } else {
            const notifBadge = topNavbar.querySelector('.notification-badge');
            if (notifBadge && notifBadge.textContent.trim() === '3') {
                notifBadge.textContent = '0';
                notifBadge.style.display = 'none';
            }
        }

        // Attach event listeners safely
        setupSidebarToggle();
        setupUserDropdown();
        setupTopbarActionButtons();
        setupLogout();
        syncUserData();
        syncCompanyData();

        if (typeof window.applyRolePermissions === 'function') {
            window.applyRolePermissions();
        }
        if (typeof window.updateSidebarPendingBadges === 'function') {
            window.updateSidebarPendingBadges();
        }
    }

    function openBuiltInCompanyModal() {
        let modal = document.getElementById('mamGlobalCompanyModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'mamGlobalCompanyModal';
            modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);z-index:10050;display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(3px);';
            modal.innerHTML = `
                <div style="background:#ffffff;border-radius:14px;width:100%;max-width:560px;box-shadow:0 24px 48px rgba(15,23,42,0.25);overflow:hidden;font-family:var(--font-main, \'Prompt\', sans-serif);">
                    <div style="padding:16px 20px;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;background:#f8fafc;">
                        <h3 style="margin:0;font-size:16px;font-weight:700;color:#0f172a;">ข้อมูลองค์กร (Company Profile)</h3>
                        <button type="button" id="closeMamCompanyModal" style="background:none;border:none;font-size:20px;color:#64748b;cursor:pointer;line-height:1;">&times;</button>
                    </div>
                    <form id="mamGlobalCompanyForm" style="padding:20px;display:flex;flex-direction:column;gap:12px;">
                        <div>
                            <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">ชื่อบริษัท (ภาษาไทย) *</label>
                            <input type="text" id="compModalName" required style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                        </div>
                        <div>
                            <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">ชื่อบริษัท (ภาษาอังกฤษ)</label>
                            <input type="text" id="compModalNameEn" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                            <div>
                                <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">เลขประจำตัวผู้เสียภาษี (13 หลัก)</label>
                                <input type="text" id="compModalTaxId" maxlength="13" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                            </div>
                            <div>
                                <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">สาขา</label>
                                <input type="text" id="compModalBranch" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                            </div>
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                            <div>
                                <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">เบอร์โทรศัพท์</label>
                                <input type="text" id="compModalPhone" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                            </div>
                            <div>
                                <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">อีเมล</label>
                                <input type="email" id="compModalEmail" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;">
                            </div>
                        </div>
                        <div>
                            <label style="display:block;font-size:12.5px;font-weight:600;color:#334155;margin-bottom:4px;">ที่อยู่จดทะเบียน</label>
                            <textarea id="compModalAddress" rows="2" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;box-sizing:border-box;resize:vertical;"></textarea>
                        </div>
                        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px;padding-top:12px;border-top:1px solid #e2e8f0;">
                            <button type="button" id="cancelMamCompanyModal" style="padding:8px 16px;border:1px solid #cbd5e1;background:#ffffff;color:#475569;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;">ยกเลิก</button>
                            <button type="submit" style="padding:8px 18px;border:none;background:#7D0A0A;color:#ffffff;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;">บันทึกข้อมูลองค์กร</button>
                        </div>
                    </form>
                </div>
            `;
            document.body.appendChild(modal);

            const close = () => { modal.style.display = 'none'; };
            modal.querySelector('#closeMamCompanyModal').addEventListener('click', close);
            modal.querySelector('#cancelMamCompanyModal').addEventListener('click', close);
            modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

            modal.querySelector('#mamGlobalCompanyForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const payload = {
                    name: document.getElementById('compModalName').value.trim(),
                    name_en: document.getElementById('compModalNameEn').value.trim(),
                    tax_id: document.getElementById('compModalTaxId').value.trim(),
                    branch: document.getElementById('compModalBranch').value.trim(),
                    phone: document.getElementById('compModalPhone').value.trim(),
                    email: document.getElementById('compModalEmail').value.trim(),
                    address: document.getElementById('compModalAddress').value.trim()
                };
                try {
                    const res = await fetch('/api/company', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                    if (!res.ok) throw new Error('บันทึกไม่สำเร็จ');
                    sessionStorage.setItem('MAM_COMPANY_NAME', payload.name);
                    const nameEl = document.getElementById('topbarCompanyName');
                    if (nameEl && payload.name) nameEl.textContent = payload.name;
                    close();
                    if (typeof window.showToast === 'function') {
                        window.showToast('บันทึกสำเร็จ', 'อัปเดตข้อมูลองค์กรเรียบร้อยแล้ว', 'success');
                    } else {
                        alert('บันทึกข้อมูลองค์กรเรียบร้อยแล้ว');
                    }
                } catch (err) {
                    alert('เกิดข้อผิดพลาด: ' + err.message);
                }
            });
        }

        modal.style.display = 'flex';
        fetch('/api/company')
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (!data) return;
                document.getElementById('compModalName').value = data.name || data.name_th || '';
                document.getElementById('compModalNameEn').value = data.name_en || '';
                document.getElementById('compModalTaxId').value = data.tax_id || '';
                document.getElementById('compModalBranch').value = data.branch || 'สำนักงานใหญ่';
                document.getElementById('compModalPhone').value = data.phone || '';
                document.getElementById('compModalEmail').value = data.email || '';
                document.getElementById('compModalAddress').value = data.address || '';
            })
            .catch(() => {});
    }

    function setupTopbarActionButtons() {
        const companyInfoLink = document.getElementById('openCompanyInfoLink');
        if (companyInfoLink && !companyInfoLink.dataset.wired) {
            companyInfoLink.dataset.wired = '1';
            companyInfoLink.addEventListener('click', (e) => {
                const companyModal = document.getElementById('companyInfoModal') || document.getElementById('companyModal');
                if (companyModal) {
                    e.preventDefault();
                    companyModal.style.display = 'flex';
                    return;
                }
                e.preventDefault();
                const dropdown = document.getElementById('userDropdownContent');
                if (dropdown) dropdown.classList.remove('show');
                openBuiltInCompanyModal();
            });
        }

        const notifBtn = document.getElementById('topbarNotificationBtn') ||
                         document.querySelector('header.top-navbar button.icon-button[title*="แจ้งเตือน"]');
        if (notifBtn && !notifBtn.dataset.wired) {
            notifBtn.dataset.wired = '1';
            setupNotificationCenter(notifBtn);
        }

        const helpBtn = document.getElementById('topbarHelpBtn');
        if (helpBtn && !helpBtn.dataset.wired) {
            helpBtn.dataset.wired = '1';
            helpBtn.addEventListener('click', (e) => {
                e.preventDefault();
                alert('คู่มือการใช้งานระบบ MAM DESIGN AND SERVICE CRM\n\n• เอกสารการขาย: สร้างใบเสนอราคา ใบวางบิล ใบกำกับภาษี ใบเสร็จรับเงิน\n• จัดซื้อ & ค่าใช้จ่าย: สร้างใบสั่งซื้อ (PO) และบันทึกค่าใช้จ่าย\n• การเงิน / ธนาคาร: บริหารบัญชีธนาคาร โอนเงิน และกระทบยอด\n• เงินเดือน (Payrolls): จัดการพนักงาน จ่ายเงินเดือน ออกสลิป และ สปส. 1-10\n• ติดต่อฝ่ายไอที/ผู้ดูแลระบบ: 02-415-1946');
            });
        }
    }

    function setupNotificationCenter(notifBtn) {
        window.__MAM_NOTIF_CENTER_ACTIVE__ = true;

        let notifData = { total: 0, countsByCategory: {}, isFinanceAllowed: false, items: [] };
        let activeTab = 'ALL';

        function getReadStorageKey() {
            try {
                const raw = localStorage.getItem('flowUser') || sessionStorage.getItem('currentUser') || localStorage.getItem('user');
                const u = raw ? JSON.parse(raw) : null;
                return `mamReadNotifs_${u && u.id ? u.id : 'default'}`;
            } catch (_) {
                return 'mamReadNotifs_default';
            }
        }

        function getReadSet() {
            try {
                const arr = JSON.parse(localStorage.getItem(getReadStorageKey()) || '[]');
                return new Set(Array.isArray(arr) ? arr : []);
            } catch (_) {
                return new Set();
            }
        }

        function saveReadSet(set) {
            try {
                const activeIds = new Set((notifData.items || []).map(it => it.id));
                const pruned = Array.from(set).filter(id => activeIds.size === 0 || activeIds.has(id));
                localStorage.setItem(getReadStorageKey(), JSON.stringify(pruned.slice(-200)));
            } catch (_) {}
        }

        function escHtml(s) {
            return String(s ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function categoryIconSvg(cat) {
            if (cat === 'ORDERS') {
                return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line></svg>';
            }
            if (cat === 'INVENTORY') {
                return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path></svg>';
            }
            if (cat === 'FINANCE') {
                return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"></rect><circle cx="12" cy="12" r="2"></circle></svg>';
            }
            return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';
        }

        function categoryLabel(cat) {
            if (cat === 'DOCUMENTS') return 'เอกสาร';
            if (cat === 'ORDERS') return 'ออเดอร์';
            if (cat === 'INVENTORY') return 'สต็อก';
            if (cat === 'FINANCE') return 'เงินเดือน/บัญชี';
            return 'ระบบ';
        }

        function updateBellBadge() {
            const readSet = getReadSet();
            const unreadCount = (notifData.items || []).filter(it => !readSet.has(it.id)).length;
            const badge = notifBtn.querySelector('.notification-badge') || document.querySelector('header.top-navbar .notification-badge');
            if (badge) {
                if (unreadCount > 0) {
                    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
                    badge.style.display = 'flex';
                } else {
                    badge.textContent = '0';
                    badge.style.display = 'none';
                }
            }
            const pill = document.getElementById('mamNotifUnreadPill');
            if (pill) {
                pill.textContent = unreadCount > 0 ? `${unreadCount} ใหม่` : 'อ่านครบแล้ว';
                pill.style.background = unreadCount > 0 ? '#fef2f2' : '#ecfdf5';
                pill.style.color = unreadCount > 0 ? '#dc2626' : '#059669';
                pill.style.borderColor = unreadCount > 0 ? '#fecaca' : '#a7f3d0';
            }
        }

        function ensurePopover() {
            let pop = document.getElementById('mamNotificationPopover');
            if (pop) return pop;
            pop = document.createElement('div');
            pop.id = 'mamNotificationPopover';
            pop.className = 'mam-notif-popover';
            pop.innerHTML = `
                <div class="mam-notif-header">
                    <h4>
                        <span>การแจ้งเตือน</span>
                        <span class="mam-notif-count-pill" id="mamNotifUnreadPill">0</span>
                    </h4>
                    <div class="mam-notif-header-actions">
                        <button type="button" class="mam-notif-link-btn" id="mamNotifRefreshBtn">รีเฟรช</button>
                        <button type="button" class="mam-notif-link-btn" id="mamNotifMarkAllBtn">อ่านทั้งหมด</button>
                    </div>
                </div>
                <div class="mam-notif-tabs" id="mamNotifTabs"></div>
                <div class="mam-notif-list" id="mamNotifList">
                    <div class="mam-notif-empty">กำลังโหลดรายการแจ้งเตือน...</div>
                </div>
                <div class="mam-notif-footer">
                    <a href="/dashboard/index.html" style="color:#0284c7;text-decoration:none;font-weight:600;">ดูภาพรวมธุรกิจ</a>
                    <button type="button" class="mam-notif-link-btn" id="mamNotifResetReadBtn" style="color:#64748b;font-weight:500;">แสดงทั้งหมดเป็นยังไม่อ่าน</button>
                </div>
            `;
            document.body.appendChild(pop);

            pop.querySelector('#mamNotifRefreshBtn').addEventListener('click', (e) => { e.stopPropagation(); fetchNotifications(true); });
            pop.querySelector('#mamNotifMarkAllBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                const readSet = getReadSet();
                (notifData.items || []).forEach(it => readSet.add(it.id));
                saveReadSet(readSet);
                renderPopover();
                updateBellBadge();
            });
            pop.querySelector('#mamNotifResetReadBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                localStorage.removeItem(getReadStorageKey());
                renderPopover();
                updateBellBadge();
            });

            return pop;
        }

        function renderPopover() {
            const pop = ensurePopover();
            const tabsEl = pop.querySelector('#mamNotifTabs');
            const listEl = pop.querySelector('#mamNotifList');
            const readSet = getReadSet();
            const counts = notifData.countsByCategory || {};

            const tabs = [
                { key: 'ALL', label: `ทั้งหมด (${notifData.total || 0})` },
                { key: 'DOCUMENTS', label: `เอกสาร (${counts.DOCUMENTS || 0})` },
                { key: 'ORDERS', label: `ออเดอร์ (${counts.ORDERS || 0})` },
                { key: 'INVENTORY', label: `สต็อก (${counts.INVENTORY || 0})` }
            ];
            if (notifData.isFinanceAllowed) {
                tabs.push({ key: 'FINANCE', label: `เงินเดือน/บัญชี (${counts.FINANCE || 0})` });
            }

            tabsEl.innerHTML = tabs.map(t =>
                `<button type="button" class="mam-notif-tab ${activeTab === t.key ? 'active' : ''}" data-tab="${t.key}">${t.label}</button>`
            ).join('');

            tabsEl.querySelectorAll('.mam-notif-tab').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    activeTab = btn.dataset.tab || 'ALL';
                    renderPopover();
                });
            });

            const filtered = (notifData.items || []).filter(it => activeTab === 'ALL' || it.category === activeTab);
            if (filtered.length === 0) {
                listEl.innerHTML = `
                    <div class="mam-notif-empty">
                        <div style="font-size:14px;font-weight:600;color:#475569;margin-bottom:4px;">ไม่มีรายการแจ้งเตือนค้างในหมวดนี้</div>
                        <div>ทุกอย่างเรียบร้อยดีครับ</div>
                    </div>`;
                return;
            }

            listEl.innerHTML = filtered.map(it => {
                const isUnread = !readSet.has(it.id);
                return `
                    <a href="${escHtml(it.href || '#')}" class="mam-notif-item ${isUnread ? 'unread' : ''}" data-notif-id="${escHtml(it.id)}">
                        <div class="mam-notif-icon ${escHtml(it.severity || 'info')}">${categoryIconSvg(it.category)}</div>
                        <div class="mam-notif-body">
                            <div class="mam-notif-title">${escHtml(it.title)}</div>
                            <div class="mam-notif-msg">${escHtml(it.message)}</div>
                            <div class="mam-notif-meta">
                                <span>${categoryLabel(it.category)}</span>
                                ${it.date ? `<span>• ${escHtml(it.date)}</span>` : ''}
                            </div>
                        </div>
                        ${isUnread ? '<span class="mam-notif-unread-dot" title="ยังไม่อ่าน"></span>' : ''}
                    </a>
                `;
            }).join('');

            listEl.querySelectorAll('.mam-notif-item').forEach(el => {
                el.addEventListener('click', () => {
                    const id = el.dataset.notifId;
                    if (id) {
                        const rs = getReadSet();
                        rs.add(id);
                        saveReadSet(rs);
                        updateBellBadge();
                    }
                });
            });
        }

        async function fetchNotifications(showLoading = false) {
            const pop = ensurePopover();
            if (showLoading) {
                const listEl = pop.querySelector('#mamNotifList');
                if (listEl) listEl.innerHTML = '<div class="mam-notif-empty">กำลังอัปเดตการแจ้งเตือน...</div>';
            }
            try {
                const res = await fetch('/api/dashboard/notifications');
                if (!res.ok) return;
                notifData = await res.json();
                updateBellBadge();
                if (pop.classList.contains('open')) {
                    renderPopover();
                }
            } catch (_) {}
        }

        notifBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const pop = ensurePopover();
            const willOpen = !pop.classList.contains('open');
            const userDropdown = document.getElementById('userDropdownContent');
            if (userDropdown) userDropdown.classList.remove('show');

            if (willOpen) {
                pop.classList.add('open');
                renderPopover();
                fetchNotifications(false);
            } else {
                pop.classList.remove('open');
            }
        });

        document.addEventListener('click', (e) => {
            const pop = document.getElementById('mamNotificationPopover');
            if (pop && pop.classList.contains('open') && e.target.isConnected && !pop.contains(e.target) && !notifBtn.contains(e.target)) {
                pop.classList.remove('open');
            }
        });

        // Initial load
        fetchNotifications(false);
        window.refreshMamNotifications = () => fetchNotifications(false);
    }

    function setupSidebarToggle() {
        const toggleBtn = document.getElementById('toggleSidebarBtn');
        const sidebarNav = document.getElementById('sidebarNav') || document.querySelector('.sidebar-nav');
        const appLayout = document.querySelector('.app-layout');

        if (!toggleBtn || !sidebarNav) return;

        // Clean existing listeners if any
        toggleBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (window.innerWidth <= 768) {
                // Mobile Drawer Toggle
                sidebarNav.classList.toggle('open');
                toggleMobileBackdrop(sidebarNav.classList.contains('open'), sidebarNav);
            } else {
                // Desktop Sidebar Collapse
                if (appLayout) {
                    appLayout.classList.toggle('sidebar-collapsed');
                }
                sidebarNav.classList.toggle('collapsed');
            }
        };
    }

    function toggleMobileBackdrop(show, sidebarNav) {
        let backdrop = document.getElementById('mamSidebarMobileBackdrop');
        if (show) {
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'mamSidebarMobileBackdrop';
                backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.5);z-index:105;backdrop-filter:blur(2px);';
                backdrop.onclick = () => {
                    sidebarNav.classList.remove('open');
                    toggleMobileBackdrop(false, sidebarNav);
                };
                document.body.appendChild(backdrop);
            }
            backdrop.style.display = 'block';
        } else if (backdrop) {
            backdrop.style.display = 'none';
        }
    }

    function setupUserDropdown() {
        const userBtn = document.getElementById('userMenuBtn');
        const dropdown = document.getElementById('userDropdownContent');

        if (!userBtn || !dropdown) return;

        userBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isOpen = dropdown.classList.contains('show');
            dropdown.classList.toggle('show');
            userBtn.setAttribute('aria-expanded', !isOpen);
        };

        // Click outside closes dropdown
        document.addEventListener('click', (e) => {
            if (!userBtn.contains(e.target) && !dropdown.contains(e.target)) {
                dropdown.classList.remove('show');
                userBtn.setAttribute('aria-expanded', 'false');
            }
        });
    }

    function setupLogout() {
        const logoutBtn = document.getElementById('topbarLogoutBtn');
        if (!logoutBtn) return;

        logoutBtn.onclick = (e) => {
            if (window.performLogout) {
                window.performLogout(e);
                return;
            }
            e.preventDefault();
            if (confirm('ยืนยันการออกจากระบบ (Logout)?')) {
                try {
                    localStorage.removeItem('flowUser');
                    localStorage.removeItem('flowToken');
                    localStorage.removeItem('user');
                    localStorage.removeItem('token');
                    localStorage.removeItem('flowaccount_user');
                    sessionStorage.clear();
                } catch (err) {
                    console.warn('Storage clear error:', err);
                }
                window.location.href = '/auth/login.html';
            }
        };
    }

    function syncUserData() {
        try {
            const rawUser = localStorage.getItem('flowUser') ||
                            sessionStorage.getItem('currentUser') || 
                            localStorage.getItem('user') || 
                            localStorage.getItem('flowaccount_user');
            if (!rawUser) return;

            const user = JSON.parse(rawUser);
            const nameEl = document.getElementById('topbarUserDisplayName');
            const fullEl = document.getElementById('dropdownUserFullName');
            const emailEl = document.getElementById('dropdownUserEmail');
            const avatarEl = document.getElementById('topbarUserAvatar');

            const displayName = user.name || user.fullName || user.username || 'คุณอิศรพงศ์ โพธิ์งาม';
            const email = user.email || 'itsarapong@mamdesign.co.th';

            const ROLE_BADGES = {
                ADMIN: { title: 'เจ้าของกิจการ (Admin)', badgeClass: 'badge-role-admin' },
                ACCOUNTANT: { title: 'นักบัญชี (Accountant)', badgeClass: 'badge-role-accountant' },
                SALES: { title: 'พนักงานขาย (Sales)', badgeClass: 'badge-role-sales' }
            };
            const roleInfo = ROLE_BADGES[user.role] || ROLE_BADGES.ADMIN;

            if (nameEl) {
                nameEl.innerHTML = `${displayName} <span class="role-badge-pill ${roleInfo.badgeClass}">${roleInfo.title}</span>`;
            }
            if (fullEl) fullEl.textContent = displayName;
            if (emailEl) emailEl.textContent = email;

            if (avatarEl && (user.avatar || displayName)) {
                const avatarSrc = user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7D0A0A&color=fff&size=64`;
                avatarEl.src = avatarSrc;
            }
        } catch (e) {
            // Ignore parse errors, keep defaults
        }
    }

    async function syncCompanyData() {
        try {
            const cachedName = sessionStorage.getItem('MAM_COMPANY_NAME');
            const nameEl = document.getElementById('topbarCompanyName');

            if (cachedName && nameEl) {
                nameEl.textContent = cachedName;
                return;
            }

            const res = await fetch('/api/company');
            if (res.ok) {
                const data = await res.json();
                const compName = data && (data.name || data.name_th);
                if (compName && nameEl) {
                    nameEl.textContent = compName;
                    sessionStorage.setItem('MAM_COMPANY_NAME', compName);
                }
            }
        } catch (e) {
            // Keep default company name
        }
    }

    function injectOmnichannelSidebarLink() {
        const sidebarMenu = document.querySelector('#sidebarNav .sidebar-menu, .sidebar-nav .sidebar-menu');
        if (!sidebarMenu) return;

        let link = sidebarMenu.querySelector('#sidebarChannelOrdersLink, a[href*="/orders/index.html"], a[href*="../orders/index.html"]');
        if (!link) {
            link = document.createElement('a');
            link.href = '/orders/index.html';
            link.className = 'menu-item';
            link.id = 'sidebarChannelOrdersLink';
            link.innerHTML = `
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none">
                    <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>
                    <line x1="3" y1="6" x2="21" y2="6"></line>
                    <path d="M16 10a4 4 0 0 1-8 0"></path>
                </svg>
                <span>ออเดอร์ออนไลน์</span>
                <span class="submenu-badge" id="sidebarPendingSlipBadge" style="display:none;margin-left:auto;background:#7D0A0A;color:#fff;padding:1px 7px;border-radius:10px;font-size:11px;">0</span>
            `;
            const firstMenuItem = sidebarMenu.querySelector('a.menu-item');
            if (firstMenuItem && firstMenuItem.nextSibling) {
                sidebarMenu.insertBefore(link, firstMenuItem.nextSibling);
            } else {
                sidebarMenu.appendChild(link);
            }
        }

        let chLink = sidebarMenu.querySelector('#sidebarChannelsLink, a[href*="/channels/index.html"], a[href*="../channels/index.html"]');
        if (!chLink) {
            chLink = document.createElement('a');
            chLink.href = '/channels/index.html';
            chLink.className = 'menu-item';
            chLink.id = 'sidebarChannelsLink';
            chLink.innerHTML = `
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none">
                    <circle cx="18" cy="5" r="3"></circle>
                    <circle cx="6" cy="12" r="3"></circle>
                    <circle cx="18" cy="19" r="3"></circle>
                    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
                </svg>
                <span>เชื่อมต่อช่องทางขาย</span>
            `;
            if (link.nextSibling) {
                sidebarMenu.insertBefore(chLink, link.nextSibling);
            } else {
                sidebarMenu.appendChild(chLink);
            }
        }
        if (window.location.pathname.includes('/channels/')) {
            chLink.classList.add('active');
        }

        if (window.location.pathname.includes('/orders/')) {
            link.classList.add('active');
            return;
        }

        fetch('/api/channel-orders/summary')
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                const pending = data && data.counts ? (Number(data.counts.SLIP_UPLOADED) || 0) : 0;
                const badge = document.getElementById('sidebarPendingSlipBadge');
                if (badge) {
                    badge.textContent = String(pending);
                    badge.style.display = pending > 0 ? 'inline-block' : 'none';
                }
            })
            .catch(() => {});
    }

    function injectFlowAccountSidebarAndModules() {
        const path = window.location.pathname.toLowerCase();
        const isDocsDir = path.includes('/documents/');
        const salesList = document.querySelector('#salesDropdownGroup .menu-dropdown-list');
        if (salesList) {
            const cnHref = isDocsDir ? 'credit-notes.html' : '../documents/credit-notes.html';
            const dnHref = isDocsDir ? 'debit-notes.html' : '../documents/debit-notes.html';
            if (!salesList.querySelector('a[href*="credit-notes.html"]')) {
                const aCn = document.createElement('a');
                aCn.href = cnHref;
                aCn.className = `submenu-item${path.includes('credit-notes') ? ' active' : ''}`;
                aCn.innerHTML = '<span>• ใบลดหนี้ (CN)</span>';
                salesList.appendChild(aCn);
            }
            if (!salesList.querySelector('a[href*="debit-notes.html"]')) {
                const aDn = document.createElement('a');
                aDn.href = dnHref;
                aDn.className = `submenu-item${path.includes('debit-notes') ? ' active' : ''}`;
                aDn.innerHTML = '<span>• ใบเพิ่มหนี้ (DN)</span>';
                salesList.appendChild(aDn);
            }
            if (path.includes('credit-notes') || path.includes('debit-notes')) {
                document.getElementById('salesDropdownGroup')?.classList.add('open');
                document.getElementById('salesDropdownToggle')?.classList.add('active');
            }
        }

        const purchaseList = document.querySelector('#purchaseDropdownGroup .menu-dropdown-list');
        if (purchaseList && !purchaseList.querySelector('a[href*="payment-vouchers.html"]')) {
            const pvHref = path.includes('/expenses/') ? 'payment-vouchers.html' : '../expenses/payment-vouchers.html';
            const aPv = document.createElement('a');
            aPv.href = pvHref;
            aPv.className = `submenu-item${path.includes('payment-vouchers') ? ' active' : ''}`;
            aPv.innerHTML = '<span>• เตรียมจ่ายเงิน (PV)</span>';
            purchaseList.appendChild(aPv);
            if (path.includes('payment-vouchers')) {
                document.getElementById('purchaseDropdownGroup')?.classList.add('open');
                document.getElementById('purchaseDropdownToggle')?.classList.add('active');
            }
        }

        // Auto-load shared FlowAccount modules on document & expense pages
        if (path.includes('/documents/') || path.includes('/expenses/') || path.includes('/withholding-tax/')) {
            const mods = [
                '/assets/js/modules/payment-modal.js?v=1',
                '/assets/js/modules/doc-history-drawer.js?v=1',
                '/assets/js/modules/combine-doc-modal.js?v=1',
                '/assets/js/modules/doc-share-modal.js?v=1',
                '/assets/js/modules/pagination-bar.js?v=1'
            ];
            mods.forEach(src => {
                const base = src.split('?')[0];
                if (!document.querySelector(`script[src*="${base}"]`)) {
                    const s = document.createElement('script');
                    s.src = src;
                    s.async = false;
                    document.body.appendChild(s);
                }
            });
        }

        // Auto-load Bulk CSV Import & Pagination modules on Contacts & Inventory pages
        if (path.includes('/contacts/') || path.includes('/inventory/')) {
            const dataMods = [
                '/assets/js/modules/pagination-bar.js?v=1',
                '/assets/js/modules/bulk-import-modal.js?v=1'
            ];
            dataMods.forEach(src => {
                const base = src.split('?')[0];
                if (!document.querySelector(`script[src*="${base}"]`)) {
                    const s = document.createElement('script');
                    s.src = src;
                    s.async = false;
                    document.body.appendChild(s);
                }
            });
        }
    }

    function injectChangePasswordFeature() {
        const dropdown = document.getElementById('userDropdownContent');
        if (!dropdown || dropdown.querySelector('#openChangePasswordLink')) return;

        const link = document.createElement('a');
        link.href = '#';
        link.id = 'openChangePasswordLink';
        link.className = 'dropdown-item';
        link.innerHTML = `
            <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
            <span>เปลี่ยนรหัสผ่าน</span>
        `;

        const divider = dropdown.querySelector('.dropdown-divider');
        if (divider) {
            dropdown.insertBefore(link, divider);
        } else {
            dropdown.appendChild(link);
        }

        link.addEventListener('click', (e) => {
            e.preventDefault();
            dropdown.classList.remove('show');
            openChangePasswordModal();
        });
    }

    function openChangePasswordModal() {
        let modal = document.getElementById('globalChangePasswordModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'globalChangePasswordModal';
            modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px;';
            modal.innerHTML = `
                <div style="background:#fff;width:100%;max-width:420px;border-radius:14px;padding:24px;box-shadow:0 20px 45px rgba(15,23,42,0.2);font-family:'Prompt',sans-serif;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                        <h3 style="margin:0;font-size:17px;color:#0f172a;">เปลี่ยนรหัสผ่าน</h3>
                        <button type="button" id="closeChangePwdBtn" style="border:none;background:none;font-size:20px;cursor:pointer;color:#64748b;">&times;</button>
                    </div>
                    <div id="changePwdAlert" style="display:none;padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:12px;"></div>
                    <form id="globalChangePwdForm">
                        <div style="margin-bottom:12px;">
                            <label style="display:block;font-size:13px;color:#475569;margin-bottom:4px;">รหัสผ่านปัจจุบัน</label>
                            <input type="password" id="curPwdInput" required style="width:100%;height:38px;padding:0 12px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;">
                        </div>
                        <div style="margin-bottom:12px;">
                            <label style="display:block;font-size:13px;color:#475569;margin-bottom:4px;">รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label>
                            <input type="password" id="newPwdInput" required minlength="8" style="width:100%;height:38px;padding:0 12px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;">
                        </div>
                        <div style="margin-bottom:16px;">
                            <label style="display:block;font-size:13px;color:#475569;margin-bottom:4px;">ยืนยันรหัสผ่านใหม่</label>
                            <input type="password" id="confirmNewPwdInput" required minlength="8" style="width:100%;height:38px;padding:0 12px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;">
                        </div>
                        <div style="display:flex;justify-content:flex-end;gap:8px;">
                            <button type="button" id="cancelChangePwdBtn" style="height:38px;padding:0 16px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-family:inherit;">ยกเลิก</button>
                            <button type="submit" style="height:38px;padding:0 18px;border-radius:8px;border:none;background:#7D0A0A;color:#fff;font-weight:600;cursor:pointer;font-family:inherit;">บันทึกรหัสผ่านใหม่</button>
                        </div>
                    </form>
                </div>
            `;
            document.body.appendChild(modal);

            const closeModal = () => { modal.style.display = 'none'; };
            modal.querySelector('#closeChangePwdBtn').addEventListener('click', closeModal);
            modal.querySelector('#cancelChangePwdBtn').addEventListener('click', closeModal);
            modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

            modal.querySelector('#globalChangePwdForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const alertBox = modal.querySelector('#changePwdAlert');
                const currentPassword = modal.querySelector('#curPwdInput').value;
                const newPassword = modal.querySelector('#newPwdInput').value;
                const confirmPassword = modal.querySelector('#confirmNewPwdInput').value;

                const showMsg = (txt, ok = false) => {
                    alertBox.textContent = txt;
                    alertBox.style.display = 'block';
                    alertBox.style.background = ok ? '#ecfdf5' : '#fef2f2';
                    alertBox.style.color = ok ? '#065f46' : '#991b1b';
                    alertBox.style.border = ok ? '1px solid #a7f3d0' : '1px solid #fecaca';
                };

                if (newPassword.length < 8) return showMsg('รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร');
                if (newPassword !== confirmPassword) return showMsg('รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน');

                try {
                    const res = await fetch('/api/auth/change-password', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ currentPassword, newPassword })
                    });
                    const data = await res.json();
                    if (!res.ok) return showMsg(data.error || 'ไม่สามารถเปลี่ยนรหัสผ่านได้');
                    if (data.token) localStorage.setItem('flowToken', data.token);
                    showMsg('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว!', true);
                    e.target.reset();
                    setTimeout(closeModal, 1200);
                } catch (err) {
                    showMsg('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err.message);
                }
            });
        }
        const alertBox = modal.querySelector('#changePwdAlert');
        if (alertBox) alertBox.style.display = 'none';
        modal.style.display = 'flex';
    }

    // Auto-run when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            initGlobalNavbar();
            injectOmnichannelSidebarLink();
            injectFlowAccountSidebarAndModules();
            injectChangePasswordFeature();
        });
    } else {
        initGlobalNavbar();
        injectOmnichannelSidebarLink();
        injectFlowAccountSidebarAndModules();
        injectChangePasswordFeature();
    }

    // Export to global scope
    window.initGlobalNavbar = initGlobalNavbar;
})();
