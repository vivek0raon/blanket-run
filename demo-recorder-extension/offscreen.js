let recorder;
let stream;
let chunks = [];
let filename = 'raahat-demo.webm';

function update(text) {
  chrome.runtime.sendMessage({ type: 'RECORDER_STATUS', text }).catch(() => {});
}

chrome.runtime.onMessage.addListener(async message => {
  if (message.target !== 'offscreen') return;
  if (message.type === 'START_RECORDING') {
    if (recorder?.state === 'recording') return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: message.streamId,
          },
        },
      });
      chunks = [];
      filename = `${message.title || 'raahat-demo'}-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
      recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        await chrome.downloads.download({ url, filename, saveAs: false });
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        stream?.getTracks().forEach(track => track.stop());
        recorder = undefined;
        stream = undefined;
        chunks = [];
        update('Clip saved to Downloads. Review it, trim the first seconds if needed, then record the next segment.');
      };
      recorder.start(250);
      update('Recording active.');
    } catch (error) {
      update(`Recording error: ${error.message}`);
    }
  }
  if (message.type === 'STOP_RECORDING' && recorder?.state === 'recording') {
    update('Finalising WebM…');
    recorder.stop();
  }
});
