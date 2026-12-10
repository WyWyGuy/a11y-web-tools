const isMac = navigator.userAgentData?.platform === 'macOS' || navigator.userAgent.includes('Mac') || navigator.platform?.includes('Mac');

const modifierKey = isMac ? 'Cmd' : 'Ctrl';
const altKey = isMac ? 'Opt' : 'Alt';
const version = chrome.runtime.getManifest().version;

localize(document, { altKey, modifierKey, version });

/*
document.querySelectorAll('.modifierKey').forEach(el => {
    el.textContent = modifierKey;
});
document.querySelectorAll('.altKey').forEach(el => {
    el.textContent = altKey;
});
*/
