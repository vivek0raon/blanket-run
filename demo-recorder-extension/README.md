# Raahat Demo Recorder extension

This is an unpacked Chrome/Edge extension for recording short, polished Raahat demo clips. It captures the active browser tab and adds a visible presentation cursor in the page, so cursor movement is present in the recording even when the browser's native cursor is not included by tab capture.

## Install

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `demo-recorder-extension` folder.
4. Open `https://blanket-run.52.200.26.66.sslip.io/` in a maximized 1920 × 1080 browser window at 100% zoom.
5. Click the extension icon.

## Recording workflow

1. Let Raahat finish loading before opening the recorder.
2. Select a demo persona. In **Demo controls**, reset the demo, then select **Cold wave 4°C**.
3. Click **Start tab recording** in the extension. Chrome may show a capture indicator; that is expected.
4. Click one guided segment. Read the matching voice-over while it plays.
5. Click **Stop & download clip**. The WebM file is downloaded to the browser Downloads folder.
6. Record each segment as a separate clip, then stitch them with hard cuts. Never include login, loading, or transition time.

The extension records browser/tab audio only. Record narration through your normal microphone/recording tool or add it in editing.

## Guided clips

| Segment | What it does | Narration cue |
| --- | --- | --- |
| Hook / landing | Focuses hero, temperature, source and destination | “Raahat dispatches winter relief in real time.” |
| Cold-wave priority | Shows the ranked request, urgency and cold boost | “Cold-wave conditions and urgency prioritize the people who need warmth first.” |
| Smart match & map | Shows matching inventory, route and claim area | “It checks warmth, size, availability, distance and ETA.” |
| Partial claim | Sets the first request to 20 and clicks Claim | “That quantity is reserved atomically, preventing double-claims.” |
| Pickup / route | Clicks Picked up and points to route and OTP guidance | “The run stays visible until the shelter verifies arrival.” |
| Impact / activity | Shows live activity and headline metrics | “Every event and outcome stays visible to coordinators.” |

The **Partial claim** and **Pickup** segments change the shared live demo data. Reset the demo before recording another clean take.

## OTP delivery segment

The OTP is intentionally never automated: it is proof of shelter-controlled delivery.

1. Record a short clip as the shelter persona showing the incoming run and private OTP.
2. Stop recording and switch to the Volunteer persona off-camera.
3. Start a new clip, enter the OTP, click **Delivered**, and show the success state.
4. Join those clips with a hard cut. Do not record logout/login or any waiting.

## Output quality

Tab capture uses the active tab's rendered resolution. For true Full HD, make the tab viewport 1920 × 1080 before recording. The output is `.webm` (VP9 where supported); export the final edited version as 1080p H.264 MP4 if the submission portal prefers MP4.
