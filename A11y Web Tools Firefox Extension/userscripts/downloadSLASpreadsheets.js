(function () {
    'use strict';

    // Prevent multiple instances of the script running
    const instanceKey = "__downloadSLASpreadsheetsInitialized";
    if (window[instanceKey]) return;
    window[instanceKey] = true;

    function sleep(ms = 50) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function waitForFocus() {
        return new Promise(resolve => {
            if (document.hasFocus()) {
                resolve();
            } else {
                const onFocus = () => {
                    window.removeEventListener("focus", onFocus);
                    resolve();
                };
                window.addEventListener("focus", onFocus);
            }
        });
    }

    function waitForElement(tagName, attributeName, attributeValue, timeout = 3000) {
        return new Promise((resolve, reject) => {
            const selector = `${tagName}[${attributeName}="${attributeValue}"]`;
            const existing = document.querySelector(selector);
            if (existing) return resolve(existing);
            let timeoutId;
            const observer = new MutationObserver((_, obs) => {
                const found = document.querySelector(selector);
                if (found) {
                    obs.disconnect();
                    clearTimeout(timeoutId);
                    resolve(found);
                }
            });
            if (!document.body) {
                reject(new Error("A11y Web Tools: Document body is unavailable."));
                return;
            }
            try {
                observer.observe(document.body, { childList: true, subtree: true });
            } catch (error) {
                reject(error);
                return;
            }
            timeoutId = setTimeout(() => {
                observer.disconnect();
                reject(new Error(`A11y Web Tools: Timeout: <${tagName}> with ${attributeName}="${attributeValue}" not found within ${timeout}ms`));
            }, timeout);
        });
    }

    function waitForTextMatch(tagName, text, timeout = 3000) {
        return new Promise((resolve, reject) => {
            const check = () => {
                const elements = Array.from(document.getElementsByTagName(tagName));
                const match = elements.find(el => el.textContent.trim() === text);
                if (match) return match;
            };
            const existing = check();
            if (existing) return resolve(existing);
            let timeoutId;
            const observer = new MutationObserver((_, obs) => {
                const found = check();
                if (found) {
                    obs.disconnect();
                    clearTimeout(timeoutId);
                    resolve(found);
                }
            });
            if (!document.body) {
                reject(new Error("A11y Web Tools: Document body is unavailable."));
                return;
            }
            try {
                observer.observe(document.body, { childList: true, subtree: true });
            } catch (error) {
                reject(error);
                return;
            }
            timeoutId = setTimeout(() => {
                observer.disconnect();
                reject(new Error(`A11y Web Tools: Timeout: <${tagName}> with text "${text}" not found within ${timeout}ms`));
            }, timeout);
        });
    }

    async function downloadSLA() {

        //Filter out the main window since Teamwork loads in an iframe
        const isTeamworkTasksPage = window.location.hostname.endsWith(".teamwork.com") && window.location.hash === "#/tasks/tasks";
        if (!isTeamworkTasksPage) {
            return;
        }

        //Open the filter menu if it isn't already
        window.focus();
        const savedFilterLinks = Array.from(document.querySelectorAll('a')).filter(link => link.textContent.trim().includes('Saved Filters'));
        if (savedFilterLinks.length <= 0) {
            const openFiltersButton = document.querySelector('[aria-label="Open Filters"]');
            if (openFiltersButton) {
                openFiltersButton.click();
                await waitForElement('div', 'class', 'saved-filter');
                await sleep();
            } else {
                console.warn('A11y Web Tools: Could not open the filter menu');
                return
            }
        }

        //Loop through SLA filters and click the download button for each
        const failedDownloads = [];
        const SLAFilters = ["SLA - "];
        for (const textMatch of SLAFilters) {
            const matchingSpans = Array.from(document.querySelectorAll('span.saved-filter__title')).filter(span => span.textContent.trim().includes(textMatch));
            if (matchingSpans.length > 0) {
                for (const span of matchingSpans) {
                    const filterName = span.textContent.trim();
                    const grandparent = span.parentElement?.parentElement;
                    if (grandparent && !grandparent.classList.contains("selected")) {
                        span.click();
                    }
                    await sleep(textMatch == SLAFilters[0] ? 500 : undefined);
                    await waitForElement('div', 'id', 'alltasksWrapper', 10000);
                    await waitForElement('button', 'aria-label', 'More Options');
                    await sleep(textMatch == SLAFilters[0] ? 500 : undefined);
                    const moreOptionsBtn = document.querySelector('[aria-label="More Options"]');
                    if (moreOptionsBtn) {
                        moreOptionsBtn.click();
                    } else {
                        console.warn('A11y Web Tools: More Options button not found');
                        failedDownloads.push(filterName);
                        continue;
                    }
                    await waitForTextMatch('span', 'Export');
                    await sleep(textMatch == SLAFilters[0] ? 500 : undefined);
                    const exportSpan = Array.from(document.querySelectorAll('span')).find(el => el.textContent.trim() === "Export");
                    if (exportSpan) {
                        const mouseOverEvent = new MouseEvent('mouseover', {
                            bubbles: true,
                            cancelable: true,
                            composed: true,
                        });
                        exportSpan.dispatchEvent(mouseOverEvent);
                    } else {
                        console.warn('A11y Web Tools: "Export" span not found');
                        failedDownloads.push(filterName);
                        continue;
                    }
                    await waitForTextMatch('span', 'to Excel');
                    await sleep();
                    const toExcelSpan = Array.from(document.querySelectorAll('span')).find(el => el.textContent.trim() === "to Excel");
                    if (toExcelSpan) {
                        toExcelSpan.click();
                    } else {
                        console.warn('A11y Web Tools: "to Excel" span not found');
                        failedDownloads.push(filterName);
                        continue
                    }
                }
            } else {
                console.warn(`A11y Web Tools: No span found for "${textMatch}"`);
                failedDownloads.push(textMatch);
                continue
            }
            await waitForFocus();
            await sleep();
        }
        if (failedDownloads.length > 0) {
            alert(chrome.i18n.getMessage("downloadSLAFailedMessage", failedDownloads.join("\n")));
        }
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === 'downloadSLAFiles') {
            downloadSLA().catch(error => {
                console.warn("A11y Web Tools: SLA download failed:", error);
            });
        }
    });
    
})();
