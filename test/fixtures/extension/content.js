const painted = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
const button = document.createElement('button');
button.id = 'camera';
button.textContent = chrome.i18n.getMessage('save');
button.onclick = async () => {
  // Out of the picture first: a button caught between pressed and released differs from run to run.
  button.hidden = true;
  await painted();
  const link = document.createElement('a');
  link.href = await chrome.runtime.sendMessage('capture');
  link.download = 'capture.png';
  link.click();
};
document.body.append(button);
