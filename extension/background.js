// Backend calls live in sidepanel/app.js: Chrome can stop a service worker
// while it waits more than 30s for a fetch, and local models are often slower.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);