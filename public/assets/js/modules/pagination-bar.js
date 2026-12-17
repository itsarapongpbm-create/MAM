/**
 * Shared Server-Side Pagination Bar Module (MAM ERP)
 * Reusable across Documents, Expenses, Contacts, and Inventory list pages.
 * Strictly 0 emojis (clean text & SVG icons only).
 */
(function () {
    'use strict';

    if (window.MamPagination) return;

    function injectStyles() {
        if (document.getElementById('mamPaginationStyles')) return;
        const style = document.createElement('style');
        style.id = 'mamPaginationStyles';
        style.textContent = `
            .mam-pagination-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 12px;
                padding: 12px 18px;
                background: #ffffff;
                border-top: 1px solid #e2e8f0;
                border-radius: 0 0 12px 12px;
                font-size: 13px;
                color: #475569;
            }
            .mam-pg-left {
                display: flex;
                align-items: center;
                gap: 12px;
                flex-wrap: wrap;
            }
            .mam-pg-info {
                color: #475569;
                font-size: 13px;
            }
            .mam-pg-info strong {
                color: #0f172a;
                font-weight: 600;
            }
            .mam-pg-size-wrap {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                color: #64748b;
                font-size: 12.5px;
            }
            .mam-pg-size-select {
                padding: 4px 8px;
                border: 1px solid #cbd5e1;
                border-radius: 6px;
                background: #fff;
                color: #0f172a;
                font-size: 12.5px;
                font-family: inherit;
                cursor: pointer;
                outline: none;
            }
            .mam-pg-size-select:focus {
                border-color: #c1121f;
            }
            .mam-pg-controls {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                flex-wrap: wrap;
            }
            .mam-pg-btn {
                min-width: 32px;
                height: 32px;
                padding: 0 10px;
                border: 1px solid #e2e8f0;
                border-radius: 6px;
                background: #ffffff;
                color: #334155;
                font-size: 13px;
                font-family: inherit;
                font-weight: 500;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                transition: background 0.15s, border-color 0.15s, color 0.15s;
            }
            .mam-pg-btn:hover:not(:disabled):not(.active) {
                background: #f8fafc;
                border-color: #cbd5e1;
                color: #0f172a;
            }
            .mam-pg-btn.active {
                background: #c1121f;
                border-color: #c1121f;
                color: #ffffff;
                font-weight: 600;
            }
            .mam-pg-btn:disabled {
                opacity: 0.45;
                cursor: not-allowed;
            }
            .mam-pg-ellipsis {
                padding: 0 6px;
                color: #94a3b8;
                user-select: none;
            }
            @media (max-width: 640px) {
                .mam-pagination-bar {
                    flex-direction: column;
                    align-items: stretch;
                    padding: 12px;
                }
                .mam-pg-controls {
                    justify-content: center;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function buildPageList(currentPage, totalPages) {
        if (totalPages <= 7) {
            return Array.from({ length: totalPages }, (_, i) => i + 1);
        }
        const pages = [1];
        const start = Math.max(2, currentPage - 1);
        const end = Math.min(totalPages - 1, currentPage + 1);
        if (start > 2) pages.push('...');
        for (let p = start; p <= end; p++) pages.push(p);
        if (end < totalPages - 1) pages.push('...');
        pages.push(totalPages);
        return pages;
    }

    function ensureContainer(opts) {
        if (opts.container) {
            return typeof opts.container === 'string'
                ? document.getElementById(opts.container)
                : opts.container;
        }
        const id = opts.containerId || 'mamPaginationBar';
        let el = document.getElementById(id);
        if (el) return el;

        const anchor = typeof opts.afterElement === 'string'
            ? document.querySelector(opts.afterElement)
            : opts.afterElement;

        if (!anchor) return null;

        el = document.createElement('div');
        el.id = id;
        el.className = 'mam-pagination-bar';
        if (anchor.parentNode) {
            anchor.parentNode.insertBefore(el, anchor.nextSibling);
        }
        return el;
    }

    /**
     * Render pagination bar
     * @param {Object} opts
     * @param {HTMLElement|string} [opts.container]
     * @param {string} [opts.containerId]
     * @param {HTMLElement|string} [opts.afterElement] - Element to insert bar right after if container doesn't exist
     * @param {number} opts.page
     * @param {number} opts.limit
     * @param {number} opts.total
     * @param {number} [opts.totalPages]
     * @param {number[]} [opts.pageSizeOptions]
     * @param {function(number):void} opts.onPageChange
     * @param {function(number):void} [opts.onLimitChange]
     */
    function render(opts) {
        injectStyles();
        const container = ensureContainer(opts);
        if (!container) return;

        const total = Math.max(0, Number(opts.total) || 0);
        const limit = Math.max(1, Number(opts.limit) || 25);
        const totalPages = Math.max(1, Number(opts.totalPages) || Math.ceil(total / limit) || 1);
        const page = Math.min(totalPages, Math.max(1, Number(opts.page) || 1));
        const sizes = Array.isArray(opts.pageSizeOptions) && opts.pageSizeOptions.length
            ? opts.pageSizeOptions
            : [25, 50, 100];

        if (total === 0) {
            container.style.display = 'none';
            container.innerHTML = '';
            return;
        }

        container.style.display = 'flex';
        container.classList.add('mam-pagination-bar');

        const startIdx = (page - 1) * limit + 1;
        const endIdx = Math.min(page * limit, total);

        const sizeHtml = opts.onLimitChange ? `
            <label class="mam-pg-size-wrap">
                <span>แสดงหน้าละ</span>
                <select class="mam-pg-size-select" aria-label="จำนวนรายการต่อหน้า">
                    ${sizes.map(s => `<option value="${s}" ${s === limit ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
                <span>รายการ</span>
            </label>
        ` : '';

        let controlsHtml = '';
        if (totalPages > 1) {
            const pages = buildPageList(page, totalPages);
            controlsHtml = `
                <div class="mam-pg-controls" role="navigation" aria-label="Pagination">
                    <button type="button" class="mam-pg-btn" data-pg="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ ก่อนหน้า</button>
                    ${pages.map(p => {
                        if (p === '...') return `<span class="mam-pg-ellipsis">...</span>`;
                        return `<button type="button" class="mam-pg-btn ${p === page ? 'active' : ''}" data-pg="${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`;
                    }).join('')}
                    <button type="button" class="mam-pg-btn" data-pg="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>ถัดไป ›</button>
                </div>
            `;
        }

        container.innerHTML = `
            <div class="mam-pg-left">
                <span class="mam-pg-info">
                    แสดง <strong>${startIdx.toLocaleString('th-TH')}–${endIdx.toLocaleString('th-TH')}</strong>
                    จากทั้งหมด <strong>${total.toLocaleString('th-TH')}</strong> รายการ
                    ${totalPages > 1 ? `(หน้า ${page}/${totalPages})` : ''}
                </span>
                ${sizeHtml}
            </div>
            ${controlsHtml}
        `;

        if (opts.onLimitChange) {
            const sel = container.querySelector('.mam-pg-size-select');
            if (sel) {
                sel.addEventListener('change', (e) => {
                    const nextLimit = parseInt(e.target.value, 10) || 25;
                    opts.onLimitChange(nextLimit);
                });
            }
        }

        container.querySelectorAll('.mam-pg-btn[data-pg]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                const nextPage = parseInt(btn.getAttribute('data-pg'), 10);
                if (!Number.isNaN(nextPage) && nextPage >= 1 && nextPage <= totalPages && nextPage !== page) {
                    opts.onPageChange(nextPage);
                }
            });
        });
    }

    /**
     * Fetch a paginated API endpoint cleanly (supports both envelope=true and header mode)
     * @param {string} url
     * @param {AbortSignal} [signal]
     * @returns {Promise<{data: Array, pagination: {page: number, limit: number, total: number, totalPages: number}}>}
     */
    async function fetchPage(url, signal) {
        const res = await fetch(url, signal ? { signal } : undefined);
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const json = await res.json();
        if (json && Array.isArray(json.data) && json.pagination) {
            return {
                data: json.data,
                pagination: {
                    page: Number(json.pagination.page) || 1,
                    limit: Number(json.pagination.limit) || 25,
                    total: Number(json.pagination.total) || json.data.length,
                    totalPages: Number(json.pagination.totalPages) || 1
                }
            };
        }
        const rows = Array.isArray(json) ? json : [];
        const total = Number(res.headers.get('X-Total-Count')) || rows.length;
        const page = Number(res.headers.get('X-Page')) || 1;
        const limit = Number(res.headers.get('X-Limit')) || rows.length || 25;
        const totalPages = Number(res.headers.get('X-Total-Pages')) || Math.max(1, Math.ceil(total / limit));
        return { data: rows, pagination: { page, limit, total, totalPages } };
    }

    function debounce(fn, wait = 300) {
        let timer = null;
        return function (...args) {
            clearTimeout(timer);
            timer = setTimeout(() => fn.apply(this, args), wait);
        };
    }

    window.MamPagination = {
        render,
        fetchPage,
        debounce
    };

    // Flush any queued render calls registered before script finished loading
    if (Array.isArray(window.__mamPendingPaginations)) {
        const queue = window.__mamPendingPaginations.splice(0);
        queue.forEach(opts => {
            try { render(opts); } catch (_) {}
        });
    }
})();
