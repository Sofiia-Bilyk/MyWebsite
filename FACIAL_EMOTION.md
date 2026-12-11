# Facial expression recognition

Public route: `/FacialEmotionRecognition`. A React page hosts the standalone browser application in a same-origin iframe with camera access delegated to that frame.

All camera processing stays on the visitor's device. OpenCV's Haar cascade finds the largest frontal face; grayscale 48 × 48 pixels are passed to ONNX Runtime Web using single-threaded WebAssembly. No image-upload or prediction API is used. The preview is mirrored; inference uses unmirrored pixels.

## Model and preprocessing

The model is Sofiia's trained FER2013 CNN with global average pooling, horizontal flips, and rotations, selected at epoch 190 with validation macro F1 0.6028. Provenance hashes, output class order, and numerical export checks are in `public/facial-emotion/model.json`.

The ONNX file is deliberately public and downloadable. No .pt checkpoints, training datasets, child images, or participant records are included.

The browser approximates Pillow's grayscale and antialiased bilinear preprocessing. OpenCV versions and camera crop boundaries can differ from desktop versions, so individual camera predictions are not guaranteed identical.

## Controls

Start Camera loads the runtime and requests permission; Stop Camera releases the camera tracks. Hiding or leaving the page also stops capture. Results update every 0.5–10 seconds (default 2), or after processing if it takes longer. Prediction requests are serialized across stop/restart too.

First use downloads approximately 27 MB of model/runtime files, then browser caching applies. HTTPS and camera permission are required. Unsupported cameras, denied permission, and initialization failures appear as status messages.

## Source and dependencies

Static app files: `public/facial-emotion/app.html`, `app.css`, and `app.js`. Route wrapper: `src/pages/FacialEmotionRecognition.tsx`.

Pinned dependencies: `onnxruntime-web@1.31.1`, `@techstark/opencv-js@4.11.0-release.1`. Their shipped runtime files are copied into `public/facial-emotion/runtime` so visitors do not depend on third-party runtime CDNs. License notices are in `public/facial-emotion/licenses`; the face-cascade license is included in its XML header.

The exporter lives in the Facial Emotion Recognition project at `live_detection/export_browser.py`. From that project, using onnx 1.17 and onnxruntime:

```powershell
& "$env:USERPROFILE/anaconda3/python.exe" -B live_detection/export_browser.py --output C:/Coding/MyWebsite/public/facial-emotion
```

## Validation

- ONNX versus PyTorch: all 20 seeded tensor predictions matched, maximum score error below 0.000003.
- Browser WebAssembly versus PyTorch: fixed-tensor maximum score error below 0.000001.
- Synthetic black-camera integration: runtime initialization, no-face results, interval changes, and stop controls passed.
- Website production build passed.

No real webcam was used in these checks. Manual live-face testing, particularly on mobile browsers, remains useful. FER2013 validation scores do not establish accuracy on a visitor's webcam or reveal their internal emotional state.
