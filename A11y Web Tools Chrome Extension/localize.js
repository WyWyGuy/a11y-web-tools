function localize(root = document, values = {}) {

    root.querySelectorAll("[data-i18n]").forEach((element) => {
        const message = chrome.i18n.getMessage(element.dataset.i18n);
        if (message) element.textContent = message;
    });

    const attributes = ["title"];
    for (const attribute of attributes) {
        root.querySelectorAll(`[data-i18n-${attribute}]`).forEach((element) => {
            const key = element.getAttribute(`data-i18n-${attribute}`);
            const message = chrome.i18n.getMessage(key);
            if (message) element.setAttribute(attribute, message);
        });
    }

    const templates = [
        ["bold", ["<strong>", "</strong>"], "html"],
        ["altKey", [values.altKey], "text"],
        ["modKey", [values.modifierKey], "text"],
        ["version", [values.version], "text"],
        ["code", ["<code>", "</code>"], "html"],
        ["code-altKey", ["<code>", "</code>", values.altKey], "html"],
        ["code-modKey", ["<code>", "</code>", values.modifierKey], "html"]
    ];
    for (const [type, substitutions, mode] of templates) {
        root.querySelectorAll(`[data-i18n-${type}]`).forEach((element) => {
            if (substitutions.some(value => value === undefined)) return;
            const key = element.getAttribute(`data-i18n-${type}`);
            const message = chrome.i18n.getMessage(key, substitutions);
            if (!message) return;
            if (mode === "html") {
                element.innerHTML = message;
            } else if (mode === "text") {
                element.textContent = message;
            }
        });
    }
}
