// Works only on the current tab, and only with activeTab: what a toolbar click grants.
async function openCamera(tab) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
}
chrome.runtime.onMessage.addListener((_message, sender, reply) => {
  chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' }).then(reply);
  return true;
});
