import { getStorageKeyForUser, scheduleCloudSave } from './firebase.js';

export const drawCanvas = document.getElementById('draw-canvas');
const ctx = drawCanvas.getContext('2d');
const hueSlider = document.getElementById('hue-slider');
const satSlider = document.getElementById('sat-slider');
const valSlider = document.getElementById('val-slider');
const colorPreview = document.getElementById('color-preview');
const brushSizeSlider = document.getElementById('brush-size');
const sizeVal = document.getElementById('size-val');

const NUM_SLOTS = 4;
const QUICK_PALETTE = ['#ff4757', '#ffa502', '#2ed573', '#1e90ff', '#a55eea', '#ffffff', '#1e272e'];

let savedBalls = [null, null, null, null];
let currentSlot = 0;
let currentTool = 'brush';
let currentColor = '#ff0000';
let brushSize = 9;
let isDrawing = false;

export function getSavedBalls() {
  return savedBalls;
}

export function setSavedBalls(newBalls, activeIndex = 0) {
  savedBalls = Array.isArray(newBalls) && newBalls.length === NUM_SLOTS
    ? newBalls.map(b => b || null)
    : [null, null, null, null];
  loadSlot(activeIndex, false);
}

function clearCanvasWhite() {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, drawCanvas.width, drawCanvas.height);
}

function hsvToHex(h, s, v) {
  s /= 100; v /= 100;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; b = 0; }
  else if (h < 120) { r = x; g = c; b = 0; }
  else if (h < 180) { r = 0; g = c; b = x; }
  else if (h < 240) { r = 0; g = x; b = c; }
  else if (h < 300) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }
  const toHex = n => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function updateColorFromHSV() {
  const h = parseInt(hueSlider.value, 10);
  const s = parseInt(satSlider.value, 10);
  const v = parseInt(valSlider.value, 10);
  currentColor = hsvToHex(h, s, v);
  colorPreview.style.background = currentColor;
  satSlider.style.background = `linear-gradient(to right, ${hsvToHex(h, 0, v)}, ${hsvToHex(h, 100, v)})`;
  valSlider.style.background = `linear-gradient(to right, #000000, ${hsvToHex(h, s, 100)})`;
}

function getCompactSlotDataUrl() {
  const tmp = document.createElement('canvas');
  tmp.width = 160;
  tmp.height = 160;
  tmp.getContext('2d').drawImage(drawCanvas, 0, 0, 160, 160);
  return tmp.toDataURL('image/png');
}

function createDefaultBallDataUrl() {
  const off = document.createElement('canvas');
  off.width = 240;
  off.height = 240;
  const octx = off.getContext('2d');
  octx.fillStyle = '#ff4757';
  octx.fillRect(0, 0, 240, 240);
  octx.fillStyle = '#ffffff';
  octx.beginPath(); octx.arc(85, 100, 18, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(155, 100, 18, 0, Math.PI * 2); octx.fill();
  octx.fillStyle = '#000000';
  octx.beginPath(); octx.arc(88, 100, 8, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(152, 100, 8, 0, Math.PI * 2); octx.fill();

  const tmp = document.createElement('canvas');
  tmp.width = 160;
  tmp.height = 160;
  tmp.getContext('2d').drawImage(off, 0, 0, 160, 160);
  return tmp.toDataURL('image/png');
}

export function saveCurrentSlot(syncCloud = true) {
  savedBalls[currentSlot] = getCompactSlotDataUrl();
  try {
    localStorage.setItem(getStorageKeyForUser(), JSON.stringify(savedBalls));
  } catch (_) {}
  renderSlotsUI();
  if (syncCloud) scheduleCloudSave();
}

export function loadSlot(index, syncCloud = true) {
  currentSlot = index;
  if (savedBalls[index]) {
    const img = new Image();
    img.onload = () => {
      clearCanvasWhite();
      ctx.drawImage(img, 0, 0, drawCanvas.width, drawCanvas.height);
    };
    img.src = savedBalls[index];
  } else {
    clearCanvasWhite();
    saveCurrentSlot(syncCloud);
  }
  renderSlotsUI();
}

export function renderSlotsUI() {
  const row = document.getElementById('slots-row');
  row.innerHTML = '';
  for (let i = 0; i < NUM_SLOTS; i++) {
    const btn = document.createElement('button');
    btn.className = 'slot-btn' + (i === currentSlot ? ' selected-slot' : '');
    if (savedBalls[i]) {
      const img = document.createElement('img');
      img.src = savedBalls[i];
      btn.appendChild(img);
    } else {
      btn.textContent = '+';
    }
    btn.onclick = () => loadSlot(i);
    row.appendChild(btn);
  }
}

export function initSlotsForCurrentContext() {
  const key = getStorageKeyForUser();
  const stored = localStorage.getItem(key);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length === NUM_SLOTS) {
        savedBalls = parsed;
        loadSlot(0, false);
        return;
      }
    } catch (_) {}
  }

  savedBalls = [createDefaultBallDataUrl(), null, null, null];
  try {
    localStorage.setItem(key, JSON.stringify(savedBalls));
  } catch (_) {}
  loadSlot(0, false);
}

export function initEditor() {
  const quickContainer = document.getElementById('quick-colors');
  QUICK_PALETTE.forEach(hex => {
    const dot = document.createElement('div');
    dot.className = 'q-color';
    dot.style.background = hex;
    dot.onclick = () => {
      currentColor = hex;
      colorPreview.style.background = hex;
      setTool('brush');
    };
    quickContainer.appendChild(dot);
  });

  hueSlider.addEventListener('input', updateColorFromHSV);
  satSlider.addEventListener('input', updateColorFromHSV);
  valSlider.addEventListener('input', updateColorFromHSV);
  brushSizeSlider.addEventListener('input', () => {
    brushSize = parseInt(brushSizeSlider.value, 10);
    sizeVal.textContent = brushSize;
  });

  const toolButtons = {
    brush: document.getElementById('tool-brush'),
    eraser: document.getElementById('tool-eraser'),
    fill: document.getElementById('tool-fill')
  };

  function setTool(tool) {
    currentTool = tool;
    Object.keys(toolButtons).forEach(k => toolButtons[k].classList.toggle('active-tool', k === tool));
  }

  toolButtons.brush.onclick = () => setTool('brush');
  toolButtons.eraser.onclick = () => setTool('eraser');
  toolButtons.fill.onclick = () => {
    ctx.fillStyle = currentColor;
    ctx.fillRect(0, 0, drawCanvas.width, drawCanvas.height);
    saveCurrentSlot();
  };
  document.getElementById('tool-clear').onclick = () => {
    clearCanvasWhite();
    saveCurrentSlot();
  };

  const imgInput = document.getElementById('img-input');
  document.getElementById('tool-import').onclick = () => imgInput.click();
  imgInput.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        clearCanvasWhite();
        ctx.drawImage(img, 0, 0, drawCanvas.width, drawCanvas.height);
        saveCurrentSlot();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  function getCanvasPos(e) {
    const rect = drawCanvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: (clientX - rect.left) * (drawCanvas.width / rect.width),
      y: (clientY - rect.top) * (drawCanvas.height / rect.height)
    };
  }

  function startDraw(e) {
    isDrawing = true;
    const pos = getCanvasPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    drawMove(e);
  }

  function drawMove(e) {
    if (!isDrawing) return;
    e.preventDefault();
    const pos = getCanvasPos(e);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.strokeStyle = currentTool === 'eraser' ? '#ffffff' : currentColor;
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  }

  function endDraw() {
    if (isDrawing) {
      isDrawing = false;
      saveCurrentSlot();
    }
  }

  drawCanvas.addEventListener('mousedown', startDraw);
  drawCanvas.addEventListener('mousemove', drawMove);
  window.addEventListener('mouseup', endDraw);
  drawCanvas.addEventListener('touchstart', startDraw, { passive: false });
  drawCanvas.addEventListener('touchmove', drawMove, { passive: false });
  window.addEventListener('touchend', endDraw);
  window.addEventListener('pagehide', () => saveCurrentSlot(false));

  updateColorFromHSV();
  initSlotsForCurrentContext();
}

export function drawPlayerWeapon(targetCtx, entity, {
  isEnemy = false,
  glowOnDash = true,
  shadowBlur = 12
} = {}) {
  const r = entity.r || 16;
  const startR = r * 0.7;
  const len = entity.stickLen ?? (r * 2.35);
  const width = entity.stickWidth ?? Math.max(9, r * 0.3);
  const endR = startR + len;

  targetCtx.save();
  targetCtx.translate(entity.x, entity.y);
  targetCtx.rotate(entity.stickAngle || 0);

  if (glowOnDash && entity.dashBoostTimer > 0) {
    targetCtx.shadowColor = '#ffdd59';
    targetCtx.shadowBlur = shadowBlur;
  }

  // Hoja / mango unificado
  targetCtx.fillStyle = isEnemy ? '#6d4c41' : '#8e5a2b';
  targetCtx.strokeStyle = isEnemy ? '#261612' : '#3d230d';
  targetCtx.lineWidth = 2.5;
  targetCtx.beginPath();
  targetCtx.roundRect(startR, -width / 2, len, width, 5);
  targetCtx.fill();
  targetCtx.stroke();

  // Guardia idéntica para jugadores/aliados
  if (!isEnemy) {
    targetCtx.fillStyle = '#ffdd59';
    targetCtx.fillRect(startR + 6, -width * 0.65, 5, width * 1.3);
  }

  // Punta idéntica
  targetCtx.fillStyle = isEnemy
    ? '#ff6b81'
    : (entity.dashBoostTimer > 0 ? '#ffdd59' : '#dfe4ea');
  targetCtx.fillRect(endR - 12, -width / 2, 12, width);

  targetCtx.restore();
}
