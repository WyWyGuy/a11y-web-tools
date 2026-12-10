(async () => {
    'use strict';

    // Prevent multiple instances of the script running
    const instanceKey = "__a11yAutoToolsInitialized";
    if (window[instanceKey]) return;
    window[instanceKey] = true;

    const LANGUAGE_MODEL_CHARACTER_THRESHOLD = 20;
    const LANGUAGE_MODEL_CONFIDENCE_THRESHOLD = 0.9;
    const MAX_LANGUAGE_CACHE_SIZE = 5000;

    const languageCache = new Map();
    function getCachedLanguage(text) {
        if (!languageCache.has(text)) return undefined;
        const response = languageCache.get(text);
        languageCache.delete(text);
        languageCache.set(text, response);
        return response;
    }
    function setCachedLanguage(text, response) {
        if (languageCache.has(text)) {
            languageCache.delete(text);
        }
        languageCache.set(text, response);
        if (languageCache.size > MAX_LANGUAGE_CACHE_SIZE) {
            languageCache.delete(languageCache.keys().next().value);
        }
    }

    let dictText;
    try {
        dictText = await chrome.runtime.sendMessage({ action: "getDictionary" });
        if (typeof dictText !== "string") {
            console.error("A11y dictionary returned an invalid response.");
            dictText = "";
        }
    } catch (error) {
        console.error('A11y dictionary not loaded:', error);
        dictText = "";
    }
    const englishWords = new Set(
        dictText
        .split('\n')
        .map(w => w.trim().toLowerCase())
        .filter(Boolean)
    );

    const autoRunDomains = [
        '.instructure.com'
    ];

    const excludedPaths = [
        /^https:\/\/[^/]+\.instructure\.com\/courses\/1026(\/|$)/, // Training course
        /^https:\/\/[^/]+\.instructure\.com\/courses\/\d+\/modules$/, // Any course's modules page
        /^https:\/\/[^/]+\.instructure\.com\/courses\/\d+\/(pages|assignments|quizzes)\/[^/]+\/edit(?:[?#].*)?$/, // Any course's edit view
        /^https:\/\/[^/]+\.instructure\.com\/courses\/\d+\/files(?:\/.*|\?.*)?$/, // Any course's files page or subfolder
        /^https:\/\/[^/]+\.instructure\.com\/courses\/?$/, // Canvas courses page
        /^https:\/\/[^/]+\.instructure\.com\/?$/, // Canvas main page
        /^https:\/\/[^/]+\.instructure\.com\/calendar(?:\/.*|[#?].*)?$/, // Canvas calendar page
        /^https:\/\/[^/]+\.instructure\.com\/conversations(?:\/.*|[#?].*)?$/, // Canvas inbox page
        /^https:\/\/[^/]+\.instructure\.com\/courses\/\d+\/?$/, // Any course's home page
        /^https:\/\/[^/]+\.instructure\.com\/profile\/settings(?:[/?#].*)?$/ // Canvas settings page
    ];
    async function setAutoRun() {
        const alwaysRunSetting = await getSetting("alwaysRun") === true;
        let topPageUrl = null;
        try {
            topPageUrl = await chrome.runtime.sendMessage({ action: "getTopPageUrl" });
        } catch (error) {
            console.warn(`Could not retrieve top page URL:`, error);
        }
        if (!topPageUrl || typeof topPageUrl !== "string") {
            console.warn("Top page URL not found.");
            return alwaysRunSetting;
        }
        const topHost = new URL(topPageUrl).hostname;
        const isAutoRunDomain = autoRunDomains.some(domain => topHost.endsWith(domain));
        const isExcludedPage = excludedPaths.some(pattern => pattern.test(topPageUrl));
        return (isAutoRunDomain && !isExcludedPage) || alwaysRunSetting;
    }
    let shouldAutoRun = await setAutoRun();

    // Central tool tracking object (ordered by loading order)
    const TOOLS = {
        HEADING: {
            id: "heading",
            label: "Heading Tags",
            key: "a11yHeadings",
            run: runHeadingTagOverlay,
            remove: removeHeadingTagOverlay
        },
        IMG: {
            id: "img",
            label: "Image Alt Text",
            key: "a11yAltText",
            run: runImageAltOverlay,
            remove: removeImageAltOverlay
        },
        IFRAME: {
            id: "iframe",
            label: "Iframe Labels",
            key: "a11yIframes",
            run: runIframeLabelOverlay,
            remove: removeIframeLabelOverlay
        },
        TABLE: {
            id: "table",
            label: "Table Problems",
            key: "a11yTables",
            run: runTableOverlay,
            remove: removeTableOverlay
        },
        /*
        IB: {
            id: "ib",
            label: "<i>/<b> Usage",
            key: "a11yIBTags",
            run: runIBTagHighlights,
            remove: removeIBTagHighlights
        },
        */
        CONTRAST: {
            id: "contrast",
            label: "Contrast Issues",
            key: "a11yContrast",
            run: runContrastHighlights,
            remove: removeContrastHighlights
        },
        LANG: {
            id: "lang",
            label: "Lang Attributes",
            key: "a11yLang",
            run: runLangHighlights,
            remove: removeLangHighlights
        },
    };

    // Per-page state of each tool
    let tempToolStates = {};
    for (const tool of Object.values(TOOLS)) {
        tempToolStates[tool.key] = false;
        shouldAutoRun = await setAutoRun();
        if (shouldAutoRun) {
            const globallyActivated = await getSetting(tool.key) === true;
            tempToolStates[tool.key] = globallyActivated;
        }
    }

    // Global styles
    function ensureGlobalStyles() {
        if (document.getElementById('a11y-overlay-styles')) return;
        const style = document.createElement('style');
        style.id = 'a11y-overlay-styles';
        style.textContent = `
      .AccessibilityHelper { font-family: Arial, Helvetica, sans-serif; }
      .A11y-img-label { position: absolute; background: #FFF; border: 3px solid #CCC; border-radius: 7px; padding: 5px; pointer-events: auto; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; width: 150px; z-index: 9994; color: black; display: none; transition: all 0.2s ease; }
      .A11y-img-border { position: absolute; border: 3px solid #CCC; border-radius: 7px; z-index: 9993; display: none; pointer-events: none; transition: border-color 0.2s ease, box-shadow 0.2s ease; }
      .A11y-iframe-label { position: absolute; background: #FFF; border: 3px solid #CCC; border-radius: 7px; padding: 5px; pointer-events: auto; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; width: 300px; z-index: 9994; color: black; display: none; transition: all 0.2s ease; }
      .A11y-iframe-border { position: absolute; border: 3px solid #CCC; border-radius: 7px; z-index: 9993; display: none; pointer-events: none; transition: border-color 0.2s ease, box-shadow 0.2s ease; }
      .A11y-header-label { position: absolute; background: #FFF; border: 3px solid #CCC; border-radius: 4px; padding: 2px 4px; pointer-events: auto; text-align: left; white-space: nowrap; font-size: 12px; z-index: 9995; color: black; display: none; transition: all 0.2s ease; }
      .A11y-header-border { position: absolute; border: 3px solid #CCC; border-radius: 4px; z-index: 9993; display: none; pointer-events: none; transition: border-color 0.2s ease, box-shadow 0.2s ease; }
      .A11y-ib-border { position: absolute; border: 2px solid red; border-radius: 4px; z-index: 9996; pointer-events: none; transition: all 0.2s ease; display: none; }
      .A11y-ib-highlight { border-color: #c00 !important; box-shadow: 1px 2px 5px #f99; z-index: 9996; }
      .A11y-contrast-border { position: absolute; border: 2px solid blue; border-radius: 4px; z-index: 9996; pointer-events: none; transition: all 0.2s ease; display: none; }
      .A11y-contrast-highlight { border-color: #339 !important; box-shadow: 1px 2px 5px #99f; z-index: 9996; }
      .A11y-contrast-recommended { position: absolute; transition: all 0.2s ease; opacity: 0; visibility: hidden; pointer-events: auto; border-radius: 4px; min-width: 250px; z-index: 9997; }
      .A11y-contrast-recommended.visible {  opacity: 1; visibility: visible; }
      .A11y-contrast-segment { padding: 2px 4px; font-size: 12px; }
      .A11y-table-label { position: absolute; background: #FFF; border: 3px solid #CCC; border-radius: 7px; padding: 5px; pointer-events: auto; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; width: 300px; z-index: 9994; color: black; display: none; transition: all 0.2s ease; }
      .A11y-table-border { position: absolute; border: 3px solid #CCC; border-radius: 7px; z-index: 9993; display: none; pointer-events: none; transition: border-color 0.2s ease, box-shadow 0.2s ease; }
      .A11y-lang-border { position: absolute; border: 2px solid green; border-radius: 4px; z-index: 9996; pointer-events: none; transition: all 0.2s ease; display: none; }
      .A11y-lang-highlight { border-color: #2b2 !important; box-shadow: 1px 2px 6px #7f7; z-index: 9996; }
      .A11y-lang-info { position: absolute; transition: all 0.2s ease; opacity: 0; visibility: hidden; border-radius: 4px; pointer-events: auto; min-width: 175px; color: black; background-color: white; z-index: 9997; }
      .A11y-lang-info.visible {  opacity: 1; visibility: visible; }
      .A11y-lang-segment { padding: 2px 4px; font-size: 12px; }
    `;
        document.head.appendChild(style);
    }

    ensureGlobalStyles();

    async function runAll() {
        const container = document.body;
        Object.values(TOOLS).forEach(tool => tool.remove());
        for (const tool of Object.values(TOOLS)) {
            try {
                await setToolState(tool, true);
                await tool.run(container);
            } catch (error) {
                console.warn(`Could not run ${tool.key} while running all:`, error);
            }
        }
    }

    async function removeAll() {
        for (const tool of Object.values(TOOLS)) {
            try {
                await setToolState(tool, false);
                tool.remove();
            } catch (error) {
                console.warn(`Could not remove ${tool.key} while removing all:`, error);
            }
        }
        document.querySelectorAll('.AccessibilityHelper:not(.contrastInspector)').forEach(e => e.remove());
    }

    async function getSetting(request) {
        try {
            return await chrome.runtime.sendMessage({
                action: 'getSetting',
                value: request
            });
        } catch (error) {
            console.warn(`Unable to get setting "${request}":`, error);
            return null;
        }
    }

    async function setSetting(key, value) {
        try {
            return await chrome.runtime.sendMessage({
                action: 'setSetting',
                key,
                value
            });
        } catch (error) {
            console.warn(`Unable to set setting "${key}":`, error);
            return false;
        }
    }

    async function getToolState(tool) {
        return tempToolStates[tool.key];
    }

    async function setToolState(tool, value) {
        const current = tempToolStates[tool.key];
        tempToolStates[tool.key] = value;
        shouldAutoRun = await setAutoRun();
        if (shouldAutoRun) {
            const settingSet = await setSetting(tool.key, value);
            if (!settingSet) {
                tempToolStates[tool.key] = current;
            }
        }
    }

    async function toggleTool(tool, value) {
        await setToolState(tool, value);
        try {
            if (value) {
                await tool.run(document.body);
            } else {
                tool.remove();
            }
        } catch (e) { /* ignore */ }
    }

    function keyHandler(e) {
        let action;
        if (e.code === 'NumpadAdd' || e.keyCode === 107) {
            action = "activateAllA11yTools";
        } else if (e.code === 'NumpadSubtract' || e.keyCode === 109) {
            action = "deactivateAllA11yTools";
        } else {
            return;
        }
        try {
            chrome.runtime.sendMessage({ action }).catch(error => {
                console.warn(`Failed to request ${action}:`, error);
            });
        } catch (error) {
            console.warn(`Failed to request ${action}:`, error);
        }
    }
    (async () => {
        if (await getSetting("a11yHotkeys") === true) {
            document.addEventListener('keydown', keyHandler, true);
        }
    })();

    // Helper functions
    function isActuallyVisible(el) {
        if (!(el instanceof Element)) return false;

        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden') return false;

        const rect = el.getBoundingClientRect();

        if (rect.width === 0 || rect.height === 0) return false;

        let current = el;
        while (current) {
            if (current.closest('.AccessibilityHelper')) return false;

            if (current.tagName === 'DETAILS' && !current.open) return false;

            const style = getComputedStyle(current);

            if (style.display === 'none' || style.visibility === 'hidden') return false;

            if (current.className && current.className.toString().toLowerCase().includes('screenreadercontent')) return false;

            if (style.overflow === 'auto' || style.overflow === 'scroll' || style.overflowX === 'auto' || style.overflowY === 'auto' || style.overflowX === 'scroll' || style.overflowY === 'scroll') {
                const parentRect = current.getBoundingClientRect();
                if (
                    rect.bottom < parentRect.top ||
                    rect.top > parentRect.bottom ||
                    rect.right < parentRect.left ||
                    rect.left > parentRect.right
                ) {
                    return false;
                }
            }

            current = current.parentElement;
        }

        return true;
    }

    function escapeHtml(str) {
        return str.replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    const updateFunctions = new Set();

    // Tool implementations
    function runImageAltOverlay(container) {
        const tool = TOOLS.IMG;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10004'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                scanImages();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        function getAltText(img) {
            if (!img.hasAttribute('alt')) return chrome.i18n.getMessage("a11yAltMissing");
            const alt = img.alt.trim();
            return alt || chrome.i18n.getMessage("a11yAltDecorative");
        }

        function scanImages() {
            const images = container.querySelectorAll('img');
            images.forEach(img => {
                if (img.closest('.AccessibilityHelper')) return;
                if (img._a11yImgProcessed) return;
                img._a11yImgProcessed = true;
                overlayContainer._trackedElements.add(img);

                const altText = getAltText(img);
                let currentAltText = altText;
                const label = document.createElement('div');
                label.className = 'A11y-img-label';
                const safeAlt = escapeHtml(altText);
                label.innerHTML = `<span style="color:${altText === chrome.i18n.getMessage("a11yAltMissing") ? "#c00" : "#060"}">${chrome.i18n.getMessage("a11yAltCurrent", safeAlt)}</span>`;
                overlayContainer.appendChild(label);

                const border = document.createElement('div');
                border.className = 'A11y-img-border';
                overlayContainer.appendChild(border);

                function updatePositions() {
                    const r = img.getBoundingClientRect();
                    const visible = isActuallyVisible(img);
                    if (visible) {
                        label.style.display = 'block';
                        border.style.display = 'block';
                        label.style.top = r.top - label.offsetHeight - 8 + 'px';
                        label.style.left = r.left + 'px';
                        border.style.top = r.top - 8 + 'px';
                        border.style.left = r.left - 8 + 'px';
                        border.style.width = r.width + 16 + 'px';
                        border.style.height = r.height + 16 + 'px';
                        
                        const newAltText = getAltText(img);
                        if (newAltText !== currentAltText) {
                            currentAltText = newAltText;
                            const newSafeAlt = escapeHtml(newAltText);
                            const newLabel = `<span style="color:${newAltText === chrome.i18n.getMessage("a11yAltMissing") ? "#c00" : "#060"}">${chrome.i18n.getMessage("a11yAltCurrent", newSafeAlt)}</span>`;
                            label.innerHTML = newLabel;
                        }
                    } else {
                        label.style.display = 'none';
                        border.style.display = 'none';
                    }
                }

                function highlight() {
                    border.style.borderColor = '#393';
                    border.style.boxShadow = '1px 2px 5px #CCC';
                    label.style.borderColor = '#393';
                    label.style.boxShadow = '1px 2px 5px #CCC';
                }
                function unhighlight() {
                    border.style.borderColor = '#CCC';
                    border.style.boxShadow = 'none';
                    label.style.borderColor = '#CCC';
                    label.style.boxShadow = 'none';
                }

                img.addEventListener('pointerenter', highlight);
                img.addEventListener('pointerleave', unhighlight);
                img._highlightFunction = highlight;
                img._unhighlightFunction = unhighlight;
                label.addEventListener('pointerenter', highlight);
                label.addEventListener('pointerleave', unhighlight);

                updatePositions();

                const imgObserver = new MutationObserver(updatePositions);
                imgObserver.observe(img, { attributes: true, attributeFilter: ['src', 'alt', 'style', 'class', 'hidden'] });
                img._a11yImgObserver = imgObserver;
                img._updateFunction = updatePositions;

                document.addEventListener('scroll', img._updateFunction, { capture: true, passive: true });
                window.addEventListener('resize', img._updateFunction, { passive: true });
                updateFunctions.add(img._updateFunction);
            });
        }

        scanImages();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, { childList: true, subtree: true });
        overlayContainer._observer = observer;
    }

    function removeImageAltOverlay() {
        const tool = TOOLS.IMG;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) overlayContainer._observer.disconnect();
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            overlayContainer.remove();
        }

        const trackedElements = overlayContainer?._trackedElements;
        trackedElements?.forEach(img => {
            if (img._a11yImgObserver) {
                img._a11yImgObserver.disconnect();
                delete img._a11yImgObserver;
            }

            document.removeEventListener('scroll', img._updateFunction, { capture: true, passive: true });
            window.removeEventListener('resize', img._updateFunction, { passive: true });

            img.removeEventListener('pointerenter', img._highlightFunction);
            img.removeEventListener('pointerleave', img._unhighlightFunction);

            updateFunctions.delete(img._updateFunction);

            delete img._updateFunction;
            delete img._highlightFunction;
            delete img._unhighlightFunction;
            delete img._a11yImgProcessed;
        });
        trackedElements?.clear();
    }

    function runIframeLabelOverlay(container) {
        const tool = TOOLS.IFRAME;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10004'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        function getLabelText(f) {
            let title = f.title?.trim() || chrome.i18n.getMessage("a11yIframeEmpty");

            let ariaLabel = f.getAttribute('aria-label');
            let ariaLabelFrom = '';
            if (!ariaLabel && f.hasAttribute('aria-labelledby')) {
                ariaLabel = f.getAttribute('aria-labelledby')
                    .split(' ')
                    .map(id => document.getElementById(id)?.textContent?.trim() || chrome.i18n.getMessage("a11yIframeMissing"))
                    .join(', ');
                ariaLabelFrom = ` ${chrome.i18n.getMessage("a11yIframeUsesLabelledBy")}`;
            }
            if (!ariaLabel) ariaLabel = chrome.i18n.getMessage("a11yIframeMissing");

            let ariaDesc = f.getAttribute('aria-description');
            let ariaDescFrom = '';
            if (!ariaDesc && f.hasAttribute('aria-describedby')) {
                ariaDesc = f.getAttribute('aria-describedby')
                    .split(' ')
                    .map(id => document.getElementById(id)?.textContent?.trim() || chrome.i18n.getMessage("a11yIframeEmpty"))
                    .join(', ');
                ariaDescFrom = ` ${chrome.i18n.getMessage("a11yIframeUsesDescribedBy")}`;
            }
            if (!ariaDesc) ariaDesc = chrome.i18n.getMessage("a11yIframeEmpty");

            const ariaLabelEmoji = ariaLabel !== chrome.i18n.getMessage("a11yIframeMissing") ? '🔊' : '🔇';
            const ariaDescEmoji = ariaDesc !== chrome.i18n.getMessage("a11yIframeEmpty") ? '🔊' : '🔇';
            const titleEmoji =
                  title !== chrome.i18n.getMessage("a11yIframeEmpty") && ariaLabel === chrome.i18n.getMessage("a11yIframeMissing") && ariaDesc === chrome.i18n.getMessage("a11yIframeEmpty")
            ? '🔊'
            : '🔇';

            const ariaLabelColor = ariaLabel === chrome.i18n.getMessage("a11yIframeMissing") || ariaLabel.toLowerCase().includes('video player') ? '#c00' : '#060';
            const ariaDescColor = ariaDesc !== chrome.i18n.getMessage("a11yIframeEmpty") ? '#c00' : '#060';
            const titleColor = titleEmoji === '🔊' ? '#c00' : '#060';

            return (
                `<span style="color:${ariaLabelColor}; font-weight: bold">${ariaLabelEmoji} Aria-label: ${escapeHtml(ariaLabel)}${escapeHtml(ariaLabelFrom)}</span>\n` +
                `<span style="color:${ariaDescColor}">${ariaDescEmoji} Aria-description: ${escapeHtml(ariaDesc)}${escapeHtml(ariaDescFrom)}</span>\n` +
                `<span style="color:${titleColor}">${titleEmoji} Title: ${escapeHtml(title)}</span>`
            );
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                scanIframes();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        function scanIframes() {
            container.querySelectorAll('iframe').forEach(f => {
                if (f.closest('.AccessibilityHelper')) return;
                if (f._a11yIframeProcessed) return;
                f._a11yIframeProcessed = true;
                overlayContainer._trackedElements.add(f);

                const label = document.createElement('div');
                label.className = 'A11y-iframe-label';
                let currentLabel = getLabelText(f);
                label.innerHTML = currentLabel;
                overlayContainer.appendChild(label);

                const border = document.createElement('div');
                border.className = 'A11y-iframe-border';
                overlayContainer.appendChild(border);

                function updatePositions() {
                    const r = f.getBoundingClientRect();
                    const visible = isActuallyVisible(f);

                    if (visible) {
                        label.style.display = 'block';
                        border.style.display = 'block';

                        label.style.top = r.top - label.offsetHeight - 8 + 'px';
                        label.style.left = r.left + 'px';

                        border.style.top = r.top - 8 + 'px';
                        border.style.left = r.left - 8 + 'px';
                        border.style.width = r.width + 16 + 'px';
                        border.style.height = r.height + 16 + 'px';

                        const newLabel = getLabelText(f);
                        if (currentLabel !== newLabel) {
                            currentLabel = newLabel;
                            label.innerHTML = newLabel;
                        }
                    } else {
                        label.style.display = 'none';
                        border.style.display = 'none';
                    }
                }

                function highlight() {
                    label.style.borderColor = '#393';
                    label.style.boxShadow = '1px 2px 5px #CCC';
                    border.style.borderColor = '#393';
                    border.style.boxShadow = '1px 2px 5px #CCC';
                }

                function unhighlight() {
                    label.style.borderColor = '#CCC';
                    label.style.boxShadow = 'none';
                    border.style.borderColor = '#CCC';
                    border.style.boxShadow = 'none';
                }

                f.addEventListener('pointerenter', highlight);
                f.addEventListener('pointerleave', unhighlight);
                label.addEventListener('pointerenter', highlight);
                label.addEventListener('pointerleave', unhighlight);

                f._highlightFunction = highlight;
                f._unhighlightFunction = unhighlight;

                updatePositions();

                const iframeObserver = new MutationObserver(updatePositions);
                iframeObserver.observe(f, {
                    attributes: true,
                    attributeFilter: [
                        'title',
                        'aria-label',
                        'aria-labelledby',
                        'aria-description',
                        'aria-describedby',
                        'style',
                        'class',
                        'hidden',
                        'open'
                    ]
                });

                f._a11yIframeObserver = iframeObserver;
                f._updateFunction = updatePositions;

                document.addEventListener('scroll', updatePositions, { capture: true, passive: true });
                window.addEventListener('resize', updatePositions, { passive: true });
                updateFunctions.add(updatePositions);
            });
        }

        scanIframes();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, { childList: true, subtree: true });
        overlayContainer._observer = observer;
    }

    function removeIframeLabelOverlay() {
        const tool = TOOLS.IFRAME;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) overlayContainer._observer.disconnect();
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            overlayContainer.remove();
        }

        const trackedElements = overlayContainer?._trackedElements;
        trackedElements?.forEach(f => {
            if (f._a11yIframeObserver) {
                f._a11yIframeObserver.disconnect();
                delete f._a11yIframeObserver;
            }

            document.removeEventListener('scroll', f._updateFunction, { capture: true, passive: true });
            window.removeEventListener('resize', f._updateFunction, { passive: true });

            f.removeEventListener('pointerenter', f._highlightFunction);
            f.removeEventListener('pointerleave', f._unhighlightFunction);

            updateFunctions.delete(f._updateFunction);

            delete f._updateFunction;
            delete f._highlightFunction;
            delete f._unhighlightFunction;
            delete f._a11yIframeProcessed;
        });
        trackedElements?.clear();
    }

    function runHeadingTagOverlay(container) {
        const tool = TOOLS.HEADING;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10005'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                scanHeaders();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        function scanHeaders() {
            const headers = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
            headers.forEach(h => {
                if (h.closest('.AccessibilityHelper')) return;
                if (h._a11yHeaderProcessed) return;
                h._a11yHeaderProcessed = true;
                overlayContainer._trackedElements.add(h);

                const label = document.createElement('div');
                label.className = 'A11y-header-label';
                label.textContent = h.tagName;
                overlayContainer.appendChild(label);

                const border = document.createElement('div');
                border.className = 'A11y-header-border';
                overlayContainer.appendChild(border);

                function updatePositions() {
                    const r = h.getBoundingClientRect();
                    const visible = isActuallyVisible(h);
                    if (visible) {
                        const newLabel = h.tagName;
                        if (label.textContent !== newLabel) {
                            label.textContent = newLabel;
                        }
                        label.style.display = 'block';
                        border.style.display = 'block';
                        label.style.top = r.top - label.offsetHeight + 3 + 'px';
                        label.style.left = r.left + 'px';
                        border.style.top = r.top + 'px';
                        border.style.left = r.left + 'px';
                        border.style.width = r.width + 'px';
                        border.style.height = r.height + 'px';
                    } else {
                        label.style.display = 'none';
                        border.style.display = 'none';
                    }
                }

                function highlight() {
                    border.style.borderColor = '#393';
                    border.style.boxShadow = '1px 2px 5px #CCC';
                    label.style.borderColor = '#393';
                    label.style.boxShadow = '1px 2px 5px #CCC';
                }
                function unhighlight() {
                    border.style.borderColor = '#CCC';
                    border.style.boxShadow = 'none';
                    label.style.borderColor = '#CCC';
                    label.style.boxShadow = 'none';
                }

                h.addEventListener('pointerenter', highlight);
                h.addEventListener('pointerleave', unhighlight);
                h._highlightFunction = highlight;
                h._unhighlightFunction = unhighlight;
                label.addEventListener('pointerenter', highlight);
                label.addEventListener('pointerleave', unhighlight);

                updatePositions();

                const headerObserver = new MutationObserver(updatePositions);
                headerObserver.observe(h, { attributes: true, attributeFilter: ['style', 'class', 'hidden', 'open'] });
                h._a11yHeaderObserver = headerObserver;
                h._updateFunction = updatePositions;

                document.addEventListener('scroll', h._updateFunction, { capture: true, passive: true });
                window.addEventListener('resize', h._updateFunction, { passive: true });
                updateFunctions.add(h._updateFunction);
            });
        }

        scanHeaders();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, { childList: true, subtree: true });
        overlayContainer._observer = observer;
    }

    function removeHeadingTagOverlay() {
        const tool = TOOLS.HEADING;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) overlayContainer._observer.disconnect();
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            overlayContainer.remove();
        }

        const trackedElements = overlayContainer?._trackedElements;
        trackedElements?.forEach(h => {
            if (h._a11yHeaderObserver) {
                h._a11yHeaderObserver.disconnect();
                delete h._a11yHeaderObserver;
            }

            document.removeEventListener('scroll', h._updateFunction, { capture: true, passive: true });
            window.removeEventListener('resize', h._updateFunction, { passive: true });

            h.removeEventListener('pointerenter', h._highlightFunction);
            h.removeEventListener('pointerleave', h._unhighlightFunction);

            updateFunctions.delete(h._updateFunction);

            delete h._updateFunction;
            delete h._highlightFunction;
            delete h._unhighlightFunction;
            delete h._a11yHeaderProcessed;
        });
        trackedElements?.clear();
    }

    function runIBTagHighlights(container) {
        const tool = TOOLS.IB;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10006'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        function hasText(el) {
            return Array.from(el.childNodes)
                .filter(n => n.nodeType === Node.TEXT_NODE)
                .map(n => n.textContent.trim())
                .join('').length > 0;
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                scanIB();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        function scanIB() {
            const nodes = container.querySelectorAll('i, b');

            nodes.forEach(el => {
                if (el.closest('.AccessibilityHelper')) return;
                if (el._a11yIBProcessed) return;
                if (!hasText(el)) return;

                el._a11yIBProcessed = true;
                overlayContainer._trackedElements.add(el);

                const border = document.createElement('div');
                border.className = 'A11y-ib-border';
                overlayContainer.appendChild(border);

                function updatePosition() {
                    const r = el.getBoundingClientRect();
                    const visible = isActuallyVisible(el);

                    if (visible) {
                        border.style.display = 'block';
                        border.style.top = Math.round(r.top - 4) + 'px';
                        border.style.left = Math.round(r.left - 4) + 'px';
                        border.style.width = Math.round(r.width + 8) + 'px';
                        border.style.height = Math.round(r.height + 8) + 'px';
                    } else {
                        border.style.display = 'none';
                    }
                }

                function highlight() {
                    border.classList.add('A11y-ib-highlight');
                }

                function unhighlight() {
                    border.classList.remove('A11y-ib-highlight');
                }

                el.addEventListener('pointerenter', highlight);
                el.addEventListener('pointerleave', unhighlight);

                el._highlightFunction = highlight;
                el._unhighlightFunction = unhighlight;
                el._updateFunction = updatePosition;

                updatePosition();

                const observer = new MutationObserver(updatePosition);
                observer.observe(el, {
                    attributes: true,
                    attributeFilter: ['style', 'class', 'hidden']
                });

                el._a11yIBObserver = observer;

                document.addEventListener('scroll', updatePosition, { capture: true, passive: true });
                window.addEventListener('resize', updatePosition, { passive: true });
                updateFunctions.add(updatePosition);
            });
        }

        scanIB();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, { childList: true, subtree: true });
        overlayContainer._observer = observer;
    }

    function removeIBTagHighlights() {
        const tool = TOOLS.IB;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) overlayContainer._observer.disconnect();
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            overlayContainer.remove();
        }

        const trackedElements = overlayContainer?._trackedElements;
        trackedElements?.forEach(el => {
            if (el._a11yIBObserver) {
                el._a11yIBObserver.disconnect();
                delete el._a11yIBObserver;
            }

            document.removeEventListener('scroll', el._updateFunction, { capture: true, passive: true });
            window.removeEventListener('resize', el._updateFunction, { passive: true });

            el.removeEventListener('pointerenter', el._highlightFunction);
            el.removeEventListener('pointerleave', el._unhighlightFunction);

            updateFunctions.delete(el._updateFunction);

            delete el._updateFunction;
            delete el._highlightFunction;
            delete el._unhighlightFunction;
            delete el._a11yIBProcessed;
        });
        trackedElements?.clear();
    }

    function runContrastHighlights(container) {
        const tool = TOOLS.CONTRAST;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10006'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage(), {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false
        });

        function luminance(r, g, b) {
            const a = [r, g, b].map(v => {
                v /= 255;
                return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
            });
            return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
        }

        function contrastRatio(color1, color2) {
            const rgb1 = parseComputedRgb(color1);
            const rgb2 = parseComputedRgb(color2);

            if (!rgb1 || !rgb2 || rgb1.a !== 1 || rgb2.a !== 1) {
                console.warn(`Unable to compute contrast ratio for ${color1} and ${color2}.`);
                return null;
            }

            const l1 = luminance(rgb1.r, rgb1.g, rgb1.b);
            const l2 = luminance(rgb2.r, rgb2.g, rgb2.b);

            return l1 > l2
                ? (l1 + 0.05) / (l2 + 0.05)
            : (l2 + 0.05) / (l1 + 0.05);
        }

        function parseComputedRgb(value) {
            if (!value) return null;

            const text = value.trim().toLowerCase();

            const srgbMatch = text.match(/^color\(\s*srgb\s+(.+)\)$/);
            if (srgbMatch) {
                const pieces = srgbMatch[1].split("/");
                if (pieces.length > 2) return null;

                const channels = pieces[0].trim().split(/\s+/);
                if (channels.length !== 3) return null;

                function parseSrgbChannel(channel) {
                    const value = parseFloat(channel);
                    if (!Number.isFinite(value)) return null;

                    const normalized = channel.endsWith("%") ? value / 100 : value;
                    if (normalized < 0 || normalized > 1) return null;

                    return normalized * 255;
                }

                const [r, g, b] = channels.map(parseSrgbChannel);

                const alphaText = pieces[1]?.trim();
                const alphaValue = alphaText === undefined
                    ? 1
                    : parseFloat(alphaText) / (alphaText.endsWith("%") ? 100 : 1);

                if (
                    r === null || g === null || b === null ||
                    !Number.isFinite(alphaValue)
                ) {
                    return null;
                }

                return { r, g, b, a: Math.min(1, Math.max(0, alphaValue)) };
            }

            if (text === "transparent") {
                return { r: 0, g: 0, b: 0, a: 0 };
            }

            const match = text.match(/^rgba?\((.*)\)$/);
            if (!match) return null;

            const [channelsText, slashAlpha] = match[1].split("/");
            let parts = channelsText.includes(",")
                ? channelsText.split(",").map(part => part.trim())
                : channelsText.trim().split(/\s+/);

            let alphaText = slashAlpha?.trim();

            if (parts.length === 4 && alphaText === undefined) {
                alphaText = parts.pop();
            }

            if (parts.length !== 3) return null;

            function parseChannel(channel) {
                const number = parseFloat(channel);
                if (!Number.isFinite(number)) return null;

                return channel.endsWith("%")
                    ? Math.min(255, Math.max(0, number * 2.55))
                    : Math.min(255, Math.max(0, number));
            }

            function parseAlpha(alpha) {
                if (alpha === undefined) return 1;

                const number = parseFloat(alpha);
                if (!Number.isFinite(number)) return null;

                return Math.min(1, Math.max(0, alpha.endsWith("%") ? number / 100 : number));
            }

            const [r, g, b] = parts.map(parseChannel);
            const a = parseAlpha(alphaText);

            if (r === null || g === null || b === null || a === null) return null;

            return { r, g, b, a };
        }

        function compositeOver(source, backdrop) {
            const a = source.a;
            return {
                r: source.r * a + backdrop.r * (1 - a),
                g: source.g * a + backdrop.g * (1 - a),
                b: source.b * a + backdrop.b * (1 - a),
                a: 1
            };
        }

        function formatRgb(color) {
            const formatChannel = value => Number(value.toFixed(3));
            return `rgb(${formatChannel(color.r)}, ${formatChannel(color.g)}, ${formatChannel(color.b)})`;
        }

        function getEffectiveColor(el, bg) {
            const text = getComputedStyle(el).color;
            const color = parseComputedRgb(text);
            const bg_color = parseComputedRgb(bg);

            if (!color) {
                console.warn(`Unable to parse RGB for ${text}.`);
                return null;
            }
            if (!bg_color) {
                console.warn(`Unable to parse RGB for ${bg}`);
                return null;
            }

            return formatRgb(compositeOver(color, bg_color));
        }

        function getEffectiveBackground(el) {
            const layers = [];

            for (let current = el; current; current = current.parentElement) {
                const cssColor = getComputedStyle(current).backgroundColor;
                const color = parseComputedRgb(cssColor);
                if (!color) {
                    console.warn(`Unable to parse RGB for ${cssColor}.`);
                    return null;
                }
                if (color.a > 0) {
                    layers.push(color);
                    if (color.a === 1) break;
                }
                if (current === document.documentElement) break;
            }

            let result = { r: 255, g: 255, b: 255, a: 1 };

            for (let i = layers.length - 1; i >= 0; i--) {
                result = compositeOver(layers[i], result);
            }

            return formatRgb(result);
        }

        function getContrastThreshold(style) {
            const fontSize = parseFloat(style.fontSize) || 0;
            const fontWeight = parseInt(style.fontWeight, 10) || 400;
            const isLargeText =
                fontSize >= 24 ||
                (fontSize >= 18.67 && fontWeight >= 700);

            return isLargeText ? 3.0 : 4.5;
        }

        function passesContrast(el) {
            const style = getComputedStyle(el);
            const bg = getEffectiveBackground(el);
            if (!bg) return null;
            const color = getEffectiveColor(el, bg);
            if (!color) return null;

            const ratio = contrastRatio(color, bg);
            if (ratio === null) return null;

            const threshold = getContrastThreshold(style);

            return { passes: ratio >= threshold, ratio, threshold, color, bg };
        }

        function findClosestColor(el, textColor, backgroundColor) {
            const style = getComputedStyle(el);
            const threshold = getContrastThreshold(style);

            function rgbToHsl(r, g, b) {
                r /= 255;
                g /= 255;
                b /= 255;

                const max = Math.max(r, g, b);
                const min = Math.min(r, g, b);
                const delta = max - min;

                let h = 0;
                let s = 0;
                const l = (max + min) / 2;

                if (delta !== 0) {
                    s = delta / (1 - Math.abs(2 * l - 1));

                    if (max === r) {
                        h = 60 * (((g - b) / delta) % 6);
                    } else if (max === g) {
                        h = 60 * ((b - r) / delta + 2);
                    } else {
                        h = 60 * ((r - g) / delta + 4);
                    }

                    if (h < 0) {
                        h += 360;
                    }
                }

                return { h, s, l };
            }

            function hslToRgb(h, s, l) {
                const c = (1 - Math.abs(2 * l - 1)) * s;
                const x = c * (1 - Math.abs((h / 60) % 2 - 1));
                const m = l - c / 2;

                let r = 0;
                let g = 0;
                let b = 0;

                if (h < 60) {
                    r = c;
                    g = x;
                } else if (h < 120) {
                    r = x;
                    g = c;
                } else if (h < 180) {
                    g = c;
                    b = x;
                } else if (h < 240) {
                    g = x;
                    b = c;
                } else if (h < 300) {
                    r = x;
                    b = c;
                } else {
                    r = c;
                    b = x;
                }

                return {
                    r: Math.round((r + m) * 255),
                    g: Math.round((g + m) * 255),
                    b: Math.round((b + m) * 255)
                };
            }

            function rgbString(rgb) {
                return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
            }

            function getClosestColor(colorToChange, fixedColor) {
                const hsl = rgbToHsl(
                    colorToChange.r,
                    colorToChange.g,
                    colorToChange.b
                );

                let closest = null;

                for (let i = 0; i <= 1000; i++) {
                    const lightness = i / 1000;

                    const candidate = hslToRgb(
                        hsl.h,
                        hsl.s,
                        lightness
                    );

                    const ratio = contrastRatio(
                        rgbString(candidate),
                        rgbString(fixedColor)
                    );
                    if (ratio === null) {
                        console.warn(`Unable to compute contrast ratio for ${rgbString(candidate)} and ${rgbString(fixedColor)}.`);
                        return null;
                    }

                    if (ratio >= threshold) {
                        const distance = Math.abs(lightness - hsl.l);

                        if (
                            closest === null ||
                            distance < closest.distance
                        ) {
                            closest = {
                                color: rgbString(candidate),
                                distance: distance
                            };
                        }
                    }
                }

                return closest?.color ?? null;
            }

            const text = parseComputedRgb(textColor);
            const background = parseComputedRgb(backgroundColor);

            if (!text || !background) {
                return {
                    text: null,
                    background: null
                };
            }

            const closestTextColor = getClosestColor(
                text,
                background
            );

            const closestBackgroundColor = getClosestColor(
                background,
                text
            );

            const possibleChanges = {
                text: null,
                background: null
            };

            if (closestTextColor && closestTextColor !== textColor) {
                possibleChanges.text = closestTextColor;
            }

            if (closestBackgroundColor && closestBackgroundColor !== backgroundColor) {
                possibleChanges.background = closestBackgroundColor;
            }

            return possibleChanges;
        }

        function rgbToHex(color) {
            const rgb = parseComputedRgb(color);

            if (!rgb || rgb.a !== 1) return null;

            return "#" + [rgb.r, rgb.g, rgb.b]
                .map(channel => Math.round(channel)
                    .toString(16)
                    .padStart(2, "0"))
                .join("")
                .toUpperCase();
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                scanContrast();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        function scanContrast() {
            const walker = document.createTreeWalker(
                container,
                NodeFilter.SHOW_TEXT,
                {
                    acceptNode(node) {
                        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;

                        const parent = node.parentElement;
                        if (!parent) return NodeFilter.FILTER_REJECT;

                        if (!isActuallyVisible(parent)) return NodeFilter.FILTER_REJECT;

                        if (
                            parent.closest('.AccessibilityHelper') ||
                            parent.closest('.sr-only, .screenreader-only')
                        ) {
                            return NodeFilter.FILTER_REJECT;
                        }

                        return NodeFilter.FILTER_ACCEPT;
                    }
                }
            );

            const processedParents = new Set();

            while (walker.nextNode()) {
                const el = walker.currentNode.parentElement;
                if (!el || processedParents.has(el)) continue;

                processedParents.add(el);

                if (el._a11yContrastProcessed) continue;
                if (!isActuallyVisible(el)) continue;

                const text = Array.from(el.childNodes)
                .filter(n => n.nodeType === Node.TEXT_NODE)
                .map(n => n.textContent.trim())
                .join('');

                if (!text) continue;

                const passesContrastResult = passesContrast(el);
                if (!passesContrastResult || passesContrastResult.passes) continue;

                el._a11yContrastProcessed = true;
                overlayContainer._trackedElements.add(el);

                const border = document.createElement('div');
                border.className = 'A11y-contrast-border';
                overlayContainer.appendChild(border);

                const recommendedColors = document.createElement('div');
                recommendedColors.className = 'A11y-contrast-recommended';
                overlayContainer.appendChild(recommendedColors);

                const defaultColor = document.createElement('div');
                defaultColor.className = 'A11y-contrast-segment';
                defaultColor.style.backgroundColor = passesContrastResult.bg;
                defaultColor.style.color = passesContrastResult.color;
                defaultColor.innerHTML = chrome.i18n.getMessage("a11yContrastFailsMessage", [rgbToHex(passesContrastResult.color), rgbToHex(passesContrastResult.bg)]) + "<br>" + chrome.i18n.getMessage("a11yContrastFailsRatio", [numberFormat.format(passesContrastResult.ratio), numberFormat.format(passesContrastResult.threshold)]);
                recommendedColors.appendChild(defaultColor);

                let newColors = { text: null, background: null };
                const newText = document.createElement('div');
                newText.className = 'A11y-contrast-segment';
                const newBackground = document.createElement('div');
                newBackground.className = 'A11y-contrast-segment';

                function updatePosition() {
                    const r = el.getBoundingClientRect();

                    if (isActuallyVisible(el)) {
                        const newPassesContrastResult = passesContrast(el);
                        if (!newPassesContrastResult || newPassesContrastResult.passes) {
                            hasContrastFailure = false;
                            border.style.display = 'none';
                            hideContrastHighlight();
                            return;
                        }
                        hasContrastFailure = true;
                        border.style.display = 'block';
                        border.style.top = Math.round(r.top - 4) + 'px';
                        border.style.left = Math.round(r.left - 4) + 'px';
                        border.style.width = Math.round(r.width + 8) + 'px';
                        border.style.height = Math.round(r.height + 8) + 'px';
                        recommendedColors.style.top = Math.round(r.top - 4) + "px";
                        recommendedColors.style.left = (Math.round(r.left + 2) + r.width / 2) + "px";
                        recommendedColors.style.transform = 'translate(-50%, -100%)';

                        defaultColor.style.backgroundColor = newPassesContrastResult.bg;
                        defaultColor.style.color = newPassesContrastResult.color;
                        const newLabelDefaultColor = chrome.i18n.getMessage("a11yContrastFailsMessage", [rgbToHex(newPassesContrastResult.color), rgbToHex(newPassesContrastResult.bg)]) + "<br>" + chrome.i18n.getMessage("a11yContrastFailsRatio", [numberFormat.format(newPassesContrastResult.ratio), numberFormat.format(newPassesContrastResult.threshold)]);
                        if (defaultColor.innerHTML !== newLabelDefaultColor) {
                            defaultColor.innerHTML = newLabelDefaultColor;
                        }
                        newColors = findClosestColor(el, newPassesContrastResult.color, newPassesContrastResult.bg);
                        if (newColors.text) {
                            newText.style.backgroundColor = newPassesContrastResult.bg;
                            newText.style.color = newColors.text;
                            const newLabelNewText = chrome.i18n.getMessage("a11yContrastSuggestText", rgbToHex(newColors.text)) + "<br>" + chrome.i18n.getMessage("a11yContrastClickCopy");
                            if (newText.innerHTML !== newLabelNewText) {
                                newText.innerHTML = newLabelNewText;
                            }
                            if (!recommendedColors.contains(newText)) {
                                recommendedColors.appendChild(newText);
                            }
                        } else {
                            newText.remove();
                        }
                        if (newColors.background) {
                            newBackground.style.backgroundColor = newColors.background;
                            newBackground.style.color = newPassesContrastResult.color;
                            const newLabelNewBackground = chrome.i18n.getMessage("a11yContrastSuggestBackground", rgbToHex(newColors.background)) + "<br>" + chrome.i18n.getMessage("a11yContrastRightClickCopy");
                            if (newBackground.innerHTML !== newLabelNewBackground) {
                                newBackground.innerHTML = newLabelNewBackground;
                            }
                            if (!recommendedColors.contains(newBackground)) {
                                recommendedColors.appendChild(newBackground);
                            }
                        } else {
                            newBackground.remove();
                        }
                        if (sourceHovered || popupHovered) {
                            show();
                        }
                    } else {
                        hasContrastFailure = false;
                        border.style.display = 'none';
                        hideContrastHighlight();
                    }
                }

                let sourceHovered = false;
                let popupHovered = false;
                let hideTimer;
                let hasContrastFailure = true;

                function hideContrastHighlight() {
                    clearTimeout(hideTimer);
                    sourceHovered = false;
                    popupHovered = false;
                    border.classList.remove('A11y-contrast-highlight');
                    recommendedColors.classList.remove('visible');
                }

                function show() {
                    if (!hasContrastFailure) return;
                    clearTimeout(hideTimer);
                    border.classList.add('A11y-contrast-highlight');
                    recommendedColors.classList.add('visible');
                }

                function scheduleHide() {
                    clearTimeout(hideTimer);
                    hideTimer = setTimeout(() => {
                        if (!sourceHovered && !popupHovered) {
                            border.classList.remove('A11y-contrast-highlight');
                            recommendedColors.classList.remove('visible');
                        }
                    }, 150);
                }

                function highlightBorder() {
                    sourceHovered = true;
                    show();
                }
                
                function unhighlightBorder() {
                    sourceHovered = false;
                    scheduleHide();
                }

                function highlightPopup() {
                    popupHovered = true;
                    show();
                }

                function unhighlightPopup() {
                    popupHovered = false;
                    scheduleHide();
                }

                function copyTextColor(e) {
                    if (!e.shiftKey) return;
                    if (e.button === 0 && newColors.text) {
                        window.top.postMessage({
                            channel: "autoA11yTools",
                            action: "copyColor",
                            color: rgbToHex(newColors.text)
                        }, "*");
                        e.preventDefault();
                        e.stopPropagation();
                    }
                }

                function copyBackgroundColor(e) {
                    if (!e.shiftKey) return;
                    if (newColors.background) {
                        window.top.postMessage({
                            channel: "autoA11yTools",
                            action: "copyColor",
                            color: rgbToHex(newColors.background)
                        }, "*");
                        e.preventDefault();
                        e.stopPropagation();
                    }
                }

                function preventHighlightText(e) {
                    if (!e.shiftKey) return;
                    e.preventDefault();
                }

                el._contrastBorder = border;
                el._contrastPopup = recommendedColors;
                el._contrastUpdate = updatePosition;
                el._contrastHighlight = highlightBorder;
                el._contrastUnhighlight = unhighlightBorder;
                el._contrastHighlightPopup = highlightPopup;
                el._contrastUnhighlightPopup = unhighlightPopup;
                el._contrastCopyText = copyTextColor;
                el._contrastCopyBackground = copyBackgroundColor;
                el._preventHighlightText = preventHighlightText;

                el.addEventListener('pointerenter', highlightBorder);
                el.addEventListener('pointerleave', unhighlightBorder);
                recommendedColors.addEventListener('pointerenter', highlightPopup);
                recommendedColors.addEventListener('pointerleave', unhighlightPopup);
                el.addEventListener('pointerdown', preventHighlightText);
                el.addEventListener('click', copyTextColor);
                el.addEventListener('contextmenu', copyBackgroundColor);

                const attrObserver = new MutationObserver(updatePosition);
                attrObserver.observe(el, {
                    attributes: true,
                    attributeFilter: ['style', 'class', 'hidden']
                });

                el._contrastObserver = attrObserver;

                document.addEventListener('scroll', updatePosition, { capture: true, passive: true });
                window.addEventListener('resize', updatePosition, { passive: true });

                updateFunctions.add(updatePosition);

                updatePosition();
            }
        }

        scanContrast();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        if (overlayContainer._container && overlayContainer._linkHandler) {
            overlayContainer._container.removeEventListener('pointerover', overlayContainer._linkHandler);
            overlayContainer._container.removeEventListener('pointerout', overlayContainer._linkHandler);
        }
        if (overlayContainer._copyColorMessageHandler) {
            window.removeEventListener("message", overlayContainer._copyColorMessageHandler);
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['style', 'class', 'open', 'hidden']
        });
        
        const linkHandler = event => {
            const link = event.target.closest?.('a');
            if (!link || !container.contains(link)) return;
            if (link.closest('.AccessibilityHelper')) return;
            requestScan();
        }
        container.addEventListener('pointerover', linkHandler);
        container.addEventListener('pointerout', linkHandler);

        if (window === window.top) {
            const copyColorMessageHandler = e => {
                const message = e.data;
                if (message?.channel !== "autoA11yTools") return;
                if (message.action !== "copyColor") return;
                if (!/^#[0-9a-f]{6}$/i.test(message.color)) return;
                navigator.clipboard.writeText(message.color).catch(error => {
                    console.warn("Unable to copy color:", error);
                });
            };
            window.addEventListener("message", copyColorMessageHandler);
            overlayContainer._copyColorMessageHandler = copyColorMessageHandler;
        }

        overlayContainer._observer = observer;
        overlayContainer._container = container;
        overlayContainer._linkHandler = linkHandler;
    }

    function removeContrastHighlights() {
        const tool = TOOLS.CONTRAST;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) {
                overlayContainer._observer.disconnect();
            }
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            if (overlayContainer._container && overlayContainer._linkHandler) {
                overlayContainer._container.removeEventListener('pointerover', overlayContainer._linkHandler);
                overlayContainer._container.removeEventListener('pointerout', overlayContainer._linkHandler);
            }
            if (overlayContainer._copyColorMessageHandler) {
                window.removeEventListener("message", overlayContainer._copyColorMessageHandler);
            }

            const trackedElements = overlayContainer?._trackedElements;
            trackedElements?.forEach(el => {
                if (el._contrastObserver) {
                    el._contrastObserver.disconnect();
                    delete el._contrastObserver;
                }

                document.removeEventListener('scroll', el._contrastUpdate, { capture: true, passive: true });
                window.removeEventListener('resize', el._contrastUpdate, { passive: true });

                el.removeEventListener('pointerenter', el._contrastHighlight);
                el.removeEventListener('pointerleave', el._contrastUnhighlight);
                el._contrastPopup.removeEventListener('pointerenter', el._contrastHighlightPopup);
                el._contrastPopup.removeEventListener('pointerleave', el._contrastUnhighlightPopup);
                el.removeEventListener('click', el._contrastCopyText);
                el.removeEventListener('contextmenu', el._contrastCopyBackground);
                el.removeEventListener('pointerdown', el._preventHighlightText);

                updateFunctions.delete(el._contrastUpdate);

                if (el._contrastBorder) {
                    el._contrastBorder.remove();
                }
                if (el._contrastPopup) {
                    el._contrastPopup.remove();
                }

                delete el._contrastBorder;
                delete el._contrastPopup;
                delete el._contrastUpdate;
                delete el._contrastHighlight;
                delete el._contrastUnhighlight;
                delete el._contrastHighlightPopup;
                delete el._contrastUnhighlightPopup;
                delete el._contrastCopyText;
                delete el._contrastCopyBackground;
                delete el._a11yContrastProcessed;
                delete el._preventHighlightText;
            });
            trackedElements?.clear();

            overlayContainer.remove();
        }
    }

    async function runLangHighlights(container) {
        const tool = TOOLS.LANG;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10006'
        });

        if (!overlayContainer._trackedMatches) {
            overlayContainer._trackedMatches = new Map();
        }

        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage(),{
            style: "percent",
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });

        async function predictLanguage(text) {
            const cached = getCachedLanguage(text);
            if (cached) {
                return cached;
            }
            try {
                const response = await chrome.runtime.sendMessage({
                    action: "runLanguageModel",
                    value: text
                });
                if (response?.success) {
                    setCachedLanguage(text, response);
                    return response;
                } else {
                    console.error("Language model failed:", response?.error);
                    return { language: chrome.i18n.getMessage("a11yLangUnknownLanguage"), confidence: 0, probabilities: [] };
                }
            } catch (error) {
                console.error("No response from language model:", error);
                return { language: chrome.i18n.getMessage("a11yLangUnknownLanguage"), confidence: 0, probabilities: [] };
            }
        }

        function getNearestLang(el) {
            while (el && el.nodeType === 1) {
                if (el.hasAttribute('lang')) {
                    return el.getAttribute('lang').toLowerCase();
                }
                el = el.parentElement;
            }
            return null;
        }

        function shouldSkip(node) {
            return !!node.closest('.AccessibilityHelper, .sr-only, .screenreader-only');
        }

        function createBorder(declaredLanguage, detectedLanguage, confidence) {
            const el = document.createElement('div');
            el.className = 'A11y-lang-border';
            overlayContainer.appendChild(el);

            const langInfo = document.createElement('div');
            langInfo.className = 'A11y-lang-info';
            overlayContainer.appendChild(langInfo);

            const declaredLang = document.createElement('div');
            declaredLang.className = 'A11y-lang-segment';
            declaredLang.textContent = chrome.i18n.getMessage("a11yLangDeclared", declaredLanguage);
            langInfo.appendChild(declaredLang);

            const detectedLang = document.createElement('div');
            detectedLang.className = 'A11y-lang-segment';
            detectedLang.textContent = chrome.i18n.getMessage("a11yLangDetected", detectedLanguage);
            langInfo.appendChild(detectedLang);

            const confidenceLang = document.createElement('div');
            confidenceLang.className = 'A11y-lang-segment';
            langInfo.appendChild(confidenceLang);

            function updateInfo(declaredLanguage, detectedLanguage, confidence) {
                const newDeclaredLang = chrome.i18n.getMessage("a11yLangDeclared", declaredLanguage);
                if (declaredLang.textContent !== newDeclaredLang) {
                    declaredLang.textContent = newDeclaredLang;
                }
                const newDetectedLang = chrome.i18n.getMessage("a11yLangDetected", detectedLanguage);
                if (detectedLang.textContent !== newDetectedLang) {
                    detectedLang.textContent = newDetectedLang;
                }
                if (Number.isNaN(Number(confidence))) {
                    const newConfidenceLang = chrome.i18n.getMessage("a11yLangConfidence", confidence);
                    if (confidenceLang.textContent !== newConfidenceLang) {
                        confidenceLang.textContent = newConfidenceLang;
                    }
                } else {
                    const newConfidenceLang = chrome.i18n.getMessage("a11yLangConfidence", numberFormat.format(confidence));
                    if (confidenceLang.textContent !== newConfidenceLang) {
                        confidenceLang.textContent = newConfidenceLang;
                    }
                }
            }

            updateInfo(declaredLanguage, detectedLanguage, confidence);

            let sourceHovered = false;
            let popupHovered = false;
            let hideTimer;

            function show() {
                clearTimeout(hideTimer);
                el.classList.add('A11y-lang-highlight');
                langInfo.classList.add('visible');
            }

            function scheduleHide() {
                clearTimeout(hideTimer);
                hideTimer = setTimeout(() => {
                    if (!sourceHovered && !popupHovered) {
                        el.classList.remove('A11y-lang-highlight');
                        langInfo.classList.remove('visible');
                    }
                }, 150);
            }

            function highlightBorder() {
                sourceHovered = true;
                show();
            }
            
            function unhighlightBorder() {
                sourceHovered = false;
                scheduleHide();
            }

            function highlightPopup() {
                popupHovered = true;
                show();
            }

            function unhighlightPopup() {
                popupHovered = false;
                scheduleHide();
            }

            return { border: el, popup: langInfo, updateInfo, highlightBorder, unhighlightBorder, highlightPopup, unhighlightPopup };
        }

        function assureNodeMap(textNode) {
            let nodeMap = overlayContainer._trackedMatches.get(textNode);
            if (!nodeMap) {
                nodeMap = new Map();
                overlayContainer._trackedMatches.set(textNode, nodeMap);
            }
            return nodeMap;
        }

        async function processDictionary(textNode, nearestLang, declaredLanguage, parent, seenEntries) {
            const wordRegex = /[\p{L}]+/gu;
            let match;

            while ((match = wordRegex.exec(textNode.textContent)) !== null) {
                const word = match[0];
                const start = match.index;
                const cleanWord = word.toLowerCase();

                if (
                    englishWords.has(cleanWord) || (englishWords.size == 0) ||
                    (nearestLang && nearestLang.split('-')[0].toLowerCase() !== 'en')
                ) {
                    continue;
                }

                let nodeMap = assureNodeMap(textNode);

                let entry = nodeMap.get(start);

                if (!entry) {
                    const borderResult = createBorder(declaredLanguage, chrome.i18n.getMessage("a11yLangNonEnglish"), chrome.i18n.getMessage("a11yLangUnknownConfidence"));
                    const border = borderResult.border;
                    const popup = borderResult.popup;
                    const highlightBorder = borderResult.highlightBorder;
                    const unhighlightBorder = borderResult.unhighlightBorder;
                    const highlightPopup = borderResult.highlightPopup;
                    const unhighlightPopup = borderResult.unhighlightPopup;
                    const updateInfo = borderResult.updateInfo;

                    parent.addEventListener('pointerenter', highlightBorder);
                    parent.addEventListener('pointerleave', unhighlightBorder);
                    popup.addEventListener('pointerenter', highlightPopup);
                    popup.addEventListener('pointerleave', unhighlightPopup);

                    entry = {
                        textNode,
                        start,
                        length: word.length,
                        border,
                        popup,
                        parent,
                        highlightBorder,
                        unhighlightBorder,
                        highlightPopup,
                        unhighlightPopup,
                        updateInfo
                    };

                    nodeMap.set(start, entry);
                }

                seenEntries.add(entry);
                await updateEntry(entry);
            }
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        async function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                await scanLang();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        async function scanLang() {
            const seenEntries = new Set();

            const walker = document.createTreeWalker(
                container,
                NodeFilter.SHOW_TEXT,
                {
                    acceptNode(node) {
                        if (!node.textContent.trim()) return NodeFilter.FILTER_REJECT;

                        const parent = node.parentElement;
                        if (!parent) return NodeFilter.FILTER_REJECT;

                        if (!isActuallyVisible(parent)) return NodeFilter.FILTER_REJECT;
                        if (shouldSkip(parent)) return NodeFilter.FILTER_REJECT;

                        return NodeFilter.FILTER_ACCEPT;
                    }
                }
            );

            let textNode;

            while ((textNode = walker.nextNode())) {
                const parent = textNode.parentElement;
                const nearestLang = getNearestLang(parent);
                const declaredLanguage = nearestLang ? nearestLang.split('-')[0].toLowerCase() : 'en';

                const text = textNode.textContent.trim();
                if (!text) continue;

                if (text.length < LANGUAGE_MODEL_CHARACTER_THRESHOLD) {
                    await processDictionary(textNode, nearestLang, declaredLanguage, parent, seenEntries);
                    continue;
                }
                try {
                    const result = await predictLanguage(text);
                    const detectedLanguage = result.language.toLowerCase();
                    const confidence = result.confidence;

                    if (detectedLanguage == declaredLanguage && confidence >= LANGUAGE_MODEL_CONFIDENCE_THRESHOLD) {
                        continue;
                    }

                    if (confidence >= LANGUAGE_MODEL_CONFIDENCE_THRESHOLD) {
                        let nodeMap = assureNodeMap(textNode);

                        const start = 0
                        let entry = nodeMap.get(start);

                        if (!entry) {
                            const borderResult = createBorder(declaredLanguage, detectedLanguage, confidence);
                            const border = borderResult.border;
                            const popup = borderResult.popup;
                            const highlightBorder = borderResult.highlightBorder;
                            const unhighlightBorder = borderResult.unhighlightBorder;
                            const highlightPopup = borderResult.highlightPopup;
                            const unhighlightPopup = borderResult.unhighlightPopup;
                            const updateInfo = borderResult.updateInfo;

                            parent.addEventListener('pointerenter', highlightBorder);
                            parent.addEventListener('pointerleave', unhighlightBorder);
                            popup.addEventListener('pointerenter', highlightPopup);
                            popup.addEventListener('pointerleave', unhighlightPopup);

                            entry = {
                                textNode,
                                start,
                                length: textNode.textContent.length,
                                border,
                                popup,
                                parent,
                                highlightBorder,
                                unhighlightBorder,
                                highlightPopup,
                                unhighlightPopup,
                                updateInfo
                            };

                            nodeMap.set(start, entry);
                        }

                        seenEntries.add(entry);
                        await updateEntry(entry);
                    } else {
                        await processDictionary(textNode, nearestLang, declaredLanguage, parent, seenEntries);
                        continue;
                    }
                } catch (error) {
                    console.error('A11y language model error:', error);
                    await processDictionary(textNode, nearestLang, declaredLanguage, parent, seenEntries);
                }
            }

            for (const [textNode, nodeMap] of overlayContainer._trackedMatches) {
                for (const [start, entry] of nodeMap) {
                    if (!seenEntries.has(entry)) {
                        entry.parent.removeEventListener('pointerenter', entry.highlightBorder);
                        entry.parent.removeEventListener('pointerleave', entry.unhighlightBorder);
                        entry.popup.removeEventListener('pointerenter', entry.highlightPopup);
                        entry.popup.removeEventListener('pointerleave', entry.unhighlightPopup);
                        entry.border.remove();
                        entry.popup.remove();
                        nodeMap.delete(start);
                        if (nodeMap.size === 0) {
                            overlayContainer._trackedMatches.delete(textNode);
                        }
                    }
                }
            }
        }

        async function updateEntry(entry) {
            const { textNode, start, border, popup } = entry;

            if (!document.contains(textNode)) {
                const nodeMap = overlayContainer._trackedMatches.get(textNode);
                if (nodeMap) {
                    nodeMap.delete(start);
                    if (nodeMap.size === 0) {
                        overlayContainer._trackedMatches.delete(textNode);
                    }
                }
                entry.parent.removeEventListener('pointerenter', entry.highlightBorder);
                entry.parent.removeEventListener('pointerleave', entry.unhighlightBorder);
                entry.popup.removeEventListener('pointerenter', entry.highlightPopup);
                entry.popup.removeEventListener('pointerleave', entry.unhighlightPopup);
                border.remove();
                popup.remove();
                return;
            }

            const parent = textNode.parentElement;
            const text = textNode.textContent.trim();
            const nearestLang = getNearestLang(parent);
            const declaredLanguage = nearestLang ? nearestLang.split('-')[0].toLowerCase() : 'en';

            function hideEntry() {
                border.style.display = 'none';
                popup.classList.remove('visible');
            }

            if (!text || !isActuallyVisible(parent) || shouldSkip(parent)) {
                hideEntry();
                return;
            }

            let match = null;
            if (text.length >= LANGUAGE_MODEL_CHARACTER_THRESHOLD) {
                const result = await predictLanguage(text);
                if (
                    textNode.textContent.trim() !== text ||
                    !document.contains(textNode)
                ) {
                    hideEntry();
                    requestScan();
                    return;
                }

                const detectedLanguage = result.language.toLowerCase();
                if (
                    result.confidence >= LANGUAGE_MODEL_CONFIDENCE_THRESHOLD &&
                    detectedLanguage !== declaredLanguage
                ) {
                    match = {
                        start: 0,
                        length: textNode.textContent.length,
                        detectedLanguage,
                        confidence: result.confidence
                    };
                } else if (!(result.confidence >= LANGUAGE_MODEL_CONFIDENCE_THRESHOLD)) {
                    match = findDictionaryMatch(textNode, nearestLang, start);
                }
            } else {
                match = findDictionaryMatch(textNode, nearestLang, start);
            }

            if (!match) {
                hideEntry();
                return;
            }

            entry.rangeStart = match.start;
            entry.length = match.length;
            if (entry.updateInfo) {
                entry.updateInfo(declaredLanguage, match.detectedLanguage, match.confidence);
            } else {
                const segments = popup.querySelectorAll('.A11y-lang-segment');
                if (segments.length >= 3) {
                    const newSegment0 = chrome.i18n.getMessage("a11yLangDeclared", declaredLanguage);
                    if (segments[0].textContent !== newSegment0) {
                        segments[0].textContent = newSegment0;
                    }
                    const newSegment1 = chrome.i18n.getMessage("a11yLangDetected", match.detectedLanguage);
                    if (segments[1].textContent !== newSegment1) {
                        segments[1].textContent = newSegment1;
                    }
                    const newSegment2 = Number.isNaN(Number(match.confidence))
                        ? chrome.i18n.getMessage("a11yLangConfidence", match.confidence)
                        : chrome.i18n.getMessage("a11yLangConfidence", numberFormat.format(match.confidence));
                    if (segments[2].textContent !== newSegment2) {
                        segments[2].textContent = newSegment2;
                    }
                }
            }

            const range = document.createRange();
            range.setStart(textNode, match.start);
            range.setEnd(textNode, match.start + match.length);

            const rect = range.getBoundingClientRect();
            range.detach();

            if (rect.width === 0 || rect.height === 0) {
                hideEntry();
                return;
            }

            border.style.display = 'block';
            border.style.top = Math.round(rect.top - 3) + 'px';
            border.style.left = Math.round(rect.left - 3) + 'px';
            border.style.width = Math.round(rect.width + 6) + 'px';
            border.style.height = Math.round(rect.height + 6) + 'px';
            if (popup) {
                popup.style.top = (Math.round(rect.top) + rect.height + 7) + 'px';
                popup.style.left = (Math.round(rect.left + 2) + rect.width / 2) + 'px';
                popup.style.transform = 'translateX(-50%)';
            }
        }

        function findDictionaryMatch(textNode, nearestLang, start) {
            if (
                englishWords.size === 0 ||
                (nearestLang && nearestLang.split('-')[0].toLowerCase() !== 'en')
            ) {
                return null;
            }

            const wordRegex = /[\p{L}]+/gu;
            let match;
            while ((match = wordRegex.exec(textNode.textContent)) !== null) {
                if (match.index !== start) continue;
                if (englishWords.has(match[0].toLowerCase())) return null;
                return {
                    start: match.index,
                    length: match[0].length,
                    detectedLanguage: chrome.i18n.getMessage("a11yLangNonEnglish"),
                    confidence: chrome.i18n.getMessage("a11yLangUnknownConfidence")
                };
            }
            return null;
        }

        async function updateAll() {
            for (const [, nodeMap] of overlayContainer._trackedMatches) {
                for (const entry of nodeMap.values()) {
                    await updateEntry(entry);
                }
            }
        }

        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['style', 'class', 'hidden', 'open', 'lang']
        });

        const scrollHandler = () => updateAll();
        const resizeHandler = () => updateAll();

        document.addEventListener('scroll', scrollHandler, { passive: true, capture: true });
        window.addEventListener('resize', resizeHandler, { passive: true });

        overlayContainer._updateFn = updateAll;
        updateFunctions.add(overlayContainer._updateFn);

        overlayContainer._cleanup = {
            observer,
            scrollHandler,
            resizeHandler
        };

        await scanLang();
    }

    function removeLangHighlights() {
        const tool = TOOLS.LANG;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) return;

        const cleanup = overlayContainer._cleanup;

        if (cleanup) {
            cleanup.observer.disconnect();
            document.removeEventListener('scroll', cleanup.scrollHandler, true);
            window.removeEventListener('resize', cleanup.resizeHandler, { passive: true });
        }

        const matches = overlayContainer?._trackedMatches;

        if (matches) {
            for (const nodeMap of matches.values()) {
                for (const entry of nodeMap.values()) {
                    entry.parent.removeEventListener('pointerenter', entry.highlightBorder);
                    entry.parent.removeEventListener('pointerleave', entry.unhighlightBorder);
                    entry.popup.removeEventListener('pointerenter', entry.highlightPopup);
                    entry.popup.removeEventListener('pointerleave', entry.unhighlightPopup);
                    entry.border.remove();
                    entry.popup.remove();
                }
                nodeMap.clear();
            }

            matches.clear?.();
        }

        if (overlayContainer._updateFn) {
            updateFunctions.delete(overlayContainer._updateFn);
        }

        overlayContainer.remove();
    }

    async function runTableOverlay(container) {
        const tool = TOOLS.TABLE;
        const toolKey = tool.key;

        let overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (!overlayContainer) {
            overlayContainer = document.createElement('div');
            overlayContainer.className = 'AccessibilityHelper';
            overlayContainer.dataset.tool = toolKey;
            document.body.appendChild(overlayContainer);
        }
        Object.assign(overlayContainer.style, {
            position: 'fixed',
            inset: '0',
            overflow: 'clip',
            contain: 'layout paint',
            pointerEvents: 'none',
            zIndex: '10004'
        });

        if (!overlayContainer._trackedElements) {
            overlayContainer._trackedElements = new Set();
        }

        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage(), {maximumFractionDigits: 0});

        function highlightHeaders(table) {
            table.querySelectorAll('th').forEach(header => {
                header.style.outline = "2px solid rgba(255, 128, 0, 0.6)";
                header.style.outlineOffset = "-2px";
                header.style.setProperty('--a11y-table-header-highlighted', 'true');
            });
        }

        function clearHeaderHighlights(table) {
            table.querySelectorAll('[style*="--a11y-table-header-highlighted"]').forEach(header => {
                header.style.outline = '';
                header.style.outlineOffset = '';
                header.style.removeProperty('--a11y-table-header-highlighted');
            });
        }

        function analyzeTableForA11yIssues(table) {
            const issues = [];
            const rows = Array.from(table.rows);

            const hasAnyTH = table.querySelector('th') !== null;
            if (!hasAnyTH) {
                issues.push(chrome.i18n.getMessage("a11yTableHeadersMissing"));
            }

            rows.forEach((row, rowIndex) => {
                const cells = Array.from(row.cells);

                cells.forEach((cell, colIndex) => {
                    const rspan = parseInt(cell.getAttribute('rowspan') || '1', 10);
                    const cspan = parseInt(cell.getAttribute('colspan') || '1', 10);

                    if (rspan > 1) {
                        issues.push(chrome.i18n.getMessage("a11yTableRowSpan", [numberFormat.format(colIndex + 1), numberFormat.format(rspan)]));
                    }
                    if (cspan > 1) {
                        issues.push(chrome.i18n.getMessage("a11yTableColSpan", [numberFormat.format(rowIndex + 1), numberFormat.format(cspan)]));
                    }

                    if (cell.tagName.toLowerCase() === 'th') {
                        const scope = cell.getAttribute('scope');
                        if (!scope) {
                            issues.push(chrome.i18n.getMessage("a11yTableScopeMissing", numberFormat.format(rowIndex + 1)));
                        }
                    }
                });
            });

            return issues;
        }

        overlayContainer._scanTimer = null;
        let scanRunning = false;
        let scanPending = false;

        function requestScan() {
            scanPending = true;
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = setTimeout(runScan, 100);
        }

        async function runScan() {
            if (scanRunning) return;
            scanRunning = true;
            scanPending = false;
            try {
                await scanTables();
            } finally {
                scanRunning = false;
                if (scanPending) {
                    requestScan();
                }
            }
        }

        const tableHeaderSetting = await getSetting("tableHeaders") === true;

        async function scanTables() {
            const tables = container.querySelectorAll('table');

            tables.forEach(table => {
                if (table.closest('.AccessibilityHelper')) return;
                if (table._a11yTableProcessed) return;

                clearHeaderHighlights(table);

                if (tableHeaderSetting) {
                    highlightHeaders(table);
                }

                table._a11yTableProcessed = true;
                overlayContainer._trackedElements.add(table);
                
                const issues = analyzeTableForA11yIssues(table);

                const label = document.createElement('div');
                label.className = 'A11y-table-label';
                label.innerHTML = '<span style="color: #c00;">' + issues.join('\n') + '</span>';
                overlayContainer.appendChild(label);

                const border = document.createElement('div');
                border.className = 'A11y-table-border';
                overlayContainer.appendChild(border);

                if (issues.length === 0) {
                    label.style.display = 'none';
                    border.style.display = 'none';
                }

                function updatePositions() {
                    clearHeaderHighlights(table);

                    const visible = isActuallyVisible(table);

                    if (visible) {
                        if (tableHeaderSetting) {
                            highlightHeaders(table);
                        }
                        
                        const newIssues = analyzeTableForA11yIssues(table);

                        const newLabel = '<span style="color: #c00;">' + newIssues.join('\n') + '</span>';
                        if (label.innerHTML !== newLabel) {
                            label.innerHTML = newLabel;
                        }

                        if (newIssues.length === 0) {
                            label.style.display = 'none';
                            border.style.display = 'none';
                            return;
                        }

                        const r = table.getBoundingClientRect();

                        label.style.display = 'block';
                        border.style.display = 'block';

                        label.style.top = r.top - label.offsetHeight - 8 + 'px';
                        label.style.left = r.left + 'px';

                        border.style.top = r.top - 8 + 'px';
                        border.style.left = r.left - 8 + 'px';
                        border.style.width = r.width + 16 + 'px';
                        border.style.height = r.height + 16 + 'px';
                    } else {
                        label.style.display = 'none';
                        border.style.display = 'none';
                    }
                }

                function highlight() {
                    border.style.borderColor = '#393';
                    border.style.boxShadow = '1px 2px 5px #CCC';
                    label.style.borderColor = '#393';
                    label.style.boxShadow = '1px 2px 5px #CCC';
                }

                function unhighlight() {
                    border.style.borderColor = '#CCC';
                    border.style.boxShadow = 'none';
                    label.style.borderColor = '#CCC';
                    label.style.boxShadow = 'none';
                }

                table.addEventListener('pointerenter', highlight);
                table.addEventListener('pointerleave', unhighlight);
                label.addEventListener('pointerenter', highlight);
                label.addEventListener('pointerleave', unhighlight);

                table._highlightFunction = highlight;
                table._unhighlightFunction = unhighlight;

                updatePositions();

                const tableObserver = new MutationObserver(updatePositions);
                tableObserver.observe(table, {
                    attributes: true,
                    attributeFilter: ['style', 'class', 'hidden', 'open']
                });

                table._a11yTableObserver = tableObserver;
                table._updateFunction = updatePositions;

                document.addEventListener('scroll', updatePositions, { capture: true, passive: true });
                window.addEventListener('resize', updatePositions, { passive: true });
                updateFunctions.add(updatePositions);
            });
        }

        await scanTables();

        if (overlayContainer._observer) {
            overlayContainer._observer.disconnect();
        }
        if (overlayContainer._scanTimer) {
            clearTimeout(overlayContainer._scanTimer);
            overlayContainer._scanTimer = null;
        }
        const observer = new MutationObserver(mutations => {
            let shouldScan = false;
            for (const m of mutations) {
                const el = m.target.nodeType === Node.ELEMENT_NODE
                ? m.target
                : m.target.parentElement;
                if (!el?.closest('.AccessibilityHelper')) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                requestScan();
            }
        });
        observer.observe(container, { childList: true, subtree: true });
        overlayContainer._observer = observer;
    }

    function removeTableOverlay() {
        const tool = TOOLS.TABLE;
        const toolKey = tool.key;

        const overlayContainer = document.querySelector(`.AccessibilityHelper[data-tool='${toolKey}']`);
        if (overlayContainer) {
            if (overlayContainer._observer) overlayContainer._observer.disconnect();
            if (overlayContainer._scanTimer) {
                clearTimeout(overlayContainer._scanTimer);
                overlayContainer._scanTimer = null;
            }
            overlayContainer.remove();
        }

        function clearHeaderHighlights(container) {
            container.querySelectorAll('[style*="--a11y-table-header-highlighted"]').forEach(header => {
                header.style.outline = '';
                header.style.outlineOffset = '';
                header.style.removeProperty('--a11y-table-header-highlighted');
            });
        }

        clearHeaderHighlights(document);

        const trackedElements = overlayContainer?._trackedElements;
        trackedElements?.forEach(table => {          
            if (table._a11yTableObserver) {
                table._a11yTableObserver.disconnect();
                delete table._a11yTableObserver;
            }

            document.removeEventListener('scroll', table._updateFunction, { capture: true, passive: true });
            window.removeEventListener('resize', table._updateFunction, { passive: true });

            table.removeEventListener('pointerenter', table._highlightFunction);
            table.removeEventListener('pointerleave', table._unhighlightFunction);

            updateFunctions.delete(table._updateFunction);

            delete table._updateFunction;
            delete table._highlightFunction;
            delete table._unhighlightFunction;
            delete table._a11yTableProcessed;
        });
        trackedElements?.clear();
    }

    // Auto-run on page load
    function runWhenPageLoaded() {
        let timeout = null;
        const observer = new MutationObserver(() => {
            clearTimeout(timeout);
            timeout = setTimeout(async () => {
                observer.disconnect();
                document.getElementById("a11y-init-trigger")?.remove();
                const container = document.body;
                for (const tool of Object.values(TOOLS)) {
                    try {
                        const enabled = await getToolState(tool);
                        if (enabled) {
                            await tool.run(container);
                        }
                    } catch (error) {
                        console.warn(`Initial tool run failed for ${tool.key}:`, error);
                    }
                }
            }, 250);
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true
        });
        const trigger = document.createElement("div");
        trigger.id = "a11y-init-trigger";
        trigger.hidden = true;
        document.body.append(trigger);
    }

    let updateScheduled = false;
    function scheduleUpdateAll() {
        if (updateScheduled) return;
        updateScheduled = true;
        requestAnimationFrame(() => {
            updateScheduled = false;
            updateFunctions.forEach(fn => fn());
        })
    }

    // Debounced scanner for any page changes (like dropdowns) to force update
    let resizeTimeout;
    const ro = new ResizeObserver(() => {
        clearTimeout(resizeTimeout);
        resizeTimeout = setTimeout(() => {
            scheduleUpdateAll();
        }, 150);
    });
    ro.observe(document.body);

    // Timer to ensure everything updates on a regular basis
    setInterval(() => {
        scheduleUpdateAll();
    }, 2000);


    // Start
    runWhenPageLoaded();

    // Listeners to run functions
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        switch (msg.action) {
            case "activateAll":
                (async () => {
                    try {
                        await runAll();
                        sendResponse(true);
                    } catch (error) {
                        console.warn("Unable to run all A11y tools:", error);
                        sendResponse(false);
                    }
                })();
                return true;
            case "deactivateAll":
                (async () => {
                    try {
                        await removeAll();
                        sendResponse(true);
                    } catch (error) {
                        console.warn("Unable to remove all A11y tools:", error);
                        sendResponse(false);
                    }
                })();
                return true;
            case "toggleTool":
                (async () => {
                    const tool = Object.values(TOOLS).find(t => t.key === msg.key);
                    if (!tool) {
                        console.warn("Invalid tool:", msg.key);
                        sendResponse(false);
                        return;
                    }
                    try {
                        await toggleTool(tool, msg.value);
                        sendResponse(true);
                    } catch (error) {
                        console.warn(`Unable to toggle ${tool.key} A11y tool:`, error);
                        sendResponse(false);
                    }
                })();
                return true;
            case "getA11ySetting":
                (async () => {
                    const tool = Object.values(TOOLS).find(t => t.key === msg.value);
                    if (!tool) {
                        console.warn("Invalid tool:", msg.value);
                        sendResponse(null);
                        return;
                    }
                    try {
                        sendResponse(await getToolState(tool));
                    } catch (error) {
                        console.warn(`Unable to get ${tool.key} A11y tool setting:`, error);
                        return sendResponse(null);
                    }
                })();
                return true;
        }
    });

})();
