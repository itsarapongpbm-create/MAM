/**
 * FlowAccount Advance - Global Brand Design & Theme Manager
 * 
 * Supports:
 * - Dynamic Brand Theming synchronized from Document Settings (mam_document_branding)
 * - Auto-computation of primary colors, rgb, hover, active, light tints, focus rings, gradients
 * - Auto-synchronization of brand logos across topbar, sidebar, auth forms, and reports
 * - Cross-tab and instant reactive updates via window storage event and custom events
 */

(function initThemeManager() {
    const DEFAULT_COLOR = '#7D0A0A';
    const DEFAULT_LOGO = '../assets/images/mam-logo.png';

    // Helper: Convert hex to { r, g, b }
    function hexToRgb(hex) {
        if (!hex) return { r: 125, g: 10, b: 10 };
        let clean = hex.replace('#', '').trim();
        if (clean.length === 3) {
            clean = clean.split('').map(c => c + c).join('');
        }
        if (clean.length !== 6) return { r: 125, g: 10, b: 10 };
        const num = parseInt(clean, 16);
        return {
            r: (num >> 16) & 255,
            g: (num >> 8) & 255,
            b: num & 255
        };
    }

    // Helper: Convert RGB back to Hex
    function rgbToHex(r, g, b) {
        const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
        return '#' + [clamp(r), clamp(g), clamp(b)].map(x => x.toString(16).padStart(2, '0')).join('');
    }

    // Helper: Darken or lighten color
    function shadeColor(r, g, b, percent) {
        return rgbToHex(
            r * (1 + percent),
            g * (1 + percent),
            b * (1 + percent)
        );
    }

    // Main Theme Applier
    function applyThemeFromBranding() {
        const root = document.documentElement;
        let branding = {};
        try {
            const raw = localStorage.getItem('mam_document_branding') || localStorage.getItem('mam_doc_branding');
            if (raw) {
                branding = JSON.parse(raw) || {};
                // Auto-heal accidental FlowAccount cyan test color back to MAM Crimson (#7D0A0A)
                if (branding.themeColor && String(branding.themeColor).toLowerCase() === '#2c97ce') {
                    branding.themeColor = DEFAULT_COLOR;
                    try {
                        localStorage.setItem('mam_document_branding', JSON.stringify(branding));
                        localStorage.setItem('mam_doc_branding', JSON.stringify(branding));
                    } catch (_) {}
                }
            }
        } catch (e) {
            branding = {};
        }

        const primaryColor = branding.themeColor || DEFAULT_COLOR;
        const { r, g, b } = hexToRgb(primaryColor);

        const hoverColor = shadeColor(r, g, b, -0.15); // 15% darker
        const activeColor = shadeColor(r, g, b, -0.30); // 30% darker
        const gradColor2 = shadeColor(r, g, b, 0.20);  // 20% brighter stop

        // 1. Dynamic Primary Palette Custom Properties
        root.style.setProperty('--primary-color', primaryColor);
        root.style.setProperty('--primary-rgb', `${r}, ${g}, ${b}`);
        root.style.setProperty('--primary-hover', hoverColor);
        root.style.setProperty('--primary-active', activeColor);
        root.style.setProperty('--primary-light', `rgba(${r}, ${g}, ${b}, 0.08)`);
        root.style.setProperty('--primary-light-border', `rgba(${r}, ${g}, ${b}, 0.22)`);
        root.style.setProperty('--primary-focus-ring', `rgba(${r}, ${g}, ${b}, 0.25)`);
        root.style.setProperty('--primary-gradient', `linear-gradient(135deg, ${primaryColor} 0%, ${gradColor2} 100%)`);
        root.style.setProperty('--primary-gradient-subtle', `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.08) 0%, rgba(${r}, ${g}, ${b}, 0.02) 100%)`);
        root.style.setProperty('--doc-theme-color', primaryColor);

        // 2. Lock Modern Sans-Serif Font Stack (Inter + Prompt)
        root.style.setProperty('--font-family-sans', "'Inter', 'Prompt', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif");

        // 3. Dynamic Logo Update across the Site
        const logoSrc = branding.logoSrc;
        if (logoSrc) {
            const logos = document.querySelectorAll('.topbar-logo img, .brand-logo img, .auth-brand-logo img, .sidebar-brand img, .report-header-print img');
            logos.forEach(img => {
                if (img.getAttribute('src') !== logoSrc) {
                    img.src = logoSrc;
                }
            });
        }
    }

    // Apply immediately when parsed
    applyThemeFromBranding();

    // Re-run on DOM ready to guarantee all img elements exist
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', applyThemeFromBranding);
    } else {
        setTimeout(applyThemeFromBranding, 50);
    }

    // Listen for storage changes across browser tabs
    window.addEventListener('storage', (e) => {
        if (!e.key || e.key === 'mam_document_branding') {
            applyThemeFromBranding();
        }
    });

    // Listen for same-tab custom event
    window.addEventListener('mam:branding-updated', applyThemeFromBranding);

    // Expose ThemeManager globally
    window.ThemeManager = {
        apply: applyThemeFromBranding,
        getBranding: () => {
            try {
                return JSON.parse(localStorage.getItem('mam_document_branding') || '{}');
            } catch (e) {
                return {};
            }
        },
        refreshSelects: () => enhanceAllSelects()
    };

    // ======================================================================
    // Global Smooth Custom Select Engine (.mam-select-*)
    // ======================================================================
    let activeMenu = null;
    let activeTrigger = null;
    let activeSelect = null;

    function closeActiveSelectMenu() {
        if (activeMenu) {
            activeMenu.classList.remove('is-visible');
            const toRemove = activeMenu;
            setTimeout(() => {
                if (toRemove.parentNode) toRemove.parentNode.removeChild(toRemove);
            }, 150);
            activeMenu = null;
        }
        if (activeTrigger) {
            activeTrigger.classList.remove('is-open');
            activeTrigger.setAttribute('aria-expanded', 'false');
            activeTrigger = null;
        }
        activeSelect = null;
    }

    function hookNativeSelectValue() {
        const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
        if (valueDesc && valueDesc.set && !HTMLSelectElement.prototype._mamValueHooked) {
            HTMLSelectElement.prototype._mamValueHooked = true;
            Object.defineProperty(HTMLSelectElement.prototype, 'value', {
                configurable: true,
                enumerable: valueDesc.enumerable,
                get() {
                    return valueDesc.get.call(this);
                },
                set(val) {
                    valueDesc.set.call(this, val);
                    if (typeof this._mamSync === 'function') {
                        this._mamSync();
                    }
                }
            });
        }
    }

    function enhanceSelectElement(select) {
        if (!select || select.dataset.mamEnhanced === '1') return;
        if (select.id === 'customerSelect' || select.style.display === 'none') return;
        if (select.multiple || select.size > 1 || select.hasAttribute('data-native-select')) return;
        if (select.closest('.mam-select-wrap') || select.closest('.fa-modal-overlay') || select.closest('.fa-entry-strip')) return;

        select.dataset.mamEnhanced = '1';

        const computed = window.getComputedStyle(select);
        const isClean = select.classList.contains('customer-select-clean');
        const isMeta = select.classList.contains('meta-field-input');
        const isCalc = select.classList.contains('calc-select');

        const wrap = document.createElement('span');
        wrap.className = 'mam-select-wrap';

        // Preserve layout dimensions from inline/computed styles
        if (select.style.width) wrap.style.width = select.style.width;
        else if (isMeta) wrap.style.width = computed.width !== 'auto' ? computed.width : '175px';
        else if (computed.width && computed.width !== '0px' && !select.style.maxWidth) {
            wrap.style.minWidth = computed.width;
        }
        if (select.style.maxWidth) {
            wrap.style.maxWidth = select.style.maxWidth;
            wrap.style.width = '100%';
        }
        if (select.style.flex) wrap.style.flex = select.style.flex;
        if (select.style.margin) wrap.style.margin = select.style.margin;

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'mam-select-trigger' + (isClean ? ' is-clean' : '');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');

        // Match height/font-size proportionally
        if (isMeta) {
            trigger.style.height = '32px';
            trigger.style.fontSize = '12.5px';
            trigger.style.borderRadius = '6px';
        } else if (isCalc) {
            trigger.style.height = '30px';
            trigger.style.fontSize = '12px';
            trigger.style.borderRadius = '6px';
        } else if (computed.height && parseInt(computed.height, 10) >= 28 && parseInt(computed.height, 10) <= 44) {
            trigger.style.height = computed.height;
        }
        if (select.style.fontSize) trigger.style.fontSize = select.style.fontSize;

        const labelSpan = document.createElement('span');
        labelSpan.className = 'mam-select-label';

        const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chevron.setAttribute('class', 'mam-select-chevron');
        chevron.setAttribute('width', '13');
        chevron.setAttribute('height', '13');
        chevron.setAttribute('viewBox', '0 0 24 24');
        chevron.setAttribute('fill', 'none');
        chevron.setAttribute('stroke', 'currentColor');
        chevron.setAttribute('stroke-width', '2.2');
        chevron.innerHTML = '<polyline points="6 9 12 15 18 9"></polyline>';

        trigger.appendChild(labelSpan);
        trigger.appendChild(chevron);

        select.parentNode.insertBefore(wrap, select);
        wrap.appendChild(select);
        wrap.appendChild(trigger);
        select.classList.add('mam-select-native-hidden');
        select.tabIndex = -1;

        function syncTrigger() {
            const opt = select.options[select.selectedIndex];
            labelSpan.textContent = opt ? opt.textContent.trim() : '';
            const isDisabled = select.disabled || Boolean(select.closest('fieldset:disabled'));
            trigger.disabled = isDisabled;
        }

        select._mamSync = syncTrigger;
        syncTrigger();

        select.addEventListener('change', syncTrigger);

        // Watch for dynamic option/disabled mutations on this select
        const optObserver = new MutationObserver(() => syncTrigger());
        optObserver.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

        trigger.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (trigger.disabled) return;

            if (activeSelect === select) {
                closeActiveSelectMenu();
                return;
            }

            closeActiveSelectMenu();

            const menu = document.createElement('div');
            menu.className = 'mam-select-menu';
            menu.setAttribute('role', 'listbox');

            const buildOptions = (parent, container) => {
                Array.from(parent.children).forEach(node => {
                    if (node.tagName === 'OPTGROUP') {
                        const grp = document.createElement('div');
                        grp.className = 'mam-select-group-label';
                        grp.textContent = node.label || '';
                        container.appendChild(grp);
                        buildOptions(node, container);
                    } else if (node.tagName === 'OPTION') {
                        const item = document.createElement('div');
                        const isSelected = node.selected;
                        item.className = 'mam-select-option' + (isSelected ? ' is-selected' : '') + (node.disabled ? ' is-disabled' : '');
                        item.setAttribute('role', 'option');
                        item.setAttribute('aria-selected', isSelected ? 'true' : 'false');

                        const textSpan = document.createElement('span');
                        textSpan.textContent = node.textContent.trim();

                        const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                        checkSvg.setAttribute('class', 'mam-select-check');
                        checkSvg.setAttribute('width', '14');
                        checkSvg.setAttribute('height', '14');
                        checkSvg.setAttribute('viewBox', '0 0 24 24');
                        checkSvg.setAttribute('fill', 'none');
                        checkSvg.setAttribute('stroke', 'currentColor');
                        checkSvg.setAttribute('stroke-width', '2.5');
                        checkSvg.innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';

                        item.appendChild(textSpan);
                        item.appendChild(checkSvg);

                        item.addEventListener('mousedown', (ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            if (node.disabled) return;
                            select.value = node.value;
                            syncTrigger();
                            select.dispatchEvent(new Event('change', { bubbles: true }));
                            select.dispatchEvent(new Event('input', { bubbles: true }));
                            closeActiveSelectMenu();
                        });

                        container.appendChild(item);
                    }
                });
            };

            buildOptions(select, menu);
            document.body.appendChild(menu);

            // Position menu cleanly relative to trigger
            const rect = trigger.getBoundingClientRect();
            const minWidth = Math.max(rect.width, 170);
            menu.style.minWidth = `${minWidth}px`;
            menu.style.maxWidth = `${Math.max(minWidth, 340)}px`;

            const menuHeight = Math.min(menu.scrollHeight || 240, 290);
            const spaceBelow = window.innerHeight - rect.bottom - 12;
            const spaceAbove = rect.top - 12;
            const openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;

            let left = rect.left;
            const menuWidth = Math.max(minWidth, menu.offsetWidth || minWidth);
            if (left + menuWidth > window.innerWidth - 12) {
                left = Math.max(12, rect.right - menuWidth);
            }
            menu.style.left = `${left}px`;

            if (openUp) {
                menu.classList.add('is-dropup');
                menu.style.bottom = `${window.innerHeight - rect.top + 5}px`;
                menu.style.top = 'auto';
            } else {
                menu.style.top = `${rect.bottom + 5}px`;
                menu.style.bottom = 'auto';
            }

            trigger.classList.add('is-open');
            trigger.setAttribute('aria-expanded', 'true');

            activeMenu = menu;
            activeTrigger = trigger;
            activeSelect = select;

            requestAnimationFrame(() => {
                menu.classList.add('is-visible');
                const selectedEl = menu.querySelector('.mam-select-option.is-selected');
                if (selectedEl) selectedEl.scrollIntoView({ block: 'nearest' });
            });
        });
    }

    function enhanceAllSelects(root = document) {
        hookNativeSelectValue();
        root.querySelectorAll('select:not([data-mam-enhanced="1"])').forEach(enhanceSelectElement);
    }

    function initSmoothSelects() {
        enhanceAllSelects(document);

        document.addEventListener('click', (e) => {
            if (activeMenu && !activeMenu.contains(e.target) && activeTrigger && !activeTrigger.contains(e.target)) {
                closeActiveSelectMenu();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && activeMenu) {
                closeActiveSelectMenu();
            }
        });

        window.addEventListener('resize', closeActiveSelectMenu);
        window.addEventListener('scroll', (e) => {
            if (activeMenu && e.target !== activeMenu && !activeMenu.contains(e.target)) {
                closeActiveSelectMenu();
            }
        }, true);

        const bodyObserver = new MutationObserver((mutations) => {
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node.nodeType !== 1) continue;
                    if (node.tagName === 'SELECT') enhanceSelectElement(node);
                    else if (node.querySelectorAll) enhanceAllSelects(node);
                }
            }
        });
        if (document.body) {
            bodyObserver.observe(document.body, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSmoothSelects);
    } else {
        initSmoothSelects();
    }
})();
