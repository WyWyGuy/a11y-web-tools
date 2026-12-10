(async function () {
    "use strict";

    // Prevent multiple instances of the script running
    const instanceKey = "__rawHTMLEditorHelperInitialized";
    if (window[instanceKey]) return;
    window[instanceKey] = true;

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

    // Only run on edit pages and question bank pages
    const path = location.pathname;
    const isEditPage = path.endsWith('/edit');
    const isQuestionBank = path.includes('/question_banks/');
    if (!isEditPage && !isQuestionBank) {
        return;
    }

    // Load settings
    const EDITOR_HIGHLIGHTS = await getSetting("editorHighlights") === true;
    const EXPAND_EDITOR = await getSetting("expandEditBoxes") === true;
    let autoSwitch = await getSetting("defaultEditor") === true;

    const SEARCH_PATTERNS = [
        { regex: /aria-label=&quot;(?:[^&]|&(?:quot|amp|#39);)*?&quot;/gi, style: "background: rgba(0, 255, 90, 0.35);" },
        { regex: /title=&quot;(?:[^&]|&(?:quot|amp|#39);)*?&quot;/gi, style: "background: rgba(255,0,0,0.30);" },
        { regex: /aria-description=&quot;(?:[^&]|&(?:quot|amp|#39);)*?&quot;/gi, style: "background: rgba(255,0,0,0.30);" },
        { regex: /alt=&quot;(?:[^&]|&(?:quot|amp|#39);)*?&quot;/gi, style: "background: rgba(0,255,220,0.4);" },
        { regex: /&lt;table\b(?:[^&]|&(?:quot|amp|#39);)*?&gt;/gi, style: "background: rgba(255,164,0,0.45);" },
        { regex: /&lt;h1\b[\s\S]*?&gt;[\s\S]*?&lt;\/h1&gt;/gi, style: "background: rgba(128,0,128,0.55);" },
        { regex: /&lt;h2\b[\s\S]*?&gt;[\s\S]*?&lt;\/h2&gt;/gi, style: "background: rgba(128,0,128,0.43);" },
        { regex: /&lt;h3\b[\s\S]*?&gt;[\s\S]*?&lt;\/h3&gt;/gi, style: "background: rgba(128,0,128,0.35);" },
        { regex: /&lt;h4\b[\s\S]*?&gt;[\s\S]*?&lt;\/h4&gt;/gi, style: "background: rgba(128,0,128,0.28);" },
        { regex: /&lt;h5\b[\s\S]*?&gt;[\s\S]*?&lt;\/h5&gt;/gi, style: "background: rgba(128,0,128,0.2);" },
        { regex: /&lt;h6\b[\s\S]*?&gt;[\s\S]*?&lt;\/h6&gt;/gi, style: "background: rgba(128,0,128,0.15);" },
        { regex: /lang=&quot;(?:[^&]|&(?:quot|amp|#39);)*?&quot;/gi, style: "background: rgba(0,80,0,0.35);" },
        { regex: /&lt;a\b(?:[^&]|&(?:quot|amp|#39);)*?&gt;(?:\s|&nbsp;)*&lt;\/a&gt;/gi, style: "background: rgba(255,219,0,0.45);" }
        // Blue: background: rgba(0, 125, 255, 0.35);
    ];

    const style = document.createElement("style");
    style.textContent = `
    .helper-canvas-style-button {
        border-radius: 3px;
        background-color: #002e5d;
        color: #fff;
        border: 1px solid #002850;
        cursor: pointer;
    }`;
    document.head.appendChild(style);

    const clicked = new WeakSet();

    function clickIfEligible(el) {
        if (!el || clicked.has(el)) return;
        clicked.add(el);
        setTimeout(() => {
            if (el.isConnected) {
                el.click();
            }
        }, 250);
    }

    function scanForButtons(root = document) {
        const rawMatches = [...root.querySelectorAll("button")].filter(el => el.textContent.includes("Switch to raw HTML Editor"));
        rawMatches.forEach(clickIfEligible);

        if (autoSwitch) {
            const htmlButtons = [...root.querySelectorAll("button")].filter(el => {
                if (clicked.has(el)) return false;

                const title = el.getAttribute?.("title") || "";
                const text = el.textContent || "";

                return (
                    title.includes("Switch to the rich text editor") ||
                    title.includes("Click or shift-click for the html editor") ||
                    text.includes("Switch to the rich text editor") ||
                    text.includes("Switch to the html editor")
                );
            });

            htmlButtons.forEach(el => {
                const title = el.getAttribute?.("title") || "";
                const text = el.textContent || "";
                if (title.includes("Click or shift-click for the html editor") || text.includes("Switch to the html editor")) {
                    clickIfEligible(el);
                }
            });
        }
    }

    scanForButtons();

    const rawButtonObserver = new MutationObserver(mutations => {
        for (const m of mutations) {
            if (m.type === "childList") {
                for (const node of m.addedNodes) {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        scanForButtons(node.parentElement ?? node);
                    }
                }
            }
        }
    });
    rawButtonObserver.observe(document.documentElement, {
        childList: true,
        subtree: true
    });

    // Helper functions
    function escapeHtml(str) {
        return str.replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function decodeHtml(str) {
        const textarea = document.createElement("textarea");
        textarea.innerHTML = str;
        return textarea.value;
    }

    function escapeRegex(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function customAltPrompt(alt = "", src = null) {
        return new Promise((resolve) => {
            const overlay = document.createElement("div");
            overlay.style.position = "fixed";
            overlay.style.top = 0;
            overlay.style.left = 0;
            overlay.style.width = "100vw";
            overlay.style.height = "100vh";
            overlay.style.backgroundColor = "rgba(0,0,0,0.6)";
            overlay.style.display = "flex";
            overlay.style.alignItems = "center";
            overlay.style.justifyContent = "center";
            overlay.style.zIndex = 999999999;

            const modal = document.createElement("div");
            modal.style.backgroundColor = "#fff";
            modal.style.padding = "20px";
            modal.style.borderRadius = "12px";
            modal.style.boxShadow = "0 4px 20px rgba(0,0,0,0.3)";
            modal.style.maxWidth = "400px";
            modal.style.width = "90%";
            modal.style.maxHeight = "75vh";
            modal.style.overflowY = "auto";
            modal.style.textAlign = "center";
            modal.classList.add("a11y-web-tools-custom-prompt");

            const titleDiv = document.createElement("div");
            titleDiv.innerHTML = `<b>${chrome.i18n.getMessage("customAltPromptCurrent")}</b><br><br>`;
            titleDiv.style.marginBottom = "12px";
            modal.appendChild(titleDiv);

            const optionDiv = document.createElement("div");
            optionDiv.style.marginBottom = "6px";
            optionDiv.style.display = "flex";
            optionDiv.style.alignItems = "center";
            optionDiv.style.justifyContent = "space-between";
            optionDiv.style.textAlign = "left";

            const altSpan = document.createElement("span");
            altSpan.style.marginBottom = "12px";
            if (alt === null) {
                altSpan.textContent = chrome.i18n.getMessage("customAltPromptMissing");
            } else if (alt == "") {
                altSpan.textContent = chrome.i18n.getMessage("customAltPromptDecorative");
            } else {
                altSpan.textContent = alt;
            }
            if (alt) {
                altSpan.style.fontWeight = "bold";
            } else {
                altSpan.style.fontStyle = "italic";
                altSpan.style.opacity = "0.7";
            }
            optionDiv.appendChild(altSpan);

            modal.appendChild(optionDiv);

            if (src) {
                const img = document.createElement("img");
                try {
                    const previewUrl = new URL(decodeHtml(src), location.href);
                    if (previewUrl.protocol === "https:" || previewUrl.protocol === "http:") {
                        img.src = previewUrl.href;
                        img.style.maxHeight = "200px";
                        img.style.maxWidth = "100%";
                        img.style.display = "block";
                        img.style.margin = "0 auto";
                        modal.appendChild(img);
                    }
                } catch (error) {
                    console.warn("Invalid image preview URL:", error);
                }
            }

            const decorativeLabel = document.createElement("label");
            decorativeLabel.style.display = "inline-flex";
            decorativeLabel.style.alignItems = "center";
            decorativeLabel.style.gap = "8px";
            decorativeLabel.style.margin = "12px 0";
            decorativeLabel.style.fontWeight = "bold";
            decorativeLabel.style.fontSize = "16px";
            decorativeLabel.style.lineHeight = "1.2";
            decorativeLabel.style.cursor = "pointer";

            const decorativeCheckbox = document.createElement("input");
            decorativeCheckbox.type = "checkbox";
            decorativeCheckbox.style.width = "20px";
            decorativeCheckbox.style.height = "20px";
            decorativeCheckbox.style.margin = "0";
            decorativeCheckbox.style.flexShrink = "0";
            decorativeCheckbox.checked = alt === "";

            const decorativeText = document.createElement("span");
            decorativeText.textContent = chrome.i18n.getMessage("customAltPromptMarkAsDecorative");
            decorativeText.style.display = "inline-flex";
            decorativeText.style.alignItems = "center";
            decorativeText.style.minHeight = "20px";
            decorativeText.style.lineHeight = "20px";

            decorativeLabel.append(decorativeCheckbox, decorativeText);
            modal.appendChild(decorativeLabel);

            const inputLabel = document.createElement("div");
            inputLabel.innerHTML = chrome.i18n.getMessage("customAltPromptTypeAlt");
            inputLabel.style.margin = "12px 0 6px";
            modal.appendChild(inputLabel);

            const input = document.createElement("textarea");
            input.rows = 1;
            input.style.width = "80%";
            input.style.padding = "6px 8px";
            input.style.fontSize = "14px";
            input.style.boxSizing = "border-box";
            input.style.resize = "none";
            input.style.overflowY = "hidden";
            input.style.overflowWrap = "anywhere";
            input.disabled = alt === "";
            input.value = alt ? alt.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() : "";
            modal.appendChild(input);

            function resizeInput() {
                input.style.height = "auto";
                const styles = getComputedStyle(input);
                const borderHeight =
                    parseFloat(styles.borderTopWidth) +
                    parseFloat(styles.borderBottomWidth);

                input.style.height = `${input.scrollHeight + borderHeight}px`;
            }
            input.addEventListener("input", resizeInput);

            decorativeCheckbox.onclick = () => {
                input.disabled = decorativeCheckbox.checked;
            }

            const confirmBtn = document.createElement("button");
            confirmBtn.textContent = chrome.i18n.getMessage("customAltPromptConfirm");
            confirmBtn.style.fontWeight = "bold";
            confirmBtn.style.marginTop = "12px";
            confirmBtn.style.padding = "6px 12px";
            confirmBtn.style.fontSize = "14px";
            confirmBtn.style.minWidth = "80px";
            confirmBtn.onclick = () => {
                if (input.value || decorativeCheckbox.checked) {
                    cleanup({ confirmed: true, decorative: decorativeCheckbox.checked, alt: input.value });
                } else {
                    popUp(chrome.i18n.getMessage("customAltPromptError"));
                }
            };

            const skipBtn = document.createElement("button");
            skipBtn.textContent = chrome.i18n.getMessage("customAltPromptSkip");
            skipBtn.style.fontWeight = "bold";
            skipBtn.style.marginTop = "12px";
            skipBtn.style.padding = "6px 12px";
            skipBtn.style.fontSize = "14px";
            skipBtn.style.minWidth = "80px";
            skipBtn.onclick = () => {
                cleanup({ confirmed: false, decorative: decorativeCheckbox.checked, alt: input.value });
            }

            const decisionButtons = document.createElement("div");
            decisionButtons.style.display = "flex";
            decisionButtons.style.justifyContent = "center";
            decisionButtons.style.gap = "50px";
            decisionButtons.append(confirmBtn, skipBtn);
            modal.appendChild(decisionButtons);

            function handleModalKeydown(e) {
                if (e.key !== "Enter" || !overlay.isConnected) return;
                if (e.target instanceof Element && e.target.closest("button, input[type='checkbox']")) return;
                e.preventDefault();
                confirmBtn.click();
            }
            document.addEventListener("keydown", handleModalKeydown, true);

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            resizeInput();
            input.focus();

            overlay.addEventListener("click", (e) => {
                if (e.target === overlay) e.stopPropagation();
            });

            function cleanup(result) {
                document.removeEventListener("keydown", handleModalKeydown, true);
                if (overlay.isConnected) {
                    overlay.remove();
                }
                resolve(result);
            }
        });
    }

    function customAriaPrompt(options = {}, src = null, placeholder = "") {
        return new Promise((resolve) => {
            const overlay = document.createElement("div");
            overlay.style.position = "fixed";
            overlay.style.top = 0;
            overlay.style.left = 0;
            overlay.style.width = "100vw";
            overlay.style.height = "100vh";
            overlay.style.backgroundColor = "rgba(0,0,0,0.6)";
            overlay.style.display = "flex";
            overlay.style.alignItems = "center";
            overlay.style.justifyContent = "center";
            overlay.style.zIndex = 999999999;

            const modal = document.createElement("div");
            modal.style.backgroundColor = "#fff";
            modal.style.padding = "20px";
            modal.style.borderRadius = "12px";
            modal.style.boxShadow = "0 4px 20px rgba(0,0,0,0.3)";
            modal.style.maxWidth = "400px";
            modal.style.width = "90%";
            modal.style.maxHeight = "75vh";
            modal.style.overflowY = "auto";
            modal.style.textAlign = "center";
            modal.classList.add("a11y-web-tools-custom-prompt");

            const titleDiv = document.createElement("div");
            titleDiv.innerHTML = `<b>${chrome.i18n.getMessage("customAriaPromptCurrent")}</b><br><br>`;
            titleDiv.style.marginBottom = "12px";
            modal.appendChild(titleDiv);

            const optionNames = ["aria-label", "aria-description", "title"];
            optionNames.forEach(name => {
                const value = options[name] ?? chrome.i18n.getMessage("customAriaPromptEmpty");
                const optionDiv = document.createElement("div");
                optionDiv.style.marginBottom = "6px";
                optionDiv.style.display = "flex";
                optionDiv.style.alignItems = "center";
                optionDiv.style.justifyContent = "space-between";
                optionDiv.style.textAlign = "left";

                const labelSpan = document.createElement("span");
                const nameSpan = document.createElement("span");
                nameSpan.textContent = `${name}: `;
                const valueSpan = document.createElement("span");
                valueSpan.textContent = value;
                if (value && value !== chrome.i18n.getMessage("customAriaPromptEmpty")) {
                    valueSpan.style.fontWeight = "bold";
                } else {
                    valueSpan.style.fontStyle = "italic";
                    valueSpan.style.opacity = "0.7";
                }
                labelSpan.appendChild(nameSpan);
                labelSpan.appendChild(valueSpan);
                optionDiv.appendChild(labelSpan);

                const useBtn = document.createElement("button");
                useBtn.textContent = "✅";
                useBtn.disabled = !value || value === chrome.i18n.getMessage("customAriaPromptEmpty");
                useBtn.onclick = () => {
                    input.value = value;
                    resizeInput();
                    input.focus();
                }
                optionDiv.appendChild(useBtn);

                modal.appendChild(optionDiv);
            });

            if (src) {
                const iframe = document.createElement("iframe");
                try {
                    const previewUrl = new URL(decodeHtml(src), location.href);
                    if (previewUrl.protocol === "https:" || previewUrl.protocol === "http:") {
                        iframe.src = previewUrl.href;
                        iframe.style.maxHeight = "200px";
                        iframe.style.maxWidth = "100%";
                        modal.appendChild(iframe);
                    }
                } catch (error) {
                    console.warn("Invalid iframe preview URL:", error);
                }
            }

            const inputLabel = document.createElement("div");
            inputLabel.innerHTML = `<br>${chrome.i18n.getMessage("customAriaPromptTypeAria")}`;
            inputLabel.style.margin = "12px 0 6px";
            modal.appendChild(inputLabel);

            const input = document.createElement("textarea");
            input.rows = 1;
            input.style.width = "80%";
            input.style.padding = "6px 8px";
            input.style.fontSize = "14px";
            input.style.boxSizing = "border-box";
            input.style.resize = "none";
            input.style.overflowY = "hidden";
            input.style.overflowWrap = "anywhere";
            input.value = placeholder;
            modal.appendChild(input);

            function resizeInput() {
                input.style.height = "auto";
                const styles = getComputedStyle(input);
                const borderHeight =
                    parseFloat(styles.borderTopWidth) +
                    parseFloat(styles.borderBottomWidth);

                input.style.height = `${input.scrollHeight + borderHeight}px`;
            }
            input.addEventListener("input", resizeInput);

            const confirmBtn = document.createElement("button");
            confirmBtn.textContent = chrome.i18n.getMessage("customAriaPromptConfirm");
            confirmBtn.style.fontWeight = "bold";
            confirmBtn.style.marginTop = "12px";
            confirmBtn.style.padding = "6px 12px";
            confirmBtn.style.fontSize = "14px";
            confirmBtn.style.minWidth = "80px";
            confirmBtn.onclick = () => {
                if (input.value) {
                    cleanup({ confirmed: true, label: input.value });
                } else {
                    popUp(chrome.i18n.getMessage("customAriaPromptError"));
                }
            };

            const skipBtn = document.createElement("button");
            skipBtn.textContent = chrome.i18n.getMessage("customAriaPromptSkip");
            skipBtn.style.fontWeight = "bold";
            skipBtn.style.marginTop = "12px";
            skipBtn.style.padding = "6px 12px";
            skipBtn.style.fontSize = "14px";
            skipBtn.style.minWidth = "80px";
            skipBtn.onclick = () => {
                cleanup({ confirmed: false, label: input.value });
            }

            const decisionButtons = document.createElement("div");
            decisionButtons.style.display = "flex";
            decisionButtons.style.justifyContent = "center";
            decisionButtons.style.gap = "50px";
            decisionButtons.append(confirmBtn, skipBtn);
            modal.appendChild(decisionButtons);

            function handleModalKeydown(e) {
                if (e.key !== "Enter" || !overlay.isConnected) return;
                if (e.target instanceof Element && e.target.closest("button, input[type='checkbox']")) return;
                e.preventDefault();
                confirmBtn.click();
            }
            document.addEventListener("keydown", handleModalKeydown, true);

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            resizeInput();
            input.focus();

            overlay.addEventListener("click", (e) => {
                if (e.target === overlay) e.stopPropagation();
            });

            function cleanup(result) {
                document.removeEventListener("keydown", handleModalKeydown, true);
                if (overlay.isConnected) {
                    overlay.remove();
                }
                resolve(result);
            }
        });
    }

    function getAttribute(attrs, name) {
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const attrRegex = new RegExp(
            `(?:^|\\s)${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))`,
            "i"
        );
        const attrMatch = attrs.match(attrRegex);
        return attrMatch ? (attrMatch[1] ?? attrMatch[2] ?? attrMatch[3] ?? "") : null;
    }

    function removeAttribute(attrs, name) {
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const attrRegex = new RegExp(
            `(?:^|\\s)${escapedName}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\\x60]+)`,
            "i"
        );
        return attrs.replace(attrRegex, " ").replace(/\s+/g, " ").trim();
    }

    function popUp(message) {
        const toast = document.createElement("div");
        toast.textContent = message;

        Object.assign(toast.style, {
            position: "fixed",
            top: "20px",
            right: "20px",
            background: "rgba(117, 220, 238, 0.85)",
            color: "#000",
            padding: "10px 16px",
            borderRadius: "8px",
            fontSize: "14px",
            fontFamily: "sans-serif",
            zIndex: "10000000000",
            opacity: "0",
            transition: "opacity 0.3s ease",
            pointerEvents: "none"
        });

        document.body.appendChild(toast);

        requestAnimationFrame(() => {
            toast.style.opacity = "1";
        });

        setTimeout(() => {
            toast.style.opacity = "0";
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    async function altTextUpdate(textarea) {
        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage());

        const before = textarea.value;
        if (!before) return;
        if (getComputedStyle(textarea).display === 'none') {
            popUp(chrome.i18n.getMessage("switchToHTMLNotification"));
            return;
        }

        const imageRegex = /<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
        let match;
        const matches = [];

        while ((match = imageRegex.exec(before)) !== null) {
            const fullMatch = match[0];
            const rawAttrs = fullMatch.slice("<img".length, -1);
            const selfClosing = /\/\s*$/.test(rawAttrs);
            const attrs = selfClosing ? rawAttrs.replace(/\/\s*$/, "") : rawAttrs;

            matches.push({
                fullMatch,
                attrs,
                selfClosing,
                index: match.index
            });
        }

        const replacements = [];
        let processed = 0;

        for (const item of matches) {
            const { fullMatch, attrs, selfClosing } = item;

            const rawAlt = getAttribute(attrs, "alt");
            const rawSrc = getAttribute(attrs, "src");

            const alt = rawAlt === null ? null : decodeHtml(rawAlt);
            const src = rawSrc === null ? null : rawSrc;

            const result = await customAltPrompt(alt, src);

            if (!result.confirmed) continue;
            processed += 1;

            let newAttrs = removeAttribute(attrs, "alt");

            if (result.decorative) {
                newAttrs += ` alt=""`;
            } else {
                newAttrs += ` alt="${escapeHtml(result.alt)}"`;
            }

            replacements.push({
                start: item.index,
                end: item.index + fullMatch.length,
                replacement: `<img${newAttrs ? ` ${newAttrs}` : ""}${selfClosing ? " />" : ">"}`
            });
        }

        let newHTML = "";
        let lastIndex = 0;
        for (const replacement of replacements) {
            newHTML += before.slice(lastIndex, replacement.start);
            newHTML += replacement.replacement;
            lastIndex = replacement.end;
        }
        newHTML += before.slice(lastIndex);
        textarea.value = newHTML;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));

        popUp(chrome.i18n.getMessage("processedImages", numberFormat.format(processed)));
    }

    async function ariaLabelUpdate(textarea) {
        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage());

        const before = textarea.value;
        if (!before) return;
        if (getComputedStyle(textarea).display === 'none') {
            popUp(chrome.i18n.getMessage("switchToHTMLNotification"));
            return;
        }

        const iframeRegex = /<iframe\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi
        let match;
        const matches = [];

        while ((match = iframeRegex.exec(before)) !== null) {
            const fullMatch = match[0];
            const attrs = fullMatch.slice("<iframe".length, -1);
            matches.push({
                fullMatch,
                attrs,
                index: match.index
            });
        }

        const replacements = [];
        let processed = 0;

        for (const item of matches) {
            const { fullMatch, attrs } = item;

            const rawTitle = getAttribute(attrs, "title");
            const rawDesc = getAttribute(attrs, "aria-description");
            const rawAria = getAttribute(attrs, "aria-label");

            const title = rawTitle === null ? null : decodeHtml(rawTitle);
            const description = rawDesc === null ? null : decodeHtml(rawDesc);
            const aria = rawAria === null ? null : decodeHtml(rawAria);

            const existing = [title, description, aria].filter(v => v && v.trim() !== "");

            /*
            // If only one option exists or all options are identical, and the only option doesn't say "video player", use that
            if (
                existing.length > 0 &&
                existing.every(v => v === existing[0]) &&
                !existing[0].toLowerCase().includes("video player")
            ) {
                newLabel = existing[0];
            } else {
                // Else, prompt the user to choose from the available options or write their own
                const previewMatch = attrs.match(/\bsrc="([^"]*)"/i);
                const preview = previewMatch ? previewMatch[1] : null;

                newLabel = await customAriaPrompt({
                    "aria-label": aria,
                    "aria-description": description,
                    "title": title
                }, preview);
            }
            */

            const rawSrc = getAttribute(attrs, "src");
            const src = rawSrc === null ? null : rawSrc;

            let suggestion = "";
            if (
                existing.length > 0 &&
                existing.every(v => v === existing[0]) &&
                !existing[0].toLowerCase().includes("video player")
            ) {
                suggestion = existing[0];
            }
            suggestion = suggestion.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();

            const result = await customAriaPrompt({
                "aria-label": aria,
                "aria-description": description,
                "title": title
            }, src, suggestion);

            if (!result.confirmed) continue;
            processed += 1;

            let newAttrs = removeAttribute(attrs, "title");
            newAttrs = removeAttribute(newAttrs, "aria-description");
            newAttrs = removeAttribute(newAttrs, "aria-label");

            newAttrs += ` aria-label="${escapeHtml(result.label)}"`;

            replacements.push({
                start: item.index,
                end: item.index + fullMatch.length,
                replacement: `<iframe${newAttrs ? ` ${newAttrs}` : ""}>`
            });
        }

        let newHTML = "";
        let lastIndex = 0;
        for (const replacement of replacements) {
            newHTML += before.slice(lastIndex, replacement.start);
            newHTML += replacement.replacement;
            lastIndex = replacement.end;
        }
        newHTML += before.slice(lastIndex);
        textarea.value = newHTML;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));

        popUp(chrome.i18n.getMessage("processedIframes", numberFormat.format(processed)));
    }

    function findRealSaveButton(textarea) {

        function getTextareaType(textarea) {
            let current = textarea.parentElement;
            while (current) {
                if (current.classList.contains("select_answer") && current.classList.contains("answer_type")) {
                    return "answer";
                }
                if (current.id && current.id.includes("question_text")) {
                    return "question";
                }
                current = current.parentElement;
            }
            return "page";
        }

        function findNextButton(el, labels) {
            let current = el.parentElement;
            while (current) {
                const candidates = Array.from(current.querySelectorAll('button, a.btn'))
                .filter(btn => {
                    const id = btn.id || "";
                    const classes = btn.className || "";
                    return !classes.includes("helper-save-btn") &&
                        !id.includes("move_quiz_item_submit_btn") &&
                        !classes.includes("create_group");
                });
                for (const btn of candidates) {
                    if (labels.includes(btn.textContent.trim().toLowerCase())) {
                        return btn;
                    }
                }
                current = current.parentElement;
            }
            return null;
        }

        const type = getTextareaType(textarea);

        if (type === "answer") {
            return findNextButton(textarea, ["done"]);
        } else if (type === "question") {
            return findNextButton(textarea, ["update question"]);
        } else {
            return findNextButton(textarea, ["save"]);
        }
    }

    // Primary function (runs per textarea)
    function enhanceTextarea(textarea) {
        // Expand the raw editor
        if (EXPAND_EDITOR) {
            textarea.style.width = "100%";
            if ((textarea.value.split("\n").length > 15) || (textarea.value.length > 2000)) {
                textarea.style.height = "800px";
            }
        }

        // Early return if processed
        if (textarea.dataset.overlayHighlight) return;
        textarea.dataset.overlayHighlight = "true";

        // Scroll to the top once loaded
        const checkLoaded = setInterval(() => {
            if (textarea.scrollHeight && textarea.scrollHeight > 0) {
                textarea.scrollTop = 0;
                overlaysScrollSync();
                clearInterval(checkLoaded);
            }
        }, 250);

        // Create additional buttons above textarea
        const style = getComputedStyle(textarea);

        const wrapper = document.createElement("div");
        wrapper.classList.add("RawHtmlOverlayWrapper");
        wrapper.style.position = "relative";
        wrapper.style.display = "block";
        wrapper.style.width = "100%";
        wrapper.style.boxSizing = "border-box";

        textarea.style.position = "relative";
        textarea.style.zIndex = "100";
        textarea.style.background = "transparent";

        textarea.parentNode.insertBefore(wrapper, textarea);
        wrapper.appendChild(textarea);

        const searchState = { term: "", ranges: [], index: -1 };
        const searchBar = document.createElement("div");
        searchBar.style.position = "absolute";
        searchBar.style.top = "-65px";
        searchBar.style.right = "0";
        searchBar.style.display = "flex";
        searchBar.style.flexDirection = "column";
        searchBar.style.alignItems = "flex-end";
        searchBar.style.gap = "4px";
        searchBar.style.fontSize = "12px";
        searchBar.style.zIndex = "200";

        const searchInput = document.createElement("input");
        searchInput.type = "text";
        searchInput.placeholder = chrome.i18n.getMessage("extraToolbarSearchPlaceholder");
        searchInput.style.width = "140px";
        searchInput.style.padding = "2px 4px";
        searchInput.style.margin = "0";
        searchInput.addEventListener("keydown", e => {
            if (e.key === "Enter") {
                e.preventDefault();
            }
        });

        const prevBtn = document.createElement("button");
        prevBtn.textContent = "▲";
        prevBtn.type = "button";
        prevBtn.classList.add("helper-canvas-style-button");


        const nextBtn = document.createElement("button");
        nextBtn.textContent = "▼";
        nextBtn.type = "button";
        nextBtn.classList.add("helper-canvas-style-button");

        const numberFormat = new Intl.NumberFormat(chrome.i18n.getUILanguage());
        const zero = numberFormat.format(0);

        const counter = document.createElement("span");
        counter.textContent = `${zero} / ${zero}`;

        const altFixer = document.createElement("button");
        altFixer.textContent = chrome.i18n.getMessage("extraToolbarAltButton");
        altFixer.type = "button";
        altFixer.classList.add("helper-canvas-style-button");
        altFixer.onclick = () => altTextUpdate(textarea);

        const ariaFixer = document.createElement("button");
        ariaFixer.textContent = chrome.i18n.getMessage("extraToolbarAriaButton");
        ariaFixer.type = "button";
        ariaFixer.classList.add("helper-canvas-style-button");
        ariaFixer.onclick = () => ariaLabelUpdate(textarea);

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.classList.add("helper-save-btn", "helper-canvas-style-button");
        saveBtn.textContent = chrome.i18n.getMessage("extraToolbarSaveButton");
        saveBtn.addEventListener("click", () => {
            const realBtn = findRealSaveButton(textarea);
            if (realBtn) {
                realBtn.click();
            } else {
                popUp(chrome.i18n.getMessage("extraToolbarError"));
            }
        });

        const buttonLine = document.createElement("div");
        buttonLine.style.display = "flex";
        buttonLine.style.alignItems = "center";
        buttonLine.style.gap = "4px";
        buttonLine.append(altFixer, ariaFixer, saveBtn);

        const searchLine = document.createElement("div");
        searchLine.style.display = "flex";
        searchLine.style.alignItems = "center";
        searchLine.style.gap = "4px";
        searchLine.append(searchInput, prevBtn, nextBtn, counter);

        searchBar.append(buttonLine, searchLine);
        (async () => {
            if (await getSetting("extraEditorHelps") === true) {
                wrapper.appendChild(searchBar);
            }
        })();

        const mirror = document.createElement("div");
        mirror.style.position = "absolute";
        mirror.style.visibility = "hidden";
        mirror.style.whiteSpace = "pre-wrap";
        mirror.style.wordWrap = "break-word";
        mirror.style.overflowWrap = "break-word";
        mirror.style.boxSizing = "border-box";

        mirror.style.fontFamily = style.fontFamily;
        mirror.style.fontSize = style.fontSize;
        mirror.style.fontWeight = style.fontWeight;
        mirror.style.fontStyle = style.fontStyle;
        mirror.style.letterSpacing = style.letterSpacing;
        mirror.style.lineHeight = style.lineHeight;
        mirror.style.padding = `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`;

        wrapper.appendChild(mirror);

        // Create highlight overlays
        function createOverlay(zIndex) {
            const ov = document.createElement("div");
            ov.style.position = "absolute";
            ov.style.top = "0";
            ov.style.left = "0";
            ov.style.right = "0";
            ov.style.bottom = "0";
            ov.style.pointerEvents = "none";
            ov.style.overflow = "hidden";
            ov.style.zIndex = zIndex;
            ov.style.color = "transparent";
            ov.style.whiteSpace = "pre-wrap";
            ov.style.wordWrap = "break-word";

            const content = document.createElement("div");
            ov.appendChild(content);

            content.style.fontFamily = style.fontFamily;
            content.style.fontSize = style.fontSize;
            content.style.fontWeight = style.fontWeight;
            content.style.fontStyle = style.fontStyle;
            content.style.letterSpacing = style.letterSpacing;
            content.style.textAlign = style.textAlign;
            content.style.textIndent = style.textIndent;
            content.style.tabSize = style.tabSize;
            content.style.lineHeight = style.lineHeight === "normal"
                ? (parseFloat(style.fontSize) * 1.2) + "px"
            : style.lineHeight;
            content.style.paddingTop = style.paddingTop;
            content.style.paddingRight = style.paddingRight;
            content.style.paddingBottom = style.paddingBottom;
            content.style.paddingLeft = style.paddingLeft;
            content.style.boxSizing = style.boxSizing;
            content.style.overflowWrap = "break-word";
            content.style.wordBreak = "normal";

            return { container: ov, content };
        }

        const findOverlay = createOverlay(50);
        wrapper.appendChild(findOverlay.container);

        let patternOverlays;
        if (EDITOR_HIGHLIGHTS) {
            patternOverlays = SEARCH_PATTERNS.map(() => createOverlay(0));
            patternOverlays.forEach(ov => wrapper.appendChild(ov.container));
        }

        // Overlay helper functions
        function syncAllOverlayWidths() {
            const innerWidth = textarea.getBoundingClientRect().width - (textarea.offsetWidth - textarea.clientWidth);
            findOverlay.content.style.width = innerWidth + "px";
            if (EDITOR_HIGHLIGHTS) {
                patternOverlays.forEach(ov => {
                    ov.content.style.width = innerWidth + "px";
                });
            }
        }

        function mapRawIndexToEscaped(raw, escaped, rawIndex) {
            let r = 0, e = 0;
            while (r < rawIndex && r < raw.length) {
                const ch = raw[r];
                if (ch === "&") e += 5;
                else if (ch === "<" || ch === ">") e += 4;
                else if (ch === '"') e += 6;
                else if (ch === "'") e += 5;
                else e += 1;
                r++;
            }
            return e;
        }

        function injectHighlights(html, ranges, activeIndex = -1, color = "rgba(0,128,255,0.35)", activeColor = "rgba(0,128,255,0.75)") {
            if (!ranges.length) return html;
            let out = "", last = 0;
            ranges.forEach((r, i) => {
                out += html.slice(last, r.start);
                const style = i === activeIndex
                ? `background: ${activeColor};`
                : `background: ${color};`;
                out += `<span style="${style}">${html.slice(r.start, r.end)}</span>`;
                last = r.end;
            });
            out += html.slice(last);
            return out;
        }

        function focusSearchBox() {
            searchInput.focus();
            searchInput.select();
            searchLine.style.boxShadow = "0 0 0 2px rgba(0,128,255,0.6)";
            setTimeout(() => searchLine.style.boxShadow = "", 300);

            searchState.term = searchInput.value;
            searchState.index = searchState.term ? 0 : -1;
            scheduleSyncOverlays();
        }

        wrapper._focusSearchBox = focusSearchBox;

        let syncScheduled = false;
        function scheduleSyncOverlays() {
            if (syncScheduled) return;
            syncScheduled = true;
            requestAnimationFrame(() => {
                syncScheduled = false;
                syncOverlays();
            });
        }

        function syncOverlays() {
            if (getComputedStyle(textarea).display === 'none') return;

            syncAllOverlayWidths();

            const raw = textarea.value;
            const rawEscaped = escapeHtml(raw);

            searchState.ranges = [];
            if (searchState.term) {
                const re = new RegExp(escapeRegex(searchState.term), "gi");
                let m;
                while ((m = re.exec(raw)) !== null) {
                    searchState.ranges.push({ start: m.index, end: m.index + m[0].length });
                }
            }
            const mappedFind = searchState.ranges.map(r => ({
                start: mapRawIndexToEscaped(raw, rawEscaped, r.start),
                end: mapRawIndexToEscaped(raw, rawEscaped, r.end)
            }));
            findOverlay.content.innerHTML = injectHighlights(rawEscaped, mappedFind, searchState.index);

            if (EDITOR_HIGHLIGHTS) {
                SEARCH_PATTERNS.forEach((p, i) => {
                    patternOverlays[i].content.innerHTML = rawEscaped.replace(p.regex, match => {
                        return `<span style="${p.style}">${match}</span>`;
                    });
                });
            }

            overlaysScrollSync();
            counter.textContent = searchState.ranges.length
                ? `${numberFormat.format(searchState.index + 1)} / ${numberFormat.format(searchState.ranges.length)}`
            : `${zero} / ${zero}`;
        }

        function overlaysScrollSync() {
            const scrollTop = textarea.scrollTop;
            const scrollLeft = textarea.scrollLeft;
            findOverlay.container.scrollTop = scrollTop;
            findOverlay.container.scrollLeft = scrollLeft;
            if (EDITOR_HIGHLIGHTS) {
                patternOverlays.forEach(ov => {
                    ov.container.scrollTop = scrollTop;
                    ov.container.scrollLeft = scrollLeft;
                });
            }
        }

        function scrollToMatch(index, focus) {
            if (!searchState.ranges.length) return;

            const r = searchState.ranges[index];

            textarea.setSelectionRange(r.start, r.end);
            if (focus) {textarea.focus();}

            mirror.style.width = textarea.clientWidth + "px";

            mirror.textContent = textarea.value.slice(0, r.start);

            const caretY = mirror.scrollHeight;

            textarea.scrollTop = Math.max(0, caretY - textarea.clientHeight / 3);

            overlaysScrollSync();
        }

        function jumpToMatch(dir) {
            if (!searchState.ranges.length) return;
            searchState.index = (searchState.index + dir + searchState.ranges.length) % searchState.ranges.length;
            scheduleSyncOverlays();
            scrollToMatch(searchState.index, true);
        }

        // Overlay update listeners
        textarea.addEventListener("input", scheduleSyncOverlays);
        textarea.addEventListener("scroll", overlaysScrollSync);
        textarea.addEventListener("focus", scheduleSyncOverlays);
        textarea.addEventListener("pointerenter", scheduleSyncOverlays);

        textarea.addEventListener("pointerenter", syncAllOverlayWidths);
        textarea.addEventListener("focus", syncAllOverlayWidths);

        searchInput.addEventListener("input", () => {
            searchState.term = searchInput.value;
            searchState.index = searchState.term ? 0 : -1;
            scheduleSyncOverlays();
            if (searchState.index !== -1) scrollToMatch(searchState.index, false);
        });
        prevBtn.addEventListener("click", () => jumpToMatch(-1));
        nextBtn.addEventListener("click", () => jumpToMatch(1));

        new ResizeObserver(() => scheduleSyncOverlays()).observe(textarea);

        // Initial sync
        syncOverlays();
    }

    function scan() {
        document.querySelectorAll('textarea[data-rich_text="true"]').forEach(enhanceTextarea);
    }

    // Helper for rich content editors
    const resizedEditors = new WeakSet();
    function resizeRichEditor(root = document) {
        if (!EXPAND_EDITOR) return;
        const editors = root.querySelectorAll('.tox.tox-tinymce');
        editors.forEach(el => {
            if (resizedEditors.has(el)) return;
            const iframe = el.querySelector('iframe');
            if (!iframe) return;
            let body;
            try {
                body = iframe.contentDocument?.body;
            } catch {
                return;
            }
            if (!body) return;
            const text = body.innerText || "";
            const html = body.innerHTML || "";
            if (text.split("\n").length > 15 || html.length > 2000) {
                el.style.height = "800px";
                resizedEditors.add(el);
            }
        });
    }

    // Key capture
    if (await getSetting("extraEditorHelps") === true) {
        document.addEventListener("keydown", e => {
            if (!(e.ctrlKey || e.metaKey)) return;
            if (e.key.toLowerCase() !== "f" && e.key.toLowerCase() !== "s") return;

            if (e.key.toLowerCase() === "f") {

                const active = document.activeElement;
                if (!(active instanceof Element)) return;

                // Case 1: Cursor is inside textarea
                if (active && active.tagName === "TEXTAREA") {
                    const wrapper = active.closest(".RawHtmlOverlayWrapper");
                    if (wrapper?._focusSearchBox) {
                        e.preventDefault();
                        wrapper._focusSearchBox();
                        return;
                    }
                }

                // Case 2: Cursor is inside search input
                if (active && active.tagName === "INPUT") {
                    const wrapper = active.closest(".RawHtmlOverlayWrapper");
                    if (wrapper?._focusSearchBox) {
                        e.preventDefault();
                        wrapper._focusSearchBox();
                        return;
                    }
                }

                // Case 3: Cursor somewhere inside wrapper UI
                if (active) {
                    const wrapper = active.closest(".RawHtmlOverlayWrapper");
                    if (wrapper?._focusSearchBox) {
                        e.preventDefault();
                        wrapper._focusSearchBox();
                    }
                }

                // Case 4 (default): No relevant focus -> open first editor search box
                const firstWrapper = document.querySelector(".RawHtmlOverlayWrapper");
                if (firstWrapper?._focusSearchBox) {
                    e.preventDefault();
                    firstWrapper._focusSearchBox();
                }

            } else if (e.key.toLowerCase() === "s") {

                if (document.querySelector(".a11y-web-tools-custom-prompt")) return;

                e.preventDefault();
                const textarea = document.activeElement;
                if (!textarea || textarea.tagName !== "TEXTAREA") return;
                const realBtn = findRealSaveButton(textarea);
                if (realBtn) {
                    realBtn.click();
                } else {
                    popUp(chrome.i18n.getMessage("extraToolbarError"));
                }

            }
        });
    }

    // Initial scan
    scan();

    // Find newly created textareas
    new MutationObserver(mutations => {
        for (const m of mutations) {
            if (m.addedNodes.length) {
                scan();
                for (const node of m.addedNodes) {
                    if (node.nodeType === 1 && node.parentElement != null) {
                        resizeRichEditor(node.parentElement);
                    }
                }
                break;
            }
        }
    }).observe(document.body, { childList: true, subtree: true });

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === 'toggleDefaultEditor') {
            autoSwitch = msg.value;
        }
    });

})();
