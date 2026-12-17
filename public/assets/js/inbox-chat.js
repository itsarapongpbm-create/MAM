/**
 * Unified Omnichannel Chat Controller (LINE OA, Facebook Messenger, Instagram DM)
 * ทำงานร่วมกับ public/email/inbox.html โดยไม่รบกวนระบบ Email เดิม
 */

(function () {
    const state = {
        mode: 'email', // 'email' | 'chat'
        channel: 'ALL', // 'ALL' | 'LINE' | 'FACEBOOK' | 'INSTAGRAM'
        statusFilter: 'ALL', // 'ALL' | 'OPEN' | 'RESOLVED'
        conversations: [],
        activeConvId: null,
        activeMessages: [],
        channelsStatus: {},
        eventSource: null
    };

    const QUICK_REPLIES = [
        'สวัสดีครับ ยินดีให้บริการครับ สอบถามสินค้าชิ้นไหนดีครับ?',
        'รบกวนขอชื่อ-ที่อยู่ และเบอร์โทรสำหรับจัดส่งครับ',
        'ได้รับยอดโอนเรียบร้อยแล้วครับ กำลังเตรียมจัดส่งให้นะครับ'
    ];

    function esc(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function formatTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    }

    function setActiveSidebarItem(folder) {
        document.querySelectorAll('.mail-folders-pane .folder-item').forEach((el) => {
            el.classList.remove('active');
        });
        const map = {
            inbox: 'folderInbox',
            sent: 'folderSent',
            'chat:ALL': 'folderChatAll',
            'chat:LINE': 'folderChatLine',
            'chat:FACEBOOK': 'folderChatFb',
            'chat:INSTAGRAM': 'folderChatIg'
        };
        const target = document.getElementById(map[folder]);
        if (target) target.classList.add('active');
    }

    function ensureChatToolbar(show) {
        const listPane = document.querySelector('.mail-list-pane');
        if (!listPane) return;
        let toolbar = document.getElementById('chatListToolbar');
        if (!show) {
            if (toolbar) toolbar.style.display = 'none';
            return;
        }
        if (!toolbar) {
            toolbar = document.createElement('div');
            toolbar.id = 'chatListToolbar';
            toolbar.className = 'chat-list-toolbar';
            toolbar.innerHTML = `
                <div class="chat-status-tabs">
                    <button type="button" class="chat-status-tab active" data-st="ALL">ทั้งหมด</button>
                    <button type="button" class="chat-status-tab" data-st="OPEN">เปิดอยู่</button>
                    <button type="button" class="chat-status-tab" data-st="RESOLVED">ปิดแล้ว</button>
                </div>
                <button type="button" class="btn-sim-chat" id="btnSimulateChat" title="สร้างแชททดสอบเข้ากล่องข้อความ">+ ทดสอบแชท</button>
            `;
            const header = listPane.querySelector('.mail-list-header');
            header.insertAdjacentElement('afterend', toolbar);

            toolbar.querySelectorAll('.chat-status-tab').forEach((btn) => {
                btn.addEventListener('click', () => {
                    state.statusFilter = btn.dataset.st;
                    toolbar.querySelectorAll('.chat-status-tab').forEach((b) => b.classList.toggle('active', b === btn));
                    loadChatConversations();
                });
            });

            document.getElementById('btnSimulateChat').addEventListener('click', simulateTestMessage);
        }
        toolbar.style.display = 'flex';
    }

    async function refreshChannelBadges() {
        try {
            const res = await fetch('/api/chat/status');
            if (!res.ok) return;
            const data = await res.json();
            state.channelsStatus = data.channels || {};

            const setBadge = (id, count) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.textContent = String(count || 0);
                el.style.display = count > 0 ? 'inline-block' : 'none';
            };

            setBadge('chatAllUnreadBadge', data.totalUnread || 0);
            setBadge('chatLineUnreadBadge', data.channels?.LINE?.unread || 0);
            setBadge('chatFbUnreadBadge', data.channels?.FACEBOOK?.unread || 0);
            setBadge('chatIgUnreadBadge', data.channels?.INSTAGRAM?.unread || 0);
        } catch (_) {}
    }

    async function loadChatConversations() {
        const container = document.getElementById('mailItemsContainer');
        if (!container) return;
        const searchVal = document.getElementById('mailSearchInput')?.value || '';
        const qs = new URLSearchParams({
            channel: state.channel,
            status: state.statusFilter,
            q: searchVal
        });

        try {
            const res = await fetch(`/api/chat/conversations?${qs.toString()}`);
            const data = await res.json();
            state.conversations = data.conversations || [];
            renderConversationList();
        } catch (err) {
            container.innerHTML = `<div style="padding:20px;color:#b91c1c;font-size:13px;">โหลดรายการแชทไม่สำเร็จ: ${esc(err.message)}</div>`;
        }
    }

    function renderConversationList() {
        const container = document.getElementById('mailItemsContainer');
        if (!container) return;

        if (!state.conversations.length) {
            container.innerHTML = `
                <div style="padding:36px 20px;text-align:center;color:#94a3b8;font-size:13px;">
                    <div style="font-weight:600;color:#475569;margin-bottom:6px;">ยังไม่มีบทสนทนาในช่องทางนี้</div>
                    <div>กดปุ่ม <b>"+ ทดสอบแชท"</b> ด้านบนเพื่อจำลองข้อความเข้าได้เลยครับ</div>
                </div>
            `;
            return;
        }

        container.innerHTML = state.conversations.map((c) => {
            const activeCls = Number(c.id) === Number(state.activeConvId) ? 'active' : '';
            const unreadCls = Number(c.unread_count) > 0 ? 'unread' : '';
            const initial = esc((c.display_name || c.channel || '?').charAt(0).toUpperCase());
            const avatarHtml = c.avatar_url
                ? `<img src="${esc(c.avatar_url)}" alt="">`
                : initial;

            return `
                <div class="chat-conv-item ${activeCls} ${unreadCls}" data-conv-id="${c.id}">
                    <div class="chat-avatar">${avatarHtml}</div>
                    <div class="chat-conv-body">
                        <div class="chat-conv-top">
                            <span class="chat-conv-name">${esc(c.display_name || c.external_user_id)}</span>
                            <span class="chat-conv-time">${formatTime(c.last_message_at)}</span>
                        </div>
                        <div class="chat-conv-bottom">
                            <span class="chat-conv-snippet">
                                <span class="ch-pill ${esc(c.channel)}">${esc(c.channel)}</span>
                                ${esc(c.last_message || '')}
                            </span>
                            ${Number(c.unread_count) > 0 ? `<span class="chat-unread-badge">${c.unread_count}</span>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.chat-conv-item').forEach((el) => {
            el.addEventListener('click', () => openConversation(Number(el.dataset.convId)));
        });
    }

    async function openConversation(convId) {
        state.activeConvId = convId;
        renderConversationList();

        const pane = document.getElementById('mailReadingPane');
        if (!pane) return;
        pane.innerHTML = `<div style="padding:32px;color:#64748b;font-size:13px;">กำลังโหลดบทสนทนา...</div>`;

        try {
            const res = await fetch(`/api/chat/conversations/${convId}/messages`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Load failed');
            state.activeMessages = data.messages || [];
            renderChatThread(data.conversation, state.activeMessages);
            refreshChannelBadges();
            loadChatConversations();
        } catch (err) {
            pane.innerHTML = `<div style="padding:32px;color:#b91c1c;">เกิดข้อผิดพลาด: ${esc(err.message)}</div>`;
        }
    }

    function renderChatThread(conv, messages) {
        const pane = document.getElementById('mailReadingPane');
        if (!pane || !conv) return;

        const isResolved = conv.status === 'RESOLVED';
        const chStatus = state.channelsStatus?.[conv.channel];
        const apiConfigured = chStatus?.configured;
        const apiNote = apiConfigured
            ? `<span style="font-size:11px;color:#059669;font-weight:600;">● เชื่อมต่อ API แล้ว</span>`
            : `<span style="font-size:11px;color:#d97706;font-weight:600;" title="ยังไม่ตั้งค่า Token ใน .env ข้อความตอบกลับจะถูกบันทึกเป็น DRY_RUN">● โหมดทดสอบ (ยังไม่มี Token)</span>`;

        const avatarHtml = conv.avatar_url
            ? `<img src="${esc(conv.avatar_url)}" alt="">`
            : esc((conv.display_name || '?').charAt(0).toUpperCase());

        pane.innerHTML = `
            <div class="chat-thread-wrap">
                <div class="chat-thread-header">
                    <div class="chat-thread-user">
                        <div class="chat-avatar">${avatarHtml}</div>
                        <div style="min-width:0;">
                            <div style="font-size:14px;font-weight:700;color:#1e293b;display:flex;align-items:center;gap:8px;">
                                <span>${esc(conv.display_name || conv.external_user_id)}</span>
                                <span class="ch-pill ${esc(conv.channel)}">${esc(conv.channel)}</span>
                            </div>
                            <div style="font-size:11.5px;color:#64748b;display:flex;align-items:center;gap:10px;">
                                <span>ID: ${esc(conv.external_user_id)}</span>
                                ${apiNote}
                            </div>
                        </div>
                    </div>
                    <div class="chat-thread-actions">
                        <button type="button" id="btnToggleResolve" class="btn-resolve-chat ${isResolved ? 'resolved' : ''}">
                            ${isResolved ? '✓ ปิดงานแล้ว (เปิดใหม่)' : 'ปิดเคส (Resolve)'}
                        </button>
                    </div>
                </div>

                <div class="chat-messages-scroll" id="chatMessagesScroll">
                    ${renderMessagesHtml(messages)}
                </div>

                <div class="chat-composer">
                    <div class="chat-quick-replies">
                        ${QUICK_REPLIES.map((q) => `<button type="button" class="chat-quick-chip" data-text="${esc(q)}">${esc(q.slice(0, 32))}...</button>`).join('')}
                    </div>
                    <div class="chat-input-row">
                        <textarea id="chatReplyInput" class="chat-textarea" rows="1" placeholder="พิมพ์ข้อความตอบกลับ... (Enter เพื่อส่ง, Shift+Enter ขึ้นบรรทัดใหม่)"></textarea>
                        <button type="button" id="btnSendChat" class="btn-send-chat">ส่งข้อความ</button>
                    </div>
                </div>
            </div>
        `;

        const scrollBox = document.getElementById('chatMessagesScroll');
        if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

        document.getElementById('btnToggleResolve')?.addEventListener('click', async () => {
            const nextStatus = isResolved ? 'OPEN' : 'RESOLVED';
            const r = await fetch(`/api/chat/conversations/${conv.id}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: nextStatus })
            });
            if (!r.ok) {
                const err = await r.json().catch(() => ({}));
                alert('อัปเดตสถานะไม่สำเร็จ: ' + (err.error || `HTTP ${r.status}`));
                return;
            }
            openConversation(conv.id);
        });

        pane.querySelectorAll('.chat-quick-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
                const input = document.getElementById('chatReplyInput');
                if (input) {
                    input.value = chip.dataset.text;
                    input.focus();
                }
            });
        });

        const input = document.getElementById('chatReplyInput');
        const sendBtn = document.getElementById('btnSendChat');
        const submitReply = () => sendChatReply(conv.id);

        sendBtn?.addEventListener('click', submitReply);
        input?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitReply();
            }
        });
    }

    function renderMessagesHtml(messages) {
        if (!messages.length) {
            return `<div style="text-align:center;color:#94a3b8;font-size:13px;margin:auto;">ยังไม่มีข้อความในห้องนี้</div>`;
        }
        return messages.map((m) => {
            const dir = m.direction === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND';
            const statusTag = dir === 'OUTBOUND' && m.status && m.status !== 'SENT'
                ? `<span class="chat-status-tag ${esc(m.status)}">${esc(m.status)}</span>`
                : '';
            const imgHtml = m.media_url
                ? `<img class="chat-bubble-img" src="${esc(m.media_url)}" alt="media">`
                : '';
            return `
                <div class="chat-bubble-row ${dir}">
                    <div class="chat-bubble">${imgHtml}${esc(m.content || '')}</div>
                    <div class="chat-meta">
                        <span>${esc(m.sender_name || (dir === 'OUTBOUND' ? 'Admin' : 'ลูกค้า'))}</span>
                        <span>•</span>
                        <span>${formatTime(m.created_at)}</span>
                        ${statusTag}
                    </div>
                </div>
            `;
        }).join('');
    }

    async function sendChatReply(convId) {
        const input = document.getElementById('chatReplyInput');
        const sendBtn = document.getElementById('btnSendChat');
        if (!input || !sendBtn) return;
        const content = input.value.trim();
        if (!content) return;

        sendBtn.disabled = true;
        try {
            const res = await fetch(`/api/chat/conversations/${convId}/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Send failed');
            input.value = '';
            state.activeMessages.push(data.message);
            const scrollBox = document.getElementById('chatMessagesScroll');
            if (scrollBox) {
                scrollBox.innerHTML = renderMessagesHtml(state.activeMessages);
                scrollBox.scrollTop = scrollBox.scrollHeight;
            }
            loadChatConversations();
        } catch (err) {
            alert('ส่งข้อความไม่สำเร็จ: ' + err.message);
        } finally {
            sendBtn.disabled = false;
            input.focus();
        }
    }

    async function simulateTestMessage() {
        const targetChannel = state.channel === 'ALL' ? 'LINE' : state.channel;
        const sampleTexts = {
            LINE: 'สวัสดีครับ สนใจสั่งกระเช้าของขวัญ 10 ชุดครับ',
            FACEBOOK: 'ทักครับ แอดมิน มีแคตตาล็อกสินค้าส่งให้ดูไหมคะ',
            INSTAGRAM: 'สนใจเซตนี้ค่ะ ราคาเท่าไหร่คะ?'
        };
        try {
            const res = await fetch('/api/chat/simulate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    channel: targetChannel,
                    content: sampleTexts[targetChannel] || sampleTexts.LINE
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            if (data?.conversation?.id) {
                await refreshChannelBadges();
                await loadChatConversations();
                await openConversation(data.conversation.id);
            }
        } catch (err) {
            alert('จำลองแชทไม่สำเร็จ: ' + err.message);
        }
    }

    function connectRealtimeStream() {
        if (state.eventSource) return;
        try {
            const es = new EventSource('/api/chat/stream');
            state.eventSource = es;

            es.addEventListener('new_message', (ev) => {
                refreshChannelBadges();
                if (state.mode !== 'chat') return;
                const payload = JSON.parse(ev.data || '{}');
                loadChatConversations();
                if (payload?.conversation?.id && Number(payload.conversation.id) === Number(state.activeConvId)) {
                    const exists = state.activeMessages.some((m) => Number(m.id) === Number(payload.message?.id));
                    if (!exists && payload.message) {
                        state.activeMessages.push(payload.message);
                        const scrollBox = document.getElementById('chatMessagesScroll');
                        if (scrollBox) {
                            scrollBox.innerHTML = renderMessagesHtml(state.activeMessages);
                            scrollBox.scrollTop = scrollBox.scrollHeight;
                        }
                    }
                }
            });

            es.addEventListener('conversation_updated', () => {
                refreshChannelBadges();
                if (state.mode === 'chat') loadChatConversations();
            });
        } catch (_) {}
    }

    // Hook into existing inbox.html functions cleanly
    window.addEventListener('DOMContentLoaded', () => {
        const origFilterFolder = window.filterFolder;
        const origFilterLocalEmails = window.filterLocalEmails;

        window.filterFolder = function (folder) {
            if (String(folder).startsWith('chat:')) {
                state.mode = 'chat';
                state.channel = folder.split(':')[1] || 'ALL';
                state.activeConvId = null;
                setActiveSidebarItem(folder);
                ensureChatToolbar(true);

                const searchInput = document.getElementById('mailSearchInput');
                if (searchInput) {
                    searchInput.value = '';
                    searchInput.placeholder = 'ค้นหาชื่อลูกค้า, ข้อความแชท...';
                }

                const pane = document.getElementById('mailReadingPane');
                if (pane) {
                    pane.innerHTML = `
                        <div class="empty-inbox-state">
                            <div style="font-size:15px;font-weight:600;color:#475569;">เลือกบทสนทนาจากรายการด้านซ้าย</div>
                            <div style="font-size:12.5px;color:#94a3b8;margin-top:4px;">รองรับ LINE OA, Facebook Page และ Instagram DM ในหน้าเดียว</div>
                        </div>
                    `;
                }
                loadChatConversations();
                return;
            }

            state.mode = 'email';
            ensureChatToolbar(false);
            setActiveSidebarItem(folder);
            const searchInput = document.getElementById('mailSearchInput');
            if (searchInput) searchInput.placeholder = 'ค้นหาผู้ส่ง, หัวข้อ...';
            if (typeof origFilterFolder === 'function') origFilterFolder(folder);
        };

        window.filterLocalEmails = function () {
            if (state.mode === 'chat') {
                loadChatConversations();
                return;
            }
            if (typeof origFilterLocalEmails === 'function') origFilterLocalEmails();
        };

        refreshChannelBadges();
        connectRealtimeStream();
    });
})();
