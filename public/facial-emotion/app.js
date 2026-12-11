/* Camera frames and predictions stay in this browser. No inference API is used. */
const base = "/facial-emotion/";
const video = document.querySelector("#preview");
const start = document.querySelector("#start-camera");
const stop = document.querySelector("#stop-camera");
const status = document.querySelector("#runtime-status");
const expression = document.querySelector("#expression");
const art = document.querySelector("#bunny-art");
const panel = document.querySelector("#prediction-panel");
const timing = document.querySelector("#processing-time");
const slider = document.querySelector("#evaluation-interval");
const intervalText = document.querySelector("#evaluation-interval-value");
const capture = document.createElement("canvas");
const context = capture.getContext("2d", { willReadFrequently: true });
const files = { angry: "anger", disgust: "disgust", fear: "fear", happy: "happiness",
  neutral: "neutral", sad: "sadness", surprise: "surprise" };
const backgrounds = { angry: "#fdf1d7", disgust: "#fdf2d8", fear: "#fdefd5",
  happy: "#fdf2da", neutral: "#fdf1d7", sad: "#fdf0d4", surprise: "#fdf1d6" };
let runtimePromise, session, detector, names, cvRuntime;
let generation = 0, activeStream = null, wakeWait = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load the model runtime. Please reload and try again."));
    document.head.append(script);
  });
}

async function prepareRuntime() {
  status.textContent = "Loading the model and face detector…";
  await Promise.all([loadScript(base + "runtime/ort.wasm.min.js"), loadScript(base + "runtime/opencv.js")]);
  cvRuntime = await window.cv;
  if (!cvRuntime.Mat) {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Face detector initialization timed out.")), 60000);
      cvRuntime.onRuntimeInitialized = () => { clearTimeout(timeout); resolve(); };
    });
  }
  const [manifestResponse, cascadeResponse] = await Promise.all([
    fetch(base + "model.json"), fetch(base + "haarcascade_frontalface_default.xml"),
  ]);
  if (!manifestResponse.ok || !cascadeResponse.ok) throw new Error("Could not load the model files.");
  names = (await manifestResponse.json()).classNames;
  const cascade = new Uint8Array(await cascadeResponse.arrayBuffer());
  cvRuntime.FS_createDataFile("/", "face.xml", cascade, true, false, false);
  detector = new cvRuntime.CascadeClassifier();
  if (!detector.load("face.xml")) throw new Error("Face detector could not start.");
  window.ort.env.wasm.wasmPaths = base + "runtime/";
  window.ort.env.wasm.numThreads = 1;
  session = await window.ort.InferenceSession.create(base + "emotion.onnx", { executionProviders: ["wasm"] });
}

// Pillow-compatible grayscale + bilinear downsampling (with antialias support).
function axisWeights(length) {
  const scale = length / 48, support = Math.max(1, scale), filters = [];
  for (let i = 0; i < 48; i++) {
    const center = (i + 0.5) * scale;
    const first = Math.max(0, Math.floor(center - support + 0.5));
    const last = Math.min(length, Math.floor(center + support + 0.5));
    const weights = [];
    let sum = 0;
    for (let j = first; j < last; j++) {
      const weight = Math.max(0, 1 - Math.abs((j + 0.5 - center) / support));
      weights.push(weight); sum += weight;
    }
    filters.push({ first, weights: weights.map(w => w / sum) });
  }
  return filters;
}

function facePixels(rgba, width, box) {
  const gray = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const k = ((box.y + y) * width + box.x + x) * 4;
    gray[y * box.width + x] = (rgba[k] * 19595 + rgba[k + 1] * 38470 + rgba[k + 2] * 7471 + 32768) >> 16;
  }
  const horizontal = axisWeights(box.width), vertical = axisWeights(box.height);
  const intermediate = new Uint8Array(48 * box.height);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < 48; x++) {
    const { first, weights } = horizontal[x];
    let value = 0;
    weights.forEach((weight, i) => { value += weight * gray[y * box.width + first + i]; });
    intermediate[y * 48 + x] = Math.round(value);
  }
  const result = new Float32Array(48 * 48);
  for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
    const { first, weights } = vertical[y];
    let value = 0;
    weights.forEach((weight, i) => { value += weight * intermediate[(first + i) * 48 + x]; });
    result[y * 48 + x] = Math.round(value) / 255;
  }
  return result;
}

async function predict() {
  capture.width = video.videoWidth; capture.height = video.videoHeight;
  if (!capture.width || !capture.height) return null;
  context.drawImage(video, 0, 0);
  const pixels = context.getImageData(0, 0, capture.width, capture.height);
  const rgba = cvRuntime.matFromImageData(pixels);
  const gray = new cvRuntime.Mat(), faces = new cvRuntime.RectVector();
  let box;
  try {
    cvRuntime.cvtColor(rgba, gray, cvRuntime.COLOR_RGBA2GRAY);
    detector.detectMultiScale(gray, faces, 1.1, 3, 0);
    for (let i = 0; i < faces.size(); i++) {
      const face = faces.get(i);
      if (!box || face.width * face.height > box.width * box.height) box = face;
    }
  } finally { faces.delete(); gray.delete(); rgba.delete(); }
  if (!box) return null;
  const tensor = new window.ort.Tensor("float32", facePixels(pixels.data, pixels.width, box), [1, 1, 48, 48]);
  let outputs;
  try {
    outputs = await session.run({ image: tensor });
    const scores = outputs.scores.data;
    let best = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
    return names[best];
  } finally {
    tensor.dispose();
    if (outputs) Object.values(outputs).forEach(t => t.dispose());
  }
}

async function showResult(name, token) {
  if (name && art.firstElementChild?.dataset.expression !== name) {
    const image = new Image();
    image.src = base + "bunny/" + files[name] + ".png";
    image.alt = `${name} bunny illustration`;
    image.dataset.expression = name;
    await image.decode();
    if (token !== generation) return;
    art.replaceChildren(image);
  } else if (!name) art.replaceChildren();
  if (token !== generation) return;
  expression.textContent = name ?? "No face detected";
  panel.style.setProperty("--bunny-background", backgrounds[name] || "#fdf1d7");
}

function wait(startedAt, token) {
  return new Promise(resolve => {
    let timer;
    function finish() {
      clearTimeout(timer); slider.removeEventListener("input", schedule);
      if (wakeWait === finish) wakeWait = null;
      resolve();
    }
    function schedule() {
      clearTimeout(timer);
      const remaining = Number(slider.value) * 1000 - (performance.now() - startedAt);
      if (token !== generation || remaining <= 0) finish();
      else timer = setTimeout(finish, remaining);
    }
    wakeWait = finish;
    slider.addEventListener("input", schedule); schedule();
  });
}

// Serialize across stop/restart too, so old requests never share a capture canvas.
let pendingPrediction = Promise.resolve();
async function loop(token) {
  while (token === generation) {
    const began = performance.now();
    try {
      pendingPrediction = pendingPrediction.catch(() => {}).then(() => token === generation ? predict() : null);
      const result = await pendingPrediction;
      if (token !== generation) return;
      await showResult(result, token);
      if (token !== generation) return;
      timing.textContent = `${(performance.now() - began).toFixed(1)} ms`;
    } catch (error) {
      if (token !== generation) return;
      status.textContent = `Prediction failed: ${error.message}`;
      stopCamera(); return;
    }
    await wait(began, token);
  }
}

function stopCamera() {
  generation++; wakeWait?.();
  activeStream?.getTracks().forEach(track => track.stop());
  activeStream = null; video.srcObject = null;
  start.disabled = false; stop.disabled = true;
  expression.textContent = "Waiting for camera"; art.replaceChildren();
  timing.textContent = "—"; panel.style.removeProperty("--bunny-background");
}

start.addEventListener("click", async () => {
  const token = ++generation;
  start.disabled = true; stop.disabled = false;
  let stream;
  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access requires HTTPS and a supported browser.");
    }
    // Request permission in response to the button, not after model downloads.
    const streamPromise = navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    runtimePromise ??= prepareRuntime();
    const outcomes = await Promise.allSettled([streamPromise, runtimePromise]);
    if (outcomes[0].status === "fulfilled") stream = outcomes[0].value;
    const failure = outcomes.find(r => r.status === "rejected");
    if (failure) throw failure.reason;
    if (token !== generation) { stream.getTracks().forEach(t => t.stop()); return; }
    activeStream = stream; video.srcObject = stream; await video.play();
    if (token !== generation) return;
    status.textContent = ""; expression.textContent = "Waiting for prediction…";
    void loop(token);
  } catch (error) {
    stream?.getTracks().forEach(t => t.stop());
    if (token !== generation) return;
    stopCamera();
    status.textContent = error.name === "NotAllowedError" ? "Camera permission was denied. Allow access in your browser and try again." : error.message;
  }
});
stop.addEventListener("click", () => { stopCamera(); status.textContent = ""; });
slider.addEventListener("input", () => {
  const value = Number(slider.value), text = `${value} ${value === 1 ? "second" : "seconds"}`;
  intervalText.textContent = text; slider.setAttribute("aria-valuetext", text);
});
window.addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => { if (document.hidden) stopCamera(); });
