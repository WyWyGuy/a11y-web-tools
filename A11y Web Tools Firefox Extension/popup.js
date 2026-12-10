const POPUP_LOADING_TIMEOUT = 5000;

async function buildSupportEmail() {
    let tab = null;
    try {
        [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch (error) {
        console.error("Failed to get current tab:", error);
    }

    const diagnostics = {
        browser: navigator.userAgentData?.brands?.[0]?.brand || "Unknown",
        version: navigator.userAgentData?.brands?.[0]?.version || "Unknown",
        platform: navigator.userAgentData?.platform || navigator.platform || "Unknown",
        ua: navigator.userAgent,
        url: tab?.url || "Unknown",
        lang: chrome.i18n.getUILanguage(),
        timestamp: new Date().toISOString()
    };

    const rawBody = `
${chrome.i18n.getMessage("supportEmailName")}: 
${chrome.i18n.getMessage("supportEmailReason")}: 
${chrome.i18n.getMessage("supportEmailAdditional")}: 


---------------------------
${chrome.i18n.getMessage("supportEmailDiagnostics")}
---------------------------
Browser: ${diagnostics.browser}
Browser Version: ${diagnostics.version}
Platform: ${diagnostics.platform}
User Agent: ${diagnostics.ua}
Page URL: ${diagnostics.url}
Language: ${diagnostics.lang}
Timestamp: ${diagnostics.timestamp}
`.trim();

    const body = encodeURIComponent(rawBody);
    const subject = encodeURIComponent("A11y Web Tools Support");
    return `mailto:wywyguyfirefoxextensions@gmail.com?subject=${subject}&body=${body}`;
}



document.addEventListener("DOMContentLoaded", async () => {
    try {
        // Wait until the current page is finished loading
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id == null) {
            console.error("No valid tab found.");
            return;
        }
        const timeoutAt = Date.now() + POPUP_LOADING_TIMEOUT;
        while (Date.now() < timeoutAt) {
            const currentTab = await chrome.tabs.get(tab.id);
            if (currentTab.status === "complete") {
                break;
            }
            await new Promise(resolve => setTimeout(resolve, 250));
        }

        await new Promise(resolve => setTimeout(resolve, 250));

        const isMac = navigator.userAgentData?.platform === 'macOS' || navigator.userAgent.includes('Mac') || navigator.platform?.includes('Mac');
        const modifierKey = isMac ? 'Cmd' : 'Ctrl';
        const altKey = isMac ? 'Opt' : 'Alt';
        const version = chrome.runtime.getManifest().version;

        localize(document, { altKey, modifierKey, version });

        // Lock the body height to ensure additional content in scrolled portion
        document.body.style.maxHeight = document.body.scrollHeight + 'px';

        // Add additional scrollable content
        const container = document.createElement("div");
        container.innerHTML = `
            <div id="settingsControls">
                <hr class="separator" />

                <h2 class="subTitle" data-i18n="settingsSubtitle"></h2>

                <div class="grid">
                    <div class="settingLabel" data-i18n-bold="alwaysRunSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleAlwaysRun" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="a11yHotkeySetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleA11yHotkeys" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n-altKey="dropdownHotkeySetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleDropdownHotkeys" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="highlightsSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleEditorHighlights" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="editorHelpsSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleExtraEditorHelps" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="expandEditorSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleExpandEditBoxes" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="tableHeaderSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleTableHeaders" />
                            <span class="toggle"></span>
                        </label>
                    </div>
                    
                    <div class="settingLabel" data-i18n="moduleCountingSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleCountModules" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="canvasFilePathSetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleCanvasFilePath" />
                            <span class="toggle"></span>
                        </label>
                    </div>
                    
                    <div class="settingLabel" data-i18n-modKey="h5pHotkeySetting"></div>
                    <div>
                        <label class="toggleLabel">
                            <input type="checkbox" id="toggleH5PHotkeys" />
                            <span class="toggle"></span>
                        </label>
                    </div>

                    <div class="settingLabel" data-i18n="currentH5PLanguageSetting"></div>
                    <div>
                        <input type="text" class="h5pInput" id="changeH5PLanguage" />
                    </div>
                </div>

                <div class="lineBreak"></div>
                <hr class="separator" />

                <div class="footer">
                    <div class="footer"><i><a class="supportLink" data-i18n-title="howToTitle" data-i18n="howToLinkText" href="help.html" target="_blank"></a>&nbsp&nbsp&nbsp|&nbsp&nbsp&nbsp<a class="supportLink" data-i18n-title="contactTitle" data-i18n="contactLinkText" href="#" id="supportLink"></a></i></div>
                    <div><i data-i18n-version="versionCopyright"></i></div>
                </div>
            </div>
        `;

        localize(container, { altKey, modifierKey, version });
        document.body.appendChild(container);
        document.getElementById("supportLink").addEventListener("click", async () => {
            window.location.href = await buildSupportEmail();
        });

        // Add button functionality to send messages to background.js
        const clickActions = [
            "activateAllA11yTools",
            "deactivateAllA11yTools",
            "toggleImageOverlays",
            "toggleIframeOverlays",
            "toggleHeadingOverlays",
            "toggleTableOverlays",
            "toggleContrastHighlights",
            "toggleLangTagHighlights",
            "toggleTableCounting",
            "toggleIframeCounting",
            "toggleParagraphCounting",
            "toggleDefaultEditor",
            "toggleDefaultDropdownMenus",
            "toggleContrastInspector",
            "downloadSLAFiles"
        ];
        clickActions.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener("click", async () => {
                try {
                    await chrome.runtime.sendMessage({ action: id });
                } catch (error) {
                    console.error(`Error sending message for click action ${id}:`, error);
                }
            });
        });
        const changeActions = [
            "toggleAlwaysRun",
            "toggleA11yHotkeys",
            "toggleDropdownHotkeys",
            "toggleH5PHotkeys",
            "toggleEditorHighlights",
            "toggleExtraEditorHelps",
            "toggleExpandEditBoxes",
            "toggleTableHeaders",
            "toggleCountModules",
            "toggleCanvasFilePath",
            "changeH5PLanguage"
        ];
        changeActions.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener("change", async (event) => {
                const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
                try {
                    await chrome.runtime.sendMessage({ action: id, value });
                } catch (error) {
                    console.error(`Error sending message for change action ${id}:`, error);
                }
            });
        });

        // Load current settings and color inputs accordingly
        const settings = await chrome.runtime.sendMessage({ action: "loadSettings" });
        initializeUI(settings);

        function initializeUI(settings) {
            document.getElementById("toggleImageOverlays").classList.toggle("green", settings.a11yAltText);
            document.getElementById("toggleIframeOverlays").classList.toggle("green", settings.a11yIframes);
            document.getElementById("toggleHeadingOverlays").classList.toggle("green", settings.a11yHeadings);
            document.getElementById("toggleTableOverlays").classList.toggle("green", settings.a11yTables);
            document.getElementById("toggleContrastHighlights").classList.toggle("green", settings.a11yContrast);
            document.getElementById("toggleLangTagHighlights").classList.toggle("green", settings.a11yLang);
            document.getElementById("toggleTableCounting").classList.toggle("green", settings.countTables);
            document.getElementById("toggleIframeCounting").classList.toggle("green", settings.countIframes);
            document.getElementById("toggleParagraphCounting").classList.toggle("green", settings.countParagraphs);
            document.getElementById("toggleDefaultEditor").classList.toggle("green", settings.defaultEditor);
            document.getElementById("toggleDefaultDropdownMenus").classList.toggle("green", settings.defaultDropdownMenus);
            document.getElementById("toggleContrastInspector").classList.toggle("green", settings.contrastInspector);
            document.getElementById("toggleAlwaysRun").checked = settings.alwaysRun;
            document.getElementById("toggleA11yHotkeys").checked = settings.a11yHotkeys;
            document.getElementById("toggleDropdownHotkeys").checked = settings.dropdownHotkeys;
            document.getElementById("toggleH5PHotkeys").checked = settings.h5pHotkeys;
            document.getElementById("toggleEditorHighlights").checked = settings.editorHighlights;
            document.getElementById("toggleExtraEditorHelps").checked = settings.extraEditorHelps;
            document.getElementById("toggleExpandEditBoxes").checked = settings.expandEditBoxes;
            document.getElementById("toggleTableHeaders").checked = settings.tableHeaders;
            document.getElementById("toggleCountModules").checked = settings.countModules;
            document.getElementById("toggleCanvasFilePath").checked = settings.canvasFilePath;
            document.getElementById("changeH5PLanguage").value = settings.h5pLanguage;
            document.getElementById("loadingOverlay").remove();
        }

        // Listen for updates to color the UI
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            switch (message.action) {
                case "buttonColorChange":
                    const btn = document.getElementById(message.id);
                    if (!btn) return;
                    if (message.value == "loading") {
                        btn.classList.add("loading");
                        btn.disabled = true;
                    } else {
                        btn.classList.remove("loading");
                        btn.disabled = false;
                        
                        btn.classList.toggle("green", message.value);
                    }
                    break;
                case "toggleColorChange":
                    const toggle = document.getElementById(message.id);
                    if (!toggle) return;
                    toggle.checked = message.value;
                    break;
                case "inputValueChange":
                    const input = document.getElementById(message.id);
                    if (!input) return;
                    input.value = message.value;
                    break;
                case "closePopup":
                    window.close();
                    break;
            }
        });
    } catch (error) {
        console.error("Error initializing popup:", error);
        setTimeout(function() {
            window.location.reload();
        }, 5000);
    }

});

const popupPort = chrome.runtime.connect({ name: "popup" });
