const statusEl = document.querySelector('#recording-status');
const recordButton = document.querySelector('#record');
const stopButton = document.querySelector('#stop');

const targetUrl = 'blanket-run.52.200.26.66.sslip.io';

async function activeRaahatTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.includes(targetUrl)) throw new Error('Open the live Raahat app in the active tab first.');
  return tab;
}

async function sendSegment(segment) {
  const tab = await activeRaahatTab();
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'PLAY_SEGMENT', segment });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'PLAY_SEGMENT', segment });
  }
  statusEl.textContent = `Playing segment ${segment}. Narrate over the action, then stop the recording.`;
}

recordButton.addEventListener('click', async () => {
  try {
    const tab = await activeRaahatTab();
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    await chrome.runtime.sendMessage({ type: 'START_RECORDING', streamId, title: 'raahat-demo' });
    recordButton.disabled = true;
    stopButton.disabled = false;
    statusEl.textContent = 'Recording active. Run one guided segment; your in-page cursor will be visible.';
  } catch (error) {
    statusEl.textContent = error.message || 'Could not start the recording.';
  }
});

stopButton.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
  recordButton.disabled = false;
  stopButton.disabled = true;
  statusEl.textContent = 'Finalising download…';
});

document.querySelectorAll('[data-segment]').forEach(button => {
  button.addEventListener('click', () => sendSegment(button.dataset.segment).catch(error => {
    statusEl.textContent = error.message || 'Could not play the segment.';
  }));
});

chrome.runtime.onMessage.addListener(message => {
  if (message.type === 'RECORDER_STATUS') statusEl.textContent = message.text;
});
