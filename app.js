const $ = id => document.getElementById(id);
const canvas = $("game");
const ctx = canvas.getContext("2d");
const video = $("video");
const status = $("status");
const action = $("action");
const save = $("save");

const W = 1200, H = 720, LEFT = 600;
const BG = "#e0f7de", CARD = "#f7fff1", INK = "#395443";
const SUB = "#5a7661", GREEN = "#22854a", GOLD = "#ffc400";
const BUTTON = "#fffff6", PALE = "#fffbd8";

const COLORS = {
  red: ["赤", "あか", "#e1393d"],
  blue: ["青", "あお", "#2d6fdc"],
  green: ["緑", "みどり", "#2b9b4b"],
  yellow: ["黄", "きいろ", "#bc8d0a"]
};
const IDS = Object.keys(COLORS);

const START_BTN = [70, 596, 530, 658];
const NEXT_BTN = [75, 585, 525, 660];
const SWAP_BTN = [75, 565, 525, 648];
const FINISH_BTN = [365, 635, 835, 703];
const PHOTO_BOXES = [[2, 102, 598, 581], [602, 102, 1198, 581]];

function surface(width, height) {
  return Object.assign(document.createElement("canvas"), { width, height });
}

const panel = surface(LEFT, H);
const pc = panel.getContext("2d", { willReadFrequently: true });
const view = surface(1, 1);

let state = "START", stream = null, model = null, audio = null;
let facing = "user", mirror = true, busy = false, raf = 0;
let generation = 0, lastVideoTime = -1, hasFrame = false;
let cv = null, cvPromise = null, calibrationError = "";
let number = 0, targets = [], previousSingle = null, correctSince = 0;
let boxes = {}, refs = {}, anchor = null, lastScan = -Infinity;
let shots = [], selected = null, bits = [];
let message = "", hint = "", actionForState = null;

class Hold {
  constructor(ms) {
    this.ms = ms;
    this.reset();
  }

  reset() {
    this.since = null;
    this.progress = 0;
  }

  update(ok, now) {
    if (!ok) {
      this.reset();
      return false;
    }
    this.since ??= now;
    this.progress = Math.min(1, (now - this.since) / this.ms);
    return this.progress === 1;
  }
}

const poseHold = new Hold(1000);
const registerHold = new Hold(1000);
const answerHold = new Hold(700);

// ============================================================
// 描画
// ============================================================

function text(label, x, y, size, color = INK, maxWidth) {
  if (!label) return;
  ctx.font = `${size}px "Hiragino Maru Gothic ProN", "Hiragino Sans", sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (maxWidth) ctx.fillText(label, x, y, maxWidth);
  else ctx.fillText(label, x, y);
}

function shape([x, y, r, b], fill, stroke = null, width = 3, radius = 20) {
  const rad = Math.max(0, Math.min(radius, (r - x) / 2, (b - y) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(r, y, r, b, rad);
  ctx.arcTo(r, b, x, b, rad);
  ctx.arcTo(x, b, x, y, rad);
  ctx.arcTo(x, y, r, y, rad);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function button(rect, label, fn, size = 25) {
  const [x, y, r, b] = rect;
  shape(rect, BUTTON, INK);
  text(label, (x + r) / 2, (y + b) / 2, size, INK, r - x - 24);
  actionForState = { rect, label, fn };
}

function gauge([x, y, r, b], progress) {
  const radius = (b - y) / 2;
  shape([x, y, r, b], "#bcdabb", null, 0, radius);
  if (progress > 0) {
    shape([x, y, x + (r - x) * progress, b], GREEN, null, 0, radius);
  }
}

// Mac版の people() と同じ座標・色で二人を描く。
function people(cx, bottom, scale = 1) {
  const X = x => Math.round(cx + x * scale);
  const Y = y => Math.round(bottom + y * scale);

  const paths = [
    [[78, -115], [55, -123], [30, -160], [5, -213]],
    [[69, -91], [42, -108], [18, -148], [0, -204]],
    [[69, -91], [65, -30], [69, 0], [139, 0], [145, -89], [130, -116]],
    [[137, -108], [159, -87], [166, -59]]
  ];

  function ellipse(x1, y1, x2, y2, fill, stroke, start = 0, end = Math.PI * 2) {
    const l = X(x1), r = X(x2), t = Y(y1), b = Y(y2);
    ctx.beginPath();
    ctx.ellipse((l + r) / 2, (t + b) / 2, (r - l) / 2, (b - t) / 2,
      0, start, end);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.lineWidth = stroke;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.lineJoin = "round";
  for (const side of [-1, 1]) {
    const hx = 104 * side;
    ellipse(hx - 34, -181, hx + 34, -113, CARD, 3);

    for (const ex of [-11, 11]) {
      ellipse(hx + ex - 2, -154, hx + ex + 2, -150, INK, 0);
    }

    ellipse(hx - 13, -149, hx + 13, -131, null, 2,
      Math.PI / 18, 17 * Math.PI / 18);

    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    for (const path of paths) {
      ctx.beginPath();
      path.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(X(side * x), Y(y));
        else ctx.lineTo(X(side * x), Y(y));
      });
      ctx.stroke();
    }
  }
  ctx.restore();
}

function instructionCard() {
  shape([12, 324, 588, 557], PALE, GOLD, 10, 28);

  const pieces = [["記号", "きごう"], ["を", ""], ["両手", "りょうて"], ["で", ""]];
  ctx.font = '69px "Hiragino Maru Gothic ProN", "Hiragino Sans", sans-serif';
  const widths = pieces.map(([word]) => ctx.measureText(word).width);
  let x = 300 - widths.reduce((a, b) => a + b, 0) / 2;

  pieces.forEach(([word, ruby], i) => {
    const middle = x + widths[i] / 2;
    text(word, middle, 413, 69);
    text(ruby, middle, 363, 21, SUB);
    x += widths[i];
  });

  text("かくしてね！", 300, 507, 69);
}

function fitPhoto(photo, [x, y, r, b]) {
  const scale = Math.min((r - x) / photo.width, (b - y) / photo.height);
  const w = photo.width * scale, h = photo.height * scale;
  ctx.drawImage(photo, (x + r - w) / 2, (y + b - h) / 2, w, h);
}

function render(now = performance.now()) {
  actionForState = null;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  if (stream && hasFrame && state !== "FINISH" && state !== "ZOOM") {
    ctx.drawImage(panel, LEFT, 0);
  }

  if (state === "START") {
    text("色をタッチしよう！", 300, 88, 43);
    shape([35, 145, 565, 248], CARD, INK);
    text("かたより 上で 手をあわせて", 300, 179, 28);
    text("1びょう キープ！", 300, 220, 25, GREEN);
    people(300, 521);
    text("プレイヤー①", 177, 554, 19, SUB);
    text("プレイヤー②", 423, 554, 19, SUB);
    button(START_BTN, "うまくできないときは ここをタップ", () => {
      if (busy) return;
      if (stream && model) beginCalibration();
      else startCamera();
    }, 21);
    gauge([104, 678, 496, 692], poseHold.progress);

  } else if (state === "CALIBRATE") {
    text("マーカーの じどうとうろく", 300, 83, 33);
    text(`${Object.keys(boxes).length} / 4`, 300, 169, 48, GREEN);
    text("4色のマーカーから 手をはなしてね", 300, 280, 25);
    text(message, 300, 367, 22, GREEN, 550);
    gauge([85, 444, 515, 464], registerHold.progress);
    text("そろったら ゲームが はじまるよ", 300, 530, 25);
    text("クリックや Enterキーは いりません", 300, 590, 19, SUB);

    for (const [id, [x, y, r, b]] of Object.entries(boxes)) {
      ctx.strokeStyle = COLORS[id][2];
      ctx.lineWidth = 4;
      ctx.strokeRect(LEFT + x, y, r - x, b - y);
    }

  } else if (["PLAY", "CORRECT", "NEXT"].includes(state)) {
    text(`${number} / 6 もん`, 300, 35, 24, SUB);
    shape([36, 65, 564, 245], CARD, INK);
    const double = targets.length === 2;

    targets.forEach((id, i) => {
      const [name, kana, color] = COLORS[id];
      const x = double ? [178, 422][i] : 300;
      text(kana, x, 105, 22, SUB);
      text(name, x, 179, double ? 68 : 88, color);
    });

    if (double) text("と", 300, 179, 30);

    if (state === "PLAY") {
      text(double ? "ふたりで ひとり1まいずつ" : "プレイヤー①に つたえよう",
        300, 284, double ? 29 : 27);
      instructionCard();
      text(hint, 300, 588, 20, SUB);
      gauge([92, 623, 508, 642], answerHold.progress);
    } else {
      text("せいかい！", 300, 377, 62, GREEN);
      text("できたね！", 300, 457, 32, GREEN);
      confetti(ctx, LEFT, 1, 1, (now - correctSince) / 1000);

      if (state === "NEXT") {
        button(NEXT_BTN, "タップして 次のゲームへ！", () => { state = "SWAP"; });
      }
    }

  } else if (state === "SWAP") {
    text("こうたい！", 300, 112, 54);
    text("プレイヤー①と②を こうたいしてね", 300, 210, 26);
    people(300, 502, 0.95);
    button(SWAP_BTN, "つぎのゲームを はじめる", () => question(4));

  } else if (state === "FINISH") {
    text("全問正解！", 600, 39, 49, GREEN);
    shots.forEach((shot, i) => {
      const rect = PHOTO_BOXES[i];
      text(`${shot.number}もんめ`, (rect[0] + rect[2]) / 2, 84, 20, SUB);
      fitPhoto(shot.photo, rect);
    });
    text("しゃしんを タップすると 大きくなるよ", 600, 605, 22);
    button(FINISH_BTN, "せんせいに ほうこくする", backToStart, 28);

  } else if (state === "ZOOM" && selected) {
    fitPhoto(selected.photo, [0, 0, W, H]);
  }

  action.hidden = !actionForState;
  if (actionForState) {
    const [x, y, r, b] = actionForState.rect;
    action.style.left = `${x / W * 100}%`;
    action.style.top = `${y / H * 100}%`;
    action.style.width = `${(r - x) / W * 100}%`;
    action.style.height = `${(b - y) / H * 100}%`;
    action.setAttribute("aria-label", actionForState.label);
  }

  $("reset").hidden = !stream || !["CALIBRATE", "PLAY"].includes(state);
  $("switch-camera").hidden = !stream || busy;
  $("stop").hidden = !stream;
  save.hidden = state !== "ZOOM";
}

function backToStart() {
  state = "START";
  poseHold.reset();
  selected = null;
  shots = [];
  save.removeAttribute("href");
  if (stream && model) {
    status.textContent = "ふたりで肩より上に手をあげて、1秒キープ！";
  }
}

action.addEventListener("click", () => {
  actionForState?.fn();
  render();
});

canvas.addEventListener("click", event => {
  if (state === "ZOOM") {
    state = "FINISH";
    selected = null;
    save.removeAttribute("href");
    render();
    return;
  }

  if (state !== "FINISH") return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * W / rect.width;
  const y = (event.clientY - rect.top) * H / rect.height;
  const i = PHOTO_BOXES.findIndex(([l, t, r, b]) =>
    x >= l && x <= r && y >= t && y <= b);

  if (i < 0 || !shots[i]) return;
  selected = shots[i];
  save.href = selected.photo.toDataURL("image/png");
  save.download = `question_${selected.number}.png`;
  state = "ZOOM";
  render();
});

// ============================================================
// カメラ映像と姿勢判定
// ============================================================

// 右パネルと同じ縦横比で中央を切り抜く。黒帯は入れない。
function cameraFrame() {
  const sw = video.videoWidth, sh = video.videoHeight;
  if (!sw || !sh) return false;

  const cw = Math.max(1, Math.min(sw, Math.round(sh * LEFT / H)));
  const ch = Math.max(1, Math.min(sh, Math.round(sw * H / LEFT)));

  if (view.width !== cw || view.height !== ch) {
    view.width = cw;
    view.height = ch;
  }

  const vc = view.getContext("2d");
  vc.save();
  if (mirror) {
    vc.translate(cw, 0);
    vc.scale(-1, 1);
  }

  vc.drawImage(video, Math.floor((sw - cw) / 2), Math.floor((sh - ch) / 2),
    cw, ch, 0, 0, cw, ch);
  vc.restore();

  pc.drawImage(view, 0, 0, LEFT, H);
  return true;
}

function players() {
  const poses = model.detect(view).landmarks ?? [];

  return poses.flatMap(pose => {
    function point(i, threshold) {
      const p = pose[i];
      if (!p || !(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1)) return null;
      if (p.visibility != null && p.visibility < threshold) return null;
      if (p.presence != null && p.presence < threshold) return null;
      return [p.x * LEFT, p.y * H];
    }

    const a = point(11, .30), b = point(12, .30);
    if (!a || !b) return [];

    const hands = [];
    for (const [w, e, fingers] of [[15, 13, [17, 19, 21]], [16, 14, [18, 20, 22]]]) {
      const wrist = point(w, .25);
      const pts = fingers.map(i => point(i, .25)).filter(Boolean);
      if (wrist) hands.push([...pts, wrist]);
      else if (pts.length >= 2 && point(e, .25)) hands.push(pts);
    }

    return [{ center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], hands }];
  }).sort((a, b) => a.center[0] - b.center[0]);
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const distinct = p => p.length === 2 && distance(p[0].center, p[1].center) >= 55;

function highFive(p) {
  if (!distinct(p)) return false;
  const [l, r] = p;
  const gap = r.center[0] - l.center[0];
  const rise = Math.max(18, .08 * gap);

  const raised = player => player.hands.flat().filter(([x, y]) =>
    x >= l.center[0] + .15 * gap && x <= r.center[0] - .15 * gap &&
    y <= player.center[1] - rise);

  const right = raised(r);
  return raised(l).some(a => right.some(b => distance(a, b) <= 30));
}

function handDistance(hand, [x, y, r, b]) {
  const d = (a, c) => Math.hypot(Math.max(x - a, 0, a - r), Math.max(y - c, 0, c - b));
  let best = Math.min(...hand.map(([a, c]) => d(a, c)));
  const [wx, wy] = hand[hand.length - 1];

  for (const [a, c] of hand.slice(0, -1)) {
    for (const t of [.25, .5, .75]) {
      best = Math.min(best, d(a + t * (wx - a), c + t * (wy - c)));
    }
  }
  return best;
}

function candidates(p, id) {
  const rect = boxes[id];
  const [x, y, r, b] = rect;
  const margin = Math.max(18, Math.min(32, .3 * Math.min(r - x, b - y)));

  return p.flatMap((player, i) => player.hands.some(hand => {
    const d = handDistance(hand, rect);
    return d <= margin &&
      !IDS.some(other => other !== id && handDistance(hand, boxes[other]) <= d);
  }) ? [i] : []);
}

// ============================================================
// OpenCV.js とマーカーの自動登録
// ============================================================

function loadCV() {
  if (cvPromise) return cvPromise;

  cvPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;

    function fail(message) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      script.remove();
      reject(new Error(message));
    }

    function done(lib) {
      if (settled || typeof lib?.Mat !== "function") return;
      settled = true;
      clearTimeout(timeout);
      resolve(lib);
    }

    const timeout = setTimeout(
      () => fail("OpenCV.jsの読み込みがタイムアウトしました"), 45000);

    window.Module = {
      onRuntimeInitialized() {
        done(this);
        done(window.cv);
      }
    };

    script.async = true;
    script.src = "https://docs.opencv.org/4.10.0/opencv.js";
    script.onerror = () => fail("OpenCV.jsを読み込めませんでした");

    script.onload = () => {
      const lib = window.cv;
      if (typeof lib?.then === "function") {
        lib.then(done, () => fail("OpenCV.jsを初期化できませんでした"));
      } else if (typeof lib?.Mat === "function") {
        done(lib);
      } else if (lib) {
        const previous = lib.onRuntimeInitialized;
        lib.onRuntimeInitialized = function () {
          previous?.call(this);
          done(lib);
        };
      }
    };

    document.head.append(script);
  }).catch(error => {
    cvPromise = null;
    throw error;
  });

  return cvPromise;
}

function overlap(a, b) {
  const [x, y, r, s] = a, [p, q, u, v] = b;
  const area = Math.max(0, Math.min(r, u) - Math.max(x, p)) *
    Math.max(0, Math.min(s, v) - Math.max(y, q));

  return area / Math.max(1, Math.min((r - x) * (s - y), (u - p) * (v - q)));
}

function percentile(hist, count, p) {
  const pos = (count - 1) * p;
  const l = Math.floor(pos), r = Math.ceil(pos);
  let sum = 0, low = null;

  for (let i = 0; i < hist.length; i++) {
    sum += hist[i];
    if (low === null && sum > l) low = i;
    if (sum > r) return low + (i - low) * (pos - l);
  }

  return 0;
}

function isColor(id, h, s, v) {
  if (s < 45 || v < 42) return false;
  if (id === "red") return h <= 14 || h >= 160;
  if (id === "yellow") return h >= 15 && h <= 42;
  if (id === "green") return h >= 36 && h <= 94;
  return h >= 87 && h <= 145;
}

function findMarkers(gray, hsv) {
  const g = gray.data, c = hsv.data;
  const options = Object.fromEntries(IDS.map(id => [id, []]));
  const dark = new cv.Mat(H, LEFT, cv.CV_8UC1);
  const closed = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  const marks = dark.data;

  try {
    for (const threshold of [65, 90, 115]) {
      for (let i = 0; i < g.length; i++) {
        marks[i] = g[i] <= threshold && c[3 * i + 1] <= 135 ? 255 : 0;
      }

      cv.morphologyEx(dark, closed, cv.MORPH_CLOSE, kernel);
      const contours = new cv.MatVector(), hierarchy = new cv.Mat();

      try {
        cv.findContours(closed, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

        for (let j = 0; j < contours.size(); j++) {
          const contour = contours.get(j);
          let rect, area;
          try {
            rect = cv.boundingRect(contour);
            area = cv.contourArea(contour);
          } finally {
            contour.delete();
          }

          const { x, y, width: w, height: h } = rect;
          const count = w * h;
          if (Math.min(w, h) < 15 || w / h < .65 || w / h > 1.55 ||
              count > .10 * LEFT * H || area < .60 * count) continue;

          const hist = new Uint32Array(256);
          for (let yy = y; yy < y + h; yy++) {
            for (let xx = x; xx < x + w; xx++) hist[g[yy * LEFT + xx]]++;
          }

          const low = percentile(hist, count, .20);
          const high = percentile(hist, count, .88);
          if (high - low < 42) continue;

          const mid = (low + high) / 2;
          const bx = Math.max(2, Math.round(w * .12));
          const by = Math.max(2, Math.round(h * .12));
          let light = 0, top = 0, bottom = 0, left = 0, right = 0;

          for (let yy = 0; yy < h; yy++) {
            for (let xx = 0; xx < w; xx++) {
              const i = (y + yy) * LEFT + x + xx;
              if (g[i] >= mid + 8 && c[3 * i + 1] <= 115) light++;
              if (g[i] <= mid - 8) {
                if (yy < by) top++;
                if (yy >= h - by) bottom++;
                if (xx < bx) left++;
                if (xx >= w - bx) right++;
              }
            }
          }

          const border = Math.min(top / (by * w), bottom / (by * w),
            left / (bx * h), right / (bx * h));
          if (light / count < .10 || light / count > .65 || border < .55) continue;

          const dx = Math.max(3, Math.round(w * .32));
          const dy = Math.max(3, Math.round(h * .32));
          const gx = Math.max(1, Math.floor(w / 15));
          const gy = Math.max(1, Math.floor(h / 15));
          if (x < dx || y < dy || x + w + dx > LEFT || y + h + dy > H) continue;

          const a = Math.floor(w / 5), b = Math.floor(h / 5);
          const strips = [
            [x + a, y - dy, x + w - a, y - gy],
            [x + a, y + h + gy, x + w - a, y + h + dy],
            [x - dx, y + b, x - gx, y + h - b],
            [x + w + gx, y + b, x + w + dx, y + h - b]
          ];

          const votes = [];
          for (const id of IDS) {
            const shares = strips.map(([l, t, r, b]) => {
              let n = 0;
              for (let yy = t; yy < b; yy++) {
                for (let xx = l; xx < r; xx++) {
                  const i = 3 * (yy * LEFT + xx);
                  if (isColor(id, c[i], c[i + 1], c[i + 2])) n++;
                }
              }
              return n / ((r - l) * (b - t));
            });

            const avg = shares.reduce((a, b) => a + b, 0) / 4;
            if (Math.min(...shares) >= .40 && avg >= .60) votes.push([avg, id]);
          }

          votes.sort((a, b) => b[0] - a[0]);
          if (!votes.length || (votes.length > 1 && votes[0][0] - votes[1][0] < .12)) continue;

          const [score, id] = votes[0];
          options[id].push([score, [x, y, x + w, y + h]]);
        }
      } finally {
        contours.delete();
        hierarchy.delete();
      }
    }
  } finally {
    dark.delete();
    closed.delete();
    kernel.delete();
  }

  const found = {};

  for (const id of IDS) {
    const unique = [];
    for (const [, rect] of options[id].sort((a, b) => b[0] - a[0])) {
      if (!unique.some(other => overlap(rect, other) >= .65)) unique.push(rect);
    }
    if (unique.length === 1) found[id] = unique[0];
  }

  return Object.fromEntries(Object.entries(found).filter(([id, rect]) =>
    !Object.entries(found).some(([key, other]) => key !== id && overlap(rect, other) >= .65)));
}

function withGray(includeHSV, fn) {
  const src = cv.matFromImageData(pc.getImageData(0, 0, LEFT, H));
  const gray = new cv.Mat(), rgb = new cv.Mat(), hsv = new cv.Mat();

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    if (includeHSV) {
      cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
      cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    }
    return fn(gray, hsv);
  } finally {
    src.delete();
    gray.delete();
    rgb.delete();
    hsv.delete();
  }
}

function patch(gray, [x, y, r, b]) {
  const roi = gray.roi(new cv.Rect(x, y, r - x, b - y));
  const small = new cv.Mat(), blur = new cv.Mat();

  try {
    cv.resize(roi, small, new cv.Size(64, 64), 0, 0, cv.INTER_AREA);
    cv.GaussianBlur(small, blur, new cv.Size(3, 3), 0);
    return new Uint8Array(blur.data);
  } finally {
    roi.delete();
    small.delete();
    blur.delete();
  }
}

function scan(now) {
  if (!cv || now - lastScan < 200) return false;
  lastScan = now;

  return withGray(true, (gray, hsv) => {
    boxes = findMarkers(gray, hsv);
    const missing = IDS.filter(id => !boxes[id]);

    if (missing.length) {
      anchor = null;
      registerHold.reset();
      message = "さがしている色：" + missing.map(id => COLORS[id][0]).join("・");
      return false;
    }

    const fresh = {};
    for (const id of IDS) {
      const pixels = patch(gray, boxes[id]);
      const hist = new Uint32Array(256);
      for (const v of pixels) hist[v]++;

      const lo = percentile(hist, pixels.length, .15);
      const hi = percentile(hist, pixels.length, .85);
      if (hi - lo < 30) {
        anchor = null;
        registerHold.reset();
        message = "手を はなして 白黒のもようを 見せてね";
        return false;
      }
      fresh[id] = { pixels, mid: (lo + hi) / 2 };
    }

    if (!anchor || IDS.some(id => {
      const old = anchor[id];
      const tol = Math.max(3, .15 * Math.min(old[2] - old[0], old[3] - old[1]));
      return boxes[id].some((v, i) => Math.abs(v - old[i]) > tol);
    })) {
      anchor = { ...boxes };
      registerHold.reset();
    }

    message = "4まい みつけたよ！ そのまま まってね";
    if (!registerHold.update(true, now)) return false;
    refs = fresh;
    return true;
  });
}

function hidden(gray, id) {
  const { pixels, mid } = refs[id];
  const current = patch(gray, boxes[id]);
  let black = 0, changed = 0;

  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] <= mid - 10) {
      black++;
      if (current[i] - pixels[i] >= 30) changed++;
    }
  }

  return black ? changed / black : 0;
}

function beginCalibration() {
  if (!stream || !model) return;

  state = "CALIBRATE";
  boxes = {};
  refs = {};
  anchor = null;
  shots = [];
  selected = null;
  save.removeAttribute("href");
  previousSingle = null;
  lastScan = -Infinity;
  poseHold.reset();
  answerHold.reset();
  registerHold.reset();
  calibrationError = "";
  status.textContent = "";
  message = cv ? "4まいを カメラに うつしてね" : "マーカー検出を よみこみ中…";

  if (!cv) {
    loadCV().then(lib => {
      cv = lib;
      if (state === "CALIBRATE") message = "4まいを カメラに うつしてね";
    }).catch(error => {
      if (state !== "CALIBRATE") return;
      calibrationError = error.message;
      message = "よみこめません。再登録で もういちど";
      status.textContent = calibrationError;
    });
  }
}

// ============================================================
// 正解音・紙吹雪・ゲーム進行
// ============================================================

function unlockAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;

  try {
    audio ??= new Audio();
    audio.resume().then(() => {
      if (audio.state === "running") {
        document.removeEventListener("click", unlockAudio, true);
      }
    }).catch(() => {});
  } catch (error) {
    console.warn("正解音を有効にできませんでした", error);
  }
}

// カメラは自動起動。音だけは画面の最初のタップで有効化する。
document.addEventListener("click", unlockAudio, true);

function playSound() {
  if (!audio || audio.state !== "running") return;
  const t = audio.currentTime;

  for (const [delay, hz] of [[0, 1046.5], [.17, 784], [.48, 1046.5], [.65, 784]]) {
    const osc = audio.createOscillator(), gain = audio.createGain();
    const start = t + delay;

    osc.frequency.value = hz;
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.linearRampToValueAtTime(.16, start + .01);
    gain.gain.exponentialRampToValueAtTime(.0001, start + .27);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(start);
    osc.stop(start + .28);
  }
}

function confetti(g, offset, sx, sy, elapsed) {
  g.save();
  g.translate(offset, 0);
  g.scale(sx, sy);
  g.beginPath();
  g.rect(0, 0, LEFT, H);
  g.clip();

  for (const [x0, y0, speed, size, color] of bits) {
    const x = ((x0 + 15 * Math.sin(elapsed * 2 + y0)) % LEFT + LEFT) % LEFT;
    const y = (y0 + speed * elapsed) % (H + 30) - 15;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + size, y + 2);
    g.lineTo(x + size - 2, y + size);
    g.lineTo(x - 2, y + size - 2);
    g.closePath();
    g.fill();
  }

  g.restore();
}

const choose = array => array[Math.floor(Math.random() * array.length)];

function question(n) {
  number = n;

  if (n === 3 || n === 6) {
    const a = choose(IDS);
    targets = [a, choose(IDS.filter(id => id !== a))];
  } else {
    previousSingle = choose(IDS.filter(id => id !== previousSingle));
    targets = [previousSingle];
  }

  answerHold.reset();
  hint = "";
  state = "PLAY";
}

function correct(now) {
  state = "CORRECT";
  correctSince = now;
  bits = Array.from({ length: 85 }, () => [
    Math.random() * LEFT, Math.random() * H, 100 + Math.random() * 130,
    7 + Math.random() * 8,
    choose(["#ff6487", GOLD, "#46bfeb", "#6bcd69", "#b17ce5", "#ff934a"])
  ]);

  playSound();

  if (number === 3 || number === 6) {
    const photo = surface(view.width, view.height);
    const g = photo.getContext("2d");
    g.drawImage(view, 0, 0);
    confetti(g, 0, photo.width / LEFT, photo.height / H, 0);
    shots.push({ number, photo });
  }
}

function evaluate(now) {
  if (state === "START") {
    if (poseHold.update(highFive(players()), now)) beginCalibration();
  } else if (state === "CALIBRATE") {
    if (!calibrationError && scan(now)) question(1);
  } else if (state === "PLAY") {
    const p = players();
    const covered = withGray(false, gray => targets.every(id => hidden(gray, id) >= .50));
    const ids = targets.map(id => candidates(p, id));
    const two = distinct(p);
    const handsOK = targets.length === 1 ? ids[0].length > 0 :
      two && ids[0].some(a => ids[1].some(b => a !== b));

    if (targets.length === 2) {
      hint = !two ? "ふたりが うつるように ならんでね" :
        !handsOK ? "ひとり 1まいずつ おおってね" :
        !covered ? "白黒のもようを おおってね" : "そのまま キープ！";
    }

    if (answerHold.update(covered && handsOK, now)) correct(now);
  }
}

function loop(now) {
  if (!stream) return;

  try {
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime &&
        state !== "FINISH" && state !== "ZOOM" && cameraFrame()) {
      lastVideoTime = video.currentTime;
      hasFrame = true;

      // 映像は先に表示し、判定はモデルが準備できてから行う。
      if (model && !busy) evaluate(now);
    }

    if (state === "CORRECT" && now - correctSince >= 2500) {
      if (number === 6) state = "FINISH";
      else if (number === 3) state = "NEXT";
      else question(number + 1);
    }

    render(now);
    raf = requestAnimationFrame(loop);
  } catch (error) {
    console.error(error);
    stopCamera(`ゲーム処理でエラーが起きました：${error.message}。左のボタンで再試行できます。`);
  }
}

// ============================================================
// カメラの自動起動
// ============================================================

let posePromise = null;

function loadPose() {
  if (!posePromise) {
    posePromise = (async () => {
      const base = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
      const { FilesetResolver, PoseLandmarker } = await import(`${base}/vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${base}/wasm`);

      return PoseLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: new URL("./pose_landmarker_lite.task", import.meta.url).href,
          delegate: "CPU"
        },
        runningMode: "IMAGE",
        numPoses: 2,
        minPoseDetectionConfidence: .35,
        minPosePresenceConfidence: .35
      });
    })().catch(error => {
      posePromise = null;
      throw error;
    });
  }

  return posePromise;
}

async function startCamera() {
  if (busy || stream) return;
  busy = true;
  const attempt = ++generation;
  let pending = null;

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("SafariでHTTPSの公開URLを開いてください");
    }

    status.textContent = "カメラを起動しています。確認が出たら「許可」を押してください。";

    pending = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 640 },
        height: { ideal: 480 }
      }
    });

    if (attempt !== generation) {
      pending.getTracks().forEach(track => track.stop());
      return;
    }

    const track = pending.getVideoTracks()[0];
    mirror = (track.getSettings().facingMode || facing) === "user";

    video.muted = true;
    video.srcObject = pending;
    stream = pending;
    pending = null;
    hasFrame = false;
    lastVideoTime = -1;
    poseHold.reset();

    track.addEventListener("ended", () => {
      if (attempt === generation) {
        stopCamera("カメラが停止しました。左のボタンで再試行できます。");
      }
    });

    await video.play();
    if (attempt !== generation) return;

    // モデル取得を待たずに、右側のカメラ映像を表示する。
    raf = requestAnimationFrame(loop);

    if (!model) {
      status.textContent = "カメラは起動しました。姿勢推定モデルを読み込み中…";
      const loadedModel = await loadPose();
      if (attempt !== generation) return;
      model = loadedModel;
    }

    status.textContent = "ふたりで肩より上に手をあげて、1秒キープ！";
  } catch (error) {
    pending?.getTracks().forEach(track => track.stop());
    if (attempt !== generation) return;
    console.error(error);

    const label = error.name === "NotAllowedError"
      ? "カメラを開始できませんでした。Safariのサイト設定でカメラを許可し、左のボタンで再試行してください。"
      : `起動できませんでした：${error.message}。左のボタンで再試行できます。`;

    stopCamera(label);
  } finally {
    if (attempt === generation) {
      busy = false;
      render();
    }
  }
}

function stopCamera(label = "カメラを停止しました。再開するには左のボタンを押してください。") {
  generation++;
  busy = false;
  cancelAnimationFrame(raf);
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  hasFrame = false;
  lastVideoTime = -1;
  backToStart();
  status.textContent = label;
  render();
}

$("stop").addEventListener("click", () => stopCamera());
$("reset").addEventListener("click", beginCalibration);

$("switch-camera").addEventListener("click", () => {
  if (busy) return;
  stopCamera();
  facing = facing === "user" ? "environment" : "user";
  startCamera();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  poseHold.reset();
  answerHold.reset();
  registerHold.reset();
  anchor = null;
});

window.addEventListener("pagehide", () => stopCamera());
window.addEventListener("pageshow", event => {
  if (event.persisted) startCamera();
});

// 左側を先に描き、ページを開いた時点でカメラを起動する。
render();
startCamera();
