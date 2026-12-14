import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithRedirect,
  signInWithPopup,
  signOut,
  getRedirectResult,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  runTransaction,
  setDoc,
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* =========================================================
   0. CONFIGURACIÓN FIREBASE DEL PROYECTO BOLA-DE-PELEA
   ========================================================= */
const firebaseConfig = {
  apiKey: "AIzaSyAFEQ3gjphCyHnP3WDMVFX7-DozUeYm97U",
  authDomain: "bola-de-pelea.firebaseapp.com",
  projectId: "bola-de-pelea",
  storageBucket: "bola-de-pelea.firebasestorage.app",
  messagingSenderId: "286957245182",
  appId: "1:286957245182:web:f48610c2cd180896650baf",
  measurementId: "G-V349VT12QX"
};

let auth = null;
let db = null;
let firebaseReady = false;
let currentUser = null;
let isGuestSession = false;
let hasPermanentNick = false;
let playerNickname = 'INVITADO';
let rivalNickname = 'IA RIVAL';
let cloudSaveTimeout = null;
let isSwitchingAccount = false;

const authModal = document.getElementById('auth-modal');
const authStepLogin = document.getElementById('auth-step-login');
const authStepNick = document.getElementById('auth-step-nick');
const authMsg = document.getElementById('auth-msg');
const accountNameDisplay = document.getElementById('account-name-display');
const menuPlayerTag = document.getElementById('menu-player-tag');
const autosaveStatus = document.getElementById('autosave-status');

const NUM_SLOTS = 4;
let savedBalls = [null, null, null, null];
let currentSlot = 0;

function setAutosaveLabel(text, ok = true) {
  if (!autosaveStatus) return;
  autosaveStatus.textContent = text;
  autosaveStatus.style.color = ok ? '#a3f7c2' : '#ffdd59';
}

function getStorageKeyForUser(user = currentUser, guest = isGuestSession) {
  if (user && user.uid && !guest) {
    return `peleas_bolas_slots_${user.uid}`;
  }
  return 'peleas_bolas_slots_guest';
}

function updateAccountBadge() {
  accountNameDisplay.textContent = playerNickname;
  menuPlayerTag.textContent = `👤 ${playerNickname}`;
  document.getElementById('player-label').textContent = playerNickname;
}

try {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  firebaseReady = true;
} catch (err) {
  console.error(err);
  authMsg.textContent = 'Error iniciando Firebase.';
}

function getCharKind(ch) {
  if (/[A-ZÁÉÍÓÚÜÑ]/.test(ch)) return 'L';
  if (/[0-9]/.test(ch)) return 'D';
  return 'S';
}

function encodeFirestoreSafeId(str) {
  return Array.from(str)
    .map(ch => ch.codePointAt(0).toString(16).padStart(4, '0'))
    .join('_');
}

function validatePlayerName(raw) {
  const clean = (raw || '').trim().toUpperCase();
  const chars = Array.from(clean);
  if (chars.length < 3 || chars.length > 20) {
    return { ok: false, reason: 'Debe tener entre 3 y 20 caracteres.' };
  }

  let rawPattern = '';
  let compactPattern = '';
  let baseSequence = '';
  for (const ch of chars) {
    const kind = getCharKind(ch);
    rawPattern += kind;
    if (!compactPattern.endsWith(kind)) {
      compactPattern += kind;
    }
    if (!baseSequence.endsWith(ch)) {
      baseSequence += ch;
    }
  }

  const almostSameRaw = baseSequence
    .replace(/^[^A-Z0-9ÁÉÍÓÚÜÑ]+|[^A-Z0-9ÁÉÍÓÚÜÑ]+$/g, '')
    .replace(/[^A-Z0-9ÁÉÍÓÚÜÑ]+/g, '_');
  const almostSameKey = almostSameRaw.length >= 2 ? almostSameRaw : baseSequence;

  return {
    ok: true,
    value: clean,
    exactId: `EX_${encodeFirestoreSafeId(clean)}`,
    almostSameId: `SIM_${encodeFirestoreSafeId(almostSameKey)}`,
    patternId: `PAT_${encodeFirestoreSafeId(`${compactPattern}|${rawPattern}`)}`
  };
}

function openMainMenuAfterAuth() {
  authModal.style.display = 'none';
  document.getElementById('editor-screen').style.display = 'none';
  openModeMenu(false);
}

async function loadCloudProfile(uid) {
  if (!firebaseReady || !db) return;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      if (data.nickname) {
        playerNickname = data.nickname;
        hasPermanentNick = true;
        isGuestSession = false;
        updateAccountBadge();

        if (Array.isArray(data.balls) && data.balls.length === NUM_SLOTS) {
          savedBalls = data.balls.map(b => b || null);
          localStorage.setItem(getStorageKeyForUser({ uid }, false), JSON.stringify(savedBalls));
        } else {
          initSlotsForCurrentContext();
        }
        renderSlotsUI();
        loadSlot(currentSlot, false);
        setAutosaveLabel('💾 Nube sincronizada');
        openMainMenuAfterAuth();
        return;
      }
    }

    hasPermanentNick = false;
    playerNickname = 'SIN NOMBRE';
    updateAccountBadge();
    initSlotsForCurrentContext();
    loadSlot(0, false);
    authStepLogin.style.display = 'none';
    authStepNick.style.display = 'flex';
    authMsg.textContent = 'Cuenta conectada. Escribe tu nombre permanente.';
  } catch (err) {
    authMsg.textContent = `Error leyendo perfil: ${err.code || err.message}`;
  }
}

async function flushCloudSaveNow() {
  if (!firebaseReady || !db || !currentUser || !hasPermanentNick || isGuestSession) return;
  try {
    const compactBalls = savedBalls.map(b => b || null);
    await setDoc(doc(db, 'users', currentUser.uid), {
      nickname: playerNickname,
      balls: compactBalls,
      updatedAt: Date.now()
    }, { merge: true });
    setAutosaveLabel('💾 Guardado en nube');
  } catch (e) {
    console.error('Error guardando dibujos en la nube:', e);
    setAutosaveLabel('⚠️ Guardado local', false);
  }
}

function scheduleCloudSave() {
  setAutosaveLabel('💾 Guardando...');
  if (!firebaseReady || !db || !currentUser || !hasPermanentNick || isGuestSession) {
    setAutosaveLabel('💾 Guardado local');
    return;
  }
  clearTimeout(cloudSaveTimeout);
  cloudSaveTimeout = setTimeout(flushCloudSaveNow, 450);
}

if (firebaseReady && auth) {
  getRedirectResult(auth).catch((err) => {
    if (err && err.code) {
      authMsg.textContent = `Error al volver de Google: ${err.code}`;
    }
  });

  onAuthStateChanged(auth, async (user) => {
    const previousUid = currentUser ? currentUser.uid : null;
    currentUser = user;

    if (user) {
      if (previousUid !== user.uid) {
        hasPermanentNick = false;
        playerNickname = 'CARGANDO...';
        updateAccountBadge();
      }
      isGuestSession = false;
      isSwitchingAccount = false;
      await loadCloudProfile(user.uid);
    } else if (!isGuestSession) {
      hasPermanentNick = false;
      playerNickname = 'INVITADO';
      updateAccountBadge();
      initSlotsForCurrentContext();
      loadSlot(0, false);
      authStepLogin.style.display = 'block';
      authStepNick.style.display = 'none';
      authMsg.textContent = isSwitchingAccount ? 'Elige otra cuenta de Google.' : '';
      document.getElementById('mode-menu-modal').style.display = 'none';
      document.getElementById('editor-screen').style.display = 'none';
      document.getElementById('battle-screen').style.display = 'none';
      authModal.style.display = 'flex';
    }
  });
}

async function triggerGoogleLoginFlow() {
  if (!firebaseReady || !auth) {
    authMsg.textContent = 'Error con Firebase.';
    return;
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    authMsg.textContent = 'Abriendo ventana de Google...';
    await signInWithPopup(auth, provider);
  } catch (popupErr) {
    if (popupErr.code === 'auth/popup-blocked' || popupErr.code === 'auth/cancelled-popup-request') {
      try {
        authMsg.textContent = 'Redirigiendo a Google...';
        await signInWithRedirect(auth, provider);
      } catch (redirectErr) {
        authMsg.textContent = `No se pudo iniciar sesión: ${redirectErr.code || redirectErr.message}`;
      }
    } else {
      authMsg.textContent = `No se pudo iniciar sesión: ${popupErr.code || popupErr.message}`;
    }
  }
}

document.getElementById('google-signin-btn').onclick = triggerGoogleLoginFlow;

document.getElementById('switch-account-btn').onclick = async () => {
  saveCurrentSlot(true);
  await flushCloudSaveNow();
  cleanupPeer(true);
  isSwitchingAccount = true;
  isGuestSession = false;
  hasPermanentNick = false;
  playerNickname = 'INVITADO';
  updateAccountBadge();

  if (firebaseReady && auth && auth.currentUser) {
    try {
      await signOut(auth);
    } catch (_) {}
  }

  document.getElementById('mode-menu-modal').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  authStepLogin.style.display = 'block';
  authStepNick.style.display = 'none';
  authMsg.textContent = 'Selecciona o inicia sesión con otra cuenta de Google.';
  authModal.style.display = 'flex';
  await triggerGoogleLoginFlow();
};

document.getElementById('guest-play-btn').onclick = () => {
  isSwitchingAccount = false;
  isGuestSession = true;
  hasPermanentNick = false;
  playerNickname = 'INVITADO';
  updateAccountBadge();
  initSlotsForCurrentContext();
  loadSlot(0, false);
  setAutosaveLabel('💾 Guardado local');
  openMainMenuAfterAuth();
};

document.getElementById('account-pill').onclick = () => {
  if (currentUser && hasPermanentNick) {
    authMsg.textContent = `Tu nombre "${playerNickname}" es permanente y ya está guardado.`;
    return;
  }
  if (!currentUser) {
    isGuestSession = false;
    authMsg.textContent = '';
    authStepLogin.style.display = 'block';
    authStepNick.style.display = 'none';
    authModal.style.display = 'flex';
  }
};

document.getElementById('save-nickname-btn').onclick = async () => {
  if (hasPermanentNick) {
    authMsg.textContent = 'Tu nombre ya es permanente y no se puede cambiar.';
    return;
  }
  const inputVal = document.getElementById('nickname-input').value;
  const check = validatePlayerName(inputVal);
  if (!check.ok) {
    authMsg.textContent = check.reason;
    return;
  }
  if (!firebaseReady || !db || !currentUser) {
    authMsg.textContent = 'Inicia sesión con Google primero.';
    return;
  }

  const chosenName = check.value;
  authMsg.textContent = 'Comprobando disponibilidad y patrón...';

  try {
    await runTransaction(db, async (tx) => {
      const exactRef = doc(db, 'nicknames', check.exactId);
      const similarRef = doc(db, 'nickname_keys', check.almostSameId);
      const patternRef = doc(db, 'nickname_keys', check.patternId);
      const userRef = doc(db, 'users', currentUser.uid);

      const [exactSnap, similarSnap, patternSnap, userSnap] = await Promise.all([
        tx.get(exactRef),
        tx.get(similarRef),
        tx.get(patternRef),
        tx.get(userRef)
      ]);

      if (userSnap.exists() && userSnap.data().nickname) {
        throw new Error('ALREADY_HAS_NICK');
      }
      if (exactSnap.exists()) {
        throw new Error('NAME_TAKEN');
      }
      if (similarSnap.exists()) {
        throw new Error('SIMILAR_TAKEN');
      }
      if (patternSnap.exists()) {
        throw new Error('PATTERN_TAKEN');
      }

      const payload = { uid: currentUser.uid, nickname: chosenName, createdAt: Date.now() };
      tx.set(exactRef, payload);
      tx.set(similarRef, { ...payload, kind: 'similar' });
      tx.set(patternRef, { ...payload, kind: 'pattern' });
      tx.set(userRef, {
        nickname: chosenName,
        locked: true,
        balls: savedBalls,
        updatedAt: Date.now()
      }, { merge: true });
    });

    playerNickname = chosenName;
    hasPermanentNick = true;
    updateAccountBadge();
    setAutosaveLabel('💾 Guardado en nube');
    openMainMenuAfterAuth();
  } catch (err) {
    if (err.message === 'NAME_TAKEN') {
      authMsg.textContent = `El nombre "${chosenName}" ya está ocupado por otro jugador.`;
    } else if (err.message === 'SIMILAR_TAKEN') {
      authMsg.textContent = `Ya existe un nombre muy parecido a "${chosenName}". Prueba otro.`;
    } else if (err.message === 'PATTERN_TAKEN') {
      authMsg.textContent = `Ya existe un nombre con ese mismo patrón de caracteres.`;
    } else if (err.message === 'ALREADY_HAS_NICK') {
      await loadCloudProfile(currentUser.uid);
    } else {
      authMsg.textContent = `Error guardando nombre: ${err.code || err.message}`;
    }
  }
};

/* =========================================================
   1. EDITOR DE PELOTA, HSV, AUTOGUARDADO Y SLOTS
   ========================================================= */
const drawCanvas = document.getElementById('draw-canvas');
const ctx = drawCanvas.getContext('2d');
const hueSlider = document.getElementById('hue-slider');
const satSlider = document.getElementById('sat-slider');
const valSlider = document.getElementById('val-slider');
const colorPreview = document.getElementById('color-preview');
const brushSizeSlider = document.getElementById('brush-size');
const sizeVal = document.getElementById('size-val');

let currentTool = 'brush';
let currentColor = '#ff0000';
let brushSize = 9;
let isDrawing = false;

const QUICK_PALETTE = ['#ff4757', '#ffa502', '#2ed573', '#1e90ff', '#a55eea', '#ffffff', '#1e272e'];

function initQuickColors() {
  const container = document.getElementById('quick-colors');
  QUICK_PALETTE.forEach(hex => {
    const dot = document.createElement('div');
    dot.className = 'q-color';
    dot.style.background = hex;
    dot.onclick = () => {
      currentColor = hex;
      colorPreview.style.background = hex;
      setTool('brush');
    };
    container.appendChild(dot);
  });
}

function clearCanvasWhite() {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, drawCanvas.width, drawCanvas.height);
}

function hsvToHex(h, s, v) {
  s /= 100;
  v /= 100;
  let c = v * s;
  let x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  let m = v - c;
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
  const h = parseInt(hueSlider.value);
  const s = parseInt(satSlider.value);
  const v = parseInt(valSlider.value);
  currentColor = hsvToHex(h, s, v);
  colorPreview.style.background = currentColor;
  satSlider.style.background = `linear-gradient(to right, ${hsvToHex(h, 0, v)}, ${hsvToHex(h, 100, v)})`;
  valSlider.style.background = `linear-gradient(to right, #000000, ${hsvToHex(h, s, 100)})`;
}

hueSlider.addEventListener('input', updateColorFromHSV);
satSlider.addEventListener('input', updateColorFromHSV);
valSlider.addEventListener('input', updateColorFromHSV);
brushSizeSlider.addEventListener('input', () => {
  brushSize = parseInt(brushSizeSlider.value);
  sizeVal.textContent = brushSize;
});

const toolButtons = {
  brush: document.getElementById('tool-brush'),
  eraser: document.getElementById('tool-eraser'),
  fill: document.getElementById('tool-fill')
};

function setTool(tool) {
  currentTool = tool;
  Object.keys(toolButtons).forEach(k => {
    toolButtons[k].classList.toggle('active-tool', k === tool);
  });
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

function getCompactSlotDataUrl() {
  const tmp = document.createElement('canvas');
  tmp.width = 160;
  tmp.height = 160;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(drawCanvas, 0, 0, 160, 160);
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

function initSlotsForCurrentContext() {
  const key = getStorageKeyForUser();
  const stored = localStorage.getItem(key);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length === NUM_SLOTS) {
        savedBalls = parsed;
        renderSlotsUI();
        return;
      }
    } catch (_) {}
  }

  savedBalls = [createDefaultBallDataUrl(), null, null, null];
  localStorage.setItem(key, JSON.stringify(savedBalls));
  renderSlotsUI();
}

function saveCurrentSlot(syncCloud = true) {
  savedBalls[currentSlot] = getCompactSlotDataUrl();
  try {
    localStorage.setItem(getStorageKeyForUser(), JSON.stringify(savedBalls));
  } catch (_) {}
  renderSlotsUI();
  if (syncCloud) scheduleCloudSave();
}

function loadSlot(index, syncCloud = true) {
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

function renderSlotsUI() {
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

window.addEventListener('pagehide', () => {
  saveCurrentSlot(false);
});

initQuickColors();
updateColorFromHSV();
initSlotsForCurrentContext();
loadSlot(0, false);
updateAccountBadge();

/* =========================================================
   2. MENÚ PRINCIPAL, MODO PC, COLA FIRESTORE Y P2P RÁPIDO
   ========================================================= */
const modeMenuModal = document.getElementById('mode-menu-modal');
const mpPanel = document.getElementById('mp-panel');
const mpArrow = document.getElementById('mp-arrow');
const mpStatus = document.getElementById('mp-status');
const roomCodeInput = document.getElementById('room-code-input');
const pcModeBtn = document.getElementById('pc-mode-btn');
const pcModeLabel = document.getElementById('pc-mode-label');

const PUBLIC_MATCH_SLOTS = ['PUB1', 'PUB2', 'PUB3', 'PUB4'];
let gameMode = 'ai';
let pcControlsEnabled = localStorage.getItem('peleas_bolas_pc_mode') === '1';
let peer = null;
let conn = null;
let isHost = false;
let netSyncTimer = 0;
let matchRetryTimer = null;
let activeQueueRoomCode = null;
let mpPanelOpen = false;
let mouseAimPos = { x: 0, y: 0 };
let hasMouseAim = false;

let myRematchVoted = false;
let rivalRematchVoted = false;
let rivalLeftMatch = false;

function updatePcModeUI() {
  pcModeLabel.textContent = pcControlsEnabled ? 'ON' : 'OFF';
  pcModeBtn.classList.toggle('pc-active', pcControlsEnabled);
  try {
    localStorage.setItem('peleas_bolas_pc_mode', pcControlsEnabled ? '1' : '0');
  } catch (_) {}
}

pcModeBtn.onclick = () => {
  pcControlsEnabled = !pcControlsEnabled;
  updatePcModeUI();
};

updatePcModeUI();

function setMpStatus(msg) {
  mpStatus.textContent = msg;
}

function setMpPanelVisible(open) {
  mpPanelOpen = open;
  mpPanel.style.display = open ? 'flex' : 'none';
  mpArrow.textContent = open ? '▲' : '▼';
}

document.getElementById('toggle-mp-btn').onclick = () => {
  setMpPanelVisible(!mpPanelOpen);
};

function clearMatchRetry() {
  if (matchRetryTimer) {
    clearTimeout(matchRetryTimer);
    matchRetryTimer = null;
  }
}

async function releaseQueueEntry(codeToRemove = activeQueueRoomCode) {
  activeQueueRoomCode = null;
  if (!codeToRemove || !firebaseReady || !db || !currentUser || isGuestSession) return;
  try {
    await deleteDoc(doc(db, 'match_queue', codeToRemove));
  } catch (_) {}
}

function notifyRivalLeavingMatch() {
  if (gameMode === 'mp' && conn && conn.open) {
    try {
      conn.send({ type: 'rival_left' });
    } catch (_) {}
  }
}

function cleanupPeer(sendLeaveNotice = true) {
  if (sendLeaveNotice) {
    notifyRivalLeavingMatch();
  }
  clearMatchRetry();
  releaseQueueEntry();
  if (conn) {
    try { conn.close(); } catch (_) {}
    conn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch (_) {}
    peer = null;
  }
  isHost = false;
  myRematchVoted = false;
  rivalRematchVoted = false;
}

function openModeMenu(shouldSave = true) {
  if (shouldSave) {
    saveCurrentSlot(true);
  }
  cleanupPeer(true);
  updateAccountBadge();
  updatePcModeUI();
  setMpPanelVisible(false);
  setMpStatus('Elige crear sala, unirse o buscar partida');
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  modeMenuModal.style.display = 'flex';
}

function openBallEditor() {
  cleanupPeer(true);
  modeMenuModal.style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'flex';
}

document.getElementById('open-menu-btn').onclick = () => openModeMenu(true);
document.getElementById('customize-ball-btn').onclick = openBallEditor;

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function getCompressedSkinDataUrl() {
  const tmp = document.createElement('canvas');
  tmp.width = 80;
  tmp.height = 80;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(drawCanvas, 0, 0, 80, 80);
  return tmp.toDataURL('image/jpeg', 0.65);
}

function hostMultiplayerRoom(customCode, isQuickMatch = false) {
  cleanupPeer(false);
  const code = (customCode || generateRoomCode()).toUpperCase().replace(/[^A-Z0-9]/g, '');
  roomCodeInput.value = code;
  isHost = true;
  setMpStatus(isQuickMatch ? `Esperando rival en cola (${code})...` : `Sala ${code} creada. Esperando rival...`);

  peer = new Peer(`PBC-SALA-${code}`, {
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    }
  });

  peer.on('open', async () => {
    if (isQuickMatch && firebaseReady && db && currentUser && !isGuestSession) {
      try {
        activeQueueRoomCode = code;
        await setDoc(doc(db, 'match_queue', code), {
          code,
          hostUid: currentUser.uid,
          hostNick: playerNickname,
          status: 'waiting',
          createdAt: Date.now()
        });
      } catch (_) {}
    }
    setMpStatus(isQuickMatch ? `Buscando rival en la cola (${code})...` : `Sala ${code} lista. Comparte el código.`);
  });

  peer.on('connection', (incomingConn) => {
    clearMatchRetry();
    releaseQueueEntry(code);
    conn = incomingConn;
    setupConnectionListeners();
    setMpStatus('¡Rival encontrado! Conectando...');
  });

  peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      if (isQuickMatch) {
        joinMultiplayerRoom(code, true);
      } else {
        setMpStatus(`El código ${code} ya está en uso. Prueba otro.`);
      }
    } else {
      setMpStatus(`Error de conexión: ${err.type}`);
    }
  });
}

function joinMultiplayerRoom(targetCode, isQuickMatch = false, slotIndex = 0) {
  cleanupPeer(false);
  const code = (targetCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    setMpStatus('Escribe un código de sala para unirte.');
    return;
  }
  isHost = false;
  setMpStatus(isQuickMatch ? `Buscando partida en ${code}...` : `Uniéndose a ${code}...`);

  peer = new Peer({
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    }
  });

  peer.on('open', () => {
    conn = peer.connect(`PBC-SALA-${code}`, { reliable: true });
    setupConnectionListeners();
  });

  peer.on('error', (err) => {
    if (isQuickMatch) {
      const nextIdx = (slotIndex + 1) % PUBLIC_MATCH_SLOTS.length;
      if (nextIdx === 0) {
        hostMultiplayerRoom(PUBLIC_MATCH_SLOTS[slotIndex], true);
      } else {
        matchRetryTimer = setTimeout(() => {
          joinMultiplayerRoom(PUBLIC_MATCH_SLOTS[nextIdx], true, nextIdx);
        }, 250);
      }
    } else {
      setMpStatus(err.type === 'peer-unavailable'
        ? `No existe la sala ${code}.`
        : `Error de red: ${err.type}`);
    }
  });
}

async function findMatchInQueue() {
  cleanupPeer(false);
  if (firebaseReady && db && currentUser && !isGuestSession) {
    setMpStatus('Buscando rival en la cola...');
    try {
      const q = query(
        collection(db, 'match_queue'),
        where('status', '==', 'waiting'),
        limit(10)
      );
      const snap = await getDocs(q);
      const now = Date.now();
      const candidate = snap.docs
        .map(d => d.data())
        .find(item => item && item.code && item.hostUid !== currentUser.uid && (now - (item.createdAt || 0) < 120000));

      if (candidate) {
        try {
          await deleteDoc(doc(db, 'match_queue', candidate.code));
        } catch (_) {}
        roomCodeInput.value = candidate.code;
        joinMultiplayerRoom(candidate.code, false);
        return;
      }

      const newCode = generateRoomCode();
      hostMultiplayerRoom(newCode, true);
      return;
    } catch (_) {}
  }

  joinMultiplayerRoom(PUBLIC_MATCH_SLOTS[0], true, 0);
}

function updateRematchUI() {
  const rematchBtn = document.getElementById('rematch-btn');
  const statusEl = document.getElementById('rematch-status-text');

  if (gameMode !== 'mp') {
    rematchBtn.disabled = false;
    rematchBtn.classList.remove('voted');
    rematchBtn.textContent = '🔄 Revancha';
    statusEl.textContent = '';
    return;
  }

  if (rivalLeftMatch) {
    rematchBtn.disabled = true;
    rematchBtn.classList.remove('voted');
    rematchBtn.textContent = '🚫 Sin Revancha';
    statusEl.textContent = `${rivalNickname} salió de la partida.`;
    return;
  }

  const count = (myRematchVoted ? 1 : 0) + (rivalRematchVoted ? 1 : 0);
  rematchBtn.disabled = myRematchVoted;
  rematchBtn.classList.toggle('voted', myRematchVoted);
  rematchBtn.textContent = myRematchVoted ? `⏳ REVANCHA (${count}/2)` : `🔄 REVANCHA (${count}/2)`;

  if (myRematchVoted && !rivalRematchVoted) {
    statusEl.textContent = `Esperando que ${rivalNickname} acepte la revancha...`;
  } else if (!myRematchVoted && rivalRematchVoted) {
    statusEl.textContent = `¡${rivalNickname} quiere revancha! Toca para aceptar.`;
  } else {
    statusEl.textContent = '';
  }
}

function awardAutoDisconnectWin() {
  if (rivalLeftMatch) return;
  rivalLeftMatch = true;
  if (rival) {
    rival.hp = 0;
    rival.vx = 0;
    rival.vy = 0;
  }
  updateBattleHUD();
  if (battleRunning) {
    endBattle(true, `🏆 ¡VICTORIA AUTOMÁTICA! ${rivalNickname} se desconectó`);
  } else {
    updateRematchUI();
  }
}

function setupConnectionListeners() {
  const mySkin = getCompressedSkinDataUrl();

  conn.on('open', () => {
    clearMatchRetry();
    releaseQueueEntry();
    conn.send({ type: 'hello', skin: mySkin, nickname: playerNickname });
    modeMenuModal.style.display = 'none';
    startBattle('mp');
  });

  conn.on('data', (data) => {
    if (!data || !data.type) return;

    if (data.type === 'hello') {
      if (data.skin) {
        rivalImg.src = data.skin;
      }
      if (data.nickname) {
        rivalNickname = data.nickname;
        document.getElementById('rival-label').textContent = rivalNickname;
      }
      if (isHost) {
        conn.send({ type: 'hello', skin: mySkin, nickname: playerNickname });
      }
    } else if (data.type === 'state') {
      if (!rival || rivalLeftMatch || !arenaCanvas.width || !arenaCanvas.height) return;
      const w = arenaCanvas.width;
      const h = arenaCanvas.height;
      rival.targetX = data.nx * w;
      rival.targetY = data.ny * h;
      rival.vx = data.nvx * w;
      rival.vy = data.nvy * h;
      rival.targetAngle = data.stickAngle;
      rival.dashBoostTimer = data.dashBoostTimer || 0;
      if (typeof data.hp === 'number') {
        rival.hp = Math.max(0, Math.min(rival.maxHp, data.hp));
        updateBattleHUD();
        if (rival.hp <= 0 && battleRunning) {
          endBattle(true);
        }
      }
    } else if (data.type === 'dash') {
      if (!rival || rivalLeftMatch || !arenaCanvas.width || !arenaCanvas.height) return;
      const dashSpeed = Math.max(arenaCanvas.width, arenaCanvas.height) * 1.1;
      rival.vx = Math.cos(data.angle) * dashSpeed;
      rival.vy = Math.sin(data.angle) * dashSpeed;
      rival.targetX = rival.x + rival.vx * 0.14;
      rival.targetY = rival.y + rival.vy * 0.14;
      rival.dashBoostTimer = 0.55;
      spawnSparks(rival.x, rival.y, rival.color, 16);
    } else if (data.type === 'hit_you') {
      if (!player || player.invuln > 0 || !battleRunning || rivalLeftMatch) return;
      applyDamageToBall(player, data.dmg, data.isCrit, data.hitXRatio * arenaCanvas.width, data.hitYRatio * arenaCanvas.height, data.knockAngle, true);
    } else if (data.type === 'ko_sync') {
      if (battleRunning && !rivalLeftMatch) {
        rival.hp = 0;
        updateBattleHUD();
        endBattle(true);
      }
    } else if (data.type === 'rematch_vote') {
      rivalRematchVoted = true;
      if (myRematchVoted && rivalRematchVoted && !rivalLeftMatch) {
        startBattle('mp');
      } else {
        updateRematchUI();
      }
    } else if (data.type === 'rival_left') {
      awardAutoDisconnectWin();
    }
  });

  conn.on('close', () => {
    if (gameMode === 'mp') {
      awardAutoDisconnectWin();
    }
  });

  conn.on('error', () => {
    if (gameMode === 'mp') {
      awardAutoDisconnectWin();
    }
  });
}

document.getElementById('create-room-btn').onclick = () => {
  hostMultiplayerRoom(generateRoomCode(), false);
};

document.getElementById('join-code-btn').onclick = () => {
  joinMultiplayerRoom(roomCodeInput.value.trim(), false);
};

document.getElementById('search-match-btn').onclick = () => {
  findMatchInQueue();
};

document.getElementById('play-ai-btn').onclick = () => {
  cleanupPeer(false);
  modeMenuModal.style.display = 'none';
  startBattle('ai');
};

/* =========================================================
   3. MOTOR DE BATALLA (PC + MÓVIL + IA + MULTIJUGADOR)
   ========================================================= */
const editorScreen = document.getElementById('editor-screen');
const battleScreen = document.getElementById('battle-screen');
const arenaCanvas = document.getElementById('arena-canvas');
const actx = arenaCanvas.getContext('2d');

let battleRunning = false;
let animFrameId = null;
let lastTime = 0;
let screenShake = 0;

const playerImg = new Image();
const rivalImg = new Image();

let player = {};
let rival = {};
let particles = [];
let floatingTexts = [];
let weaponClashCooldown = 0;

let swipeTouchId = null;
let swipeStart = { x: 0, y: 0 };
let swipeCurrent = { x: 0, y: 0 };

let joyTouchId = null;
let joyCenter = { x: 0, y: 0 };
let joyPos = { x: 0, y: 0 };
let joyActive = false;
const JOY_MAX_RADIUS = 55;

function createAiSkin() {
  const off = document.createElement('canvas');
  off.width = 240;
  off.height = 240;
  const octx = off.getContext('2d');
  octx.fillStyle = '#1e272e';
  octx.fillRect(0, 0, 240, 240);
  octx.fillStyle = '#ff4757';
  octx.beginPath(); octx.arc(85, 105, 22, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(155, 105, 22, 0, Math.PI * 2); octx.fill();
  octx.fillStyle = '#ffffff';
  octx.beginPath(); octx.arc(85, 105, 7, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(155, 105, 7, 0, Math.PI * 2); octx.fill();
  octx.strokeStyle = '#ff6b81';
  octx.lineWidth = 8;
  octx.beginPath();
  octx.moveTo(75, 165); octx.lineTo(165, 155);
  octx.stroke();
  return off.toDataURL();
}

function aimPlayerTowardsMouse() {
  if (!battleRunning || !player || typeof player.x !== 'number') return;
  const dx = mouseAimPos.x - player.x;
  const dy = mouseAimPos.y - player.y;
  if (Math.hypot(dx, dy) > 2) {
    player.stickAngle = Math.atan2(dy, dx);
  }
}

function performPcSpaceDash() {
  if (!battleRunning || !player || player.dashCooldown > 0) return;
  if (hasMouseAim) {
    aimPlayerTowardsMouse();
  }
  const angle = player.stickAngle;
  triggerDash(player, angle);
  if (gameMode === 'mp' && conn && conn.open) {
    conn.send({ type: 'dash', angle });
  }
}

function startBattle(mode = gameMode) {
  gameMode = mode;
  myRematchVoted = false;
  rivalRematchVoted = false;
  rivalLeftMatch = false;

  saveCurrentSlot(true);
  playerImg.src = drawCanvas.toDataURL();
  document.getElementById('player-label').textContent = playerNickname;

  if (gameMode === 'ai') {
    rivalImg.src = createAiSkin();
    rivalNickname = 'IA RIVAL';
    document.getElementById('rival-label').textContent = rivalNickname;
  } else {
    document.getElementById('rival-label').textContent = rivalNickname || 'JUGADOR ONLINE';
  }

  modeMenuModal.style.display = 'none';
  editorScreen.style.display = 'none';
  battleScreen.style.display = 'block';
  document.getElementById('gameover-overlay').style.display = 'none';
  updateRematchUI();

  arenaCanvas.width = battleScreen.clientWidth || window.innerWidth;
  arenaCanvas.height = battleScreen.clientHeight || window.innerHeight;

  const w = arenaCanvas.width;
  const h = arenaCanvas.height;
  const radius = Math.min(w, h) * 0.085;
  const stickLength = radius * 2.35;

  const pAngle = (Math.random() - 0.5) * 1.2;
  const baseSpeed = Math.max(w, h) * 0.42;

  player = {
    x: w * 0.25,
    y: h * 0.5,
    vx: Math.cos(pAngle) * baseSpeed,
    vy: Math.sin(pAngle) * baseSpeed,
    r: radius,
    hp: 100.0,
    maxHp: 100.0,
    stickAngle: 0,
    prevStickAngle: 0,
    angularVel: 0,
    stickLen: stickLength,
    stickWidth: Math.max(9, radius * 0.3),
    dashCooldown: 0,
    dashBoostTimer: 0,
    invuln: 0,
    img: playerImg,
    color: '#2ed573'
  };

  if (!hasMouseAim) {
    mouseAimPos = { x: w * 0.5, y: h * 0.5 };
  }

  const rAngle = Math.PI + (Math.random() - 0.5) * 1.2;
  rival = {
    x: w * 0.75,
    y: h * 0.5,
    targetX: w * 0.75,
    targetY: h * 0.5,
    targetAngle: Math.PI,
    vx: Math.cos(rAngle) * baseSpeed,
    vy: Math.sin(rAngle) * baseSpeed,
    r: radius,
    hp: 100.0,
    maxHp: 100.0,
    stickAngle: Math.PI,
    prevStickAngle: Math.PI,
    angularVel: 0,
    stickLen: stickLength,
    stickWidth: Math.max(9, radius * 0.3),
    dashCooldown: 1.5,
    dashBoostTimer: 0,
    invuln: 0,
    img: rivalImg,
    color: '#ff4757'
  };

  particles = [];
  floatingTexts = [];
  weaponClashCooldown = 0;
  screenShake = 0;
  netSyncTimer = 0;
  swipeTouchId = null;
  joyTouchId = null;
  joyActive = false;

  updateBattleHUD();
  battleRunning = true;
  lastTime = performance.now();
  if (animFrameId) cancelAnimationFrame(animFrameId);
  animFrameId = requestAnimationFrame(battleLoop);
}

arenaCanvas.addEventListener('touchstart', (e) => {
  if (!battleRunning) return;
  e.preventDefault();
  const halfW = arenaCanvas.width * 0.5;

  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (t.clientX < halfW && swipeTouchId === null) {
      swipeTouchId = t.identifier;
      swipeStart = { x: t.clientX, y: t.clientY };
      swipeCurrent = { x: t.clientX, y: t.clientY };
    } else if (t.clientX >= halfW && joyTouchId === null) {
      joyTouchId = t.identifier;
      joyCenter = { x: t.clientX, y: t.clientY };
      joyPos = { x: t.clientX, y: t.clientY };
      joyActive = true;
    }
  }
}, { passive: false });

arenaCanvas.addEventListener('touchmove', (e) => {
  if (!battleRunning) return;
  e.preventDefault();

  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (t.identifier === swipeTouchId) {
      swipeCurrent = { x: t.clientX, y: t.clientY };
    } else if (t.identifier === joyTouchId) {
      const dx = t.clientX - joyCenter.x;
      const dy = t.clientY - joyCenter.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 4) {
        player.stickAngle = Math.atan2(dy, dx);
      }
      if (dist > JOY_MAX_RADIUS) {
        joyPos = {
          x: joyCenter.x + (dx / dist) * JOY_MAX_RADIUS,
          y: joyCenter.y + (dy / dist) * JOY_MAX_RADIUS
        };
      } else {
        joyPos = { x: t.clientX, y: t.clientY };
      }
    }
  }
}, { passive: false });

arenaCanvas.addEventListener('touchend', (e) => {
  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (t.identifier === swipeTouchId) {
      const dx = swipeCurrent.x - swipeStart.x;
      const dy = swipeCurrent.y - swipeStart.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 18 && player.dashCooldown <= 0) {
        const angle = Math.atan2(dy, dx);
        triggerDash(player, angle);
        if (gameMode === 'mp' && conn && conn.open) {
          conn.send({ type: 'dash', angle });
        }
      }
      swipeTouchId = null;
    } else if (t.identifier === joyTouchId) {
      joyTouchId = null;
      joyActive = false;
    }
  }
});

arenaCanvas.addEventListener('mousemove', (e) => {
  const rect = arenaCanvas.getBoundingClientRect();
  mouseAimPos = {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top
  };
  hasMouseAim = true;
  if (!battleRunning) return;
  aimPlayerTowardsMouse();
});

arenaCanvas.addEventListener('mousedown', (e) => {
  if (!battleRunning) return;
  const rect = arenaCanvas.getBoundingClientRect();
  mouseAimPos = {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top
  };
  hasMouseAim = true;
  aimPlayerTowardsMouse();

  if (!pcControlsEnabled && player.dashCooldown <= 0) {
    const angle = Math.atan2(mouseAimPos.y - player.y, mouseAimPos.x - player.x);
    triggerDash(player, angle);
    if (gameMode === 'mp' && conn && conn.open) {
      conn.send({ type: 'dash', angle });
    }
  }
});

window.addEventListener('keydown', (e) => {
  if (!pcControlsEnabled || !battleRunning) return;
  if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) {
      performPcSpaceDash();
    }
  }
});

function triggerDash(entity, angle) {
  const dashSpeed = Math.max(arenaCanvas.width, arenaCanvas.height) * 1.1;
  entity.vx = Math.cos(angle) * dashSpeed;
  entity.vy = Math.sin(angle) * dashSpeed;
  entity.dashCooldown = 3.0;
  entity.dashBoostTimer = 0.55;
  spawnSparks(entity.x, entity.y, entity.color, 16);
}

function updateAI(dt) {
  const dx = player.x - rival.x;
  const dy = player.y - rival.y;
  const dist = Math.hypot(dx, dy);
  const targetAngle = Math.atan2(dy, dx);

  let diff = targetAngle - rival.stickAngle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  rival.stickAngle += diff * Math.min(1, dt * 7.2);

  if (rival.dashCooldown <= 0) {
    const attackOrDodge = dist < rival.r * 3.0 ? targetAngle + (Math.random() > 0.5 ? 1.05 : -1.05) : targetAngle;
    triggerDash(rival, attackOrDodge);
  }
}

function updateRemoteRivalSmooth(dt) {
  if (rivalLeftMatch) return;
  const w = arenaCanvas.width;
  const h = arenaCanvas.height;

  rival.targetX = Math.max(rival.r, Math.min(w - rival.r, rival.targetX + rival.vx * dt));
  rival.targetY = Math.max(rival.r, Math.min(h - rival.r, rival.targetY + rival.vy * dt));

  const lerpFactor = Math.min(1, dt * 20);
  rival.x += (rival.targetX - rival.x) * lerpFactor;
  rival.y += (rival.targetY - rival.y) * lerpFactor;

  let angDiff = rival.targetAngle - rival.stickAngle;
  while (angDiff > Math.PI) angDiff -= Math.PI * 2;
  while (angDiff < -Math.PI) angDiff += Math.PI * 2;
  rival.stickAngle += angDiff * Math.min(1, dt * 22);

  let stepDiff = rival.stickAngle - rival.prevStickAngle;
  while (stepDiff > Math.PI) stepDiff -= Math.PI * 2;
  while (stepDiff < -Math.PI) stepDiff += Math.PI * 2;
  rival.angularVel = Math.abs(stepDiff) / Math.max(0.001, dt);
  rival.prevStickAngle = rival.stickAngle;

  if (rival.dashBoostTimer > 0) rival.dashBoostTimer = Math.max(0, rival.dashBoostTimer - dt);
  if (rival.invuln > 0) rival.invuln = Math.max(0, rival.invuln - dt);
}

function updateBallPhysics(ball, dt) {
  const w = arenaCanvas.width;
  const h = arenaCanvas.height;
  const minSpeed = Math.max(w, h) * 0.40;
  const maxSpeed = Math.max(w, h) * 1.15;

  let angDiff = ball.stickAngle - ball.prevStickAngle;
  while (angDiff > Math.PI) angDiff -= Math.PI * 2;
  while (angDiff < -Math.PI) angDiff += Math.PI * 2;
  ball.angularVel = Math.abs(angDiff) / Math.max(0.001, dt);
  ball.prevStickAngle = ball.stickAngle;

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  let speed = Math.hypot(ball.vx, ball.vy);
  if (speed > minSpeed) {
    speed = Math.max(minSpeed, speed - (maxSpeed * 0.95) * dt);
    const ang = Math.atan2(ball.vy, ball.vx);
    ball.vx = Math.cos(ang) * speed;
    ball.vy = Math.sin(ang) * speed;
  } else if (speed < minSpeed * 0.95) {
    const ang = speed > 0 ? Math.atan2(ball.vy, ball.vx) : Math.random() * Math.PI * 2;
    ball.vx = Math.cos(ang) * minSpeed;
    ball.vy = Math.sin(ang) * minSpeed;
  }

  if (ball.x - ball.r < 0) {
    ball.x = ball.r;
    ball.vx = Math.abs(ball.vx);
    spawnSparks(ball.x - ball.r, ball.y, '#747d8c', 5);
  } else if (ball.x + ball.r > w) {
    ball.x = w - ball.r;
    ball.vx = -Math.abs(ball.vx);
    spawnSparks(ball.x + ball.r, ball.y, '#747d8c', 5);
  }

  if (ball.y - ball.r < 0) {
    ball.y = ball.r;
    ball.vy = Math.abs(ball.vy);
    spawnSparks(ball.x, ball.y - ball.r, '#747d8c', 5);
  } else if (ball.y + ball.r > h) {
    ball.y = h - ball.r;
    ball.vy = -Math.abs(ball.vy);
    spawnSparks(ball.x, ball.y + ball.r, '#747d8c', 5);
  }

  if (ball.dashCooldown > 0) ball.dashCooldown = Math.max(0, ball.dashCooldown - dt);
  if (ball.dashBoostTimer > 0) ball.dashBoostTimer = Math.max(0, ball.dashBoostTimer - dt);
  if (ball.invuln > 0) ball.invuln = Math.max(0, ball.invuln - dt);
}

function resolveBallToBallCollision() {
  if (rivalLeftMatch) return;
  const dx = rival.x - player.x;
  const dy = rival.y - player.y;
  const dist = Math.hypot(dx, dy);
  const minDist = player.r + rival.r;

  if (dist < minDist && dist > 0) {
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = (minDist - dist) * 0.52;

    player.x -= nx * overlap;
    player.y -= ny * overlap;
    if (gameMode === 'ai') {
      rival.x += nx * overlap;
      rival.y += ny * overlap;
    }

    const rvx = rival.vx - player.vx;
    const rvy = rival.vy - player.vy;
    const velAlongNormal = rvx * nx + rvy * ny;

    if (velAlongNormal < 0) {
      const restitution = 1.15;
      const impulse = -(1 + restitution) * velAlongNormal * 0.5;
      player.vx -= impulse * nx;
      player.vy -= impulse * ny;
      if (gameMode === 'ai') {
        rival.vx += impulse * nx;
        rival.vy += impulse * ny;
      }

      spawnSparks((player.x + rival.x) * 0.5, (player.y + rival.y) * 0.5, '#ffffff', 12);
    }
  }
}

function getStickSegment(entity) {
  return {
    x1: entity.x + Math.cos(entity.stickAngle) * (entity.r * 0.75),
    y1: entity.y + Math.sin(entity.stickAngle) * (entity.r * 0.75),
    x2: entity.x + Math.cos(entity.stickAngle) * (entity.r + entity.stickLen),
    y2: entity.y + Math.sin(entity.stickAngle) * (entity.r + entity.stickLen)
  };
}

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), x: cx, y: cy, t };
}

function segmentToSegmentCollision(s1, s2) {
  const d1 = (s2.x2 - s2.x1) * (s1.y1 - s2.y1) - (s2.y2 - s2.y1) * (s1.x1 - s2.x1);
  const d2 = (s2.x2 - s2.x1) * (s1.y2 - s2.y1) - (s2.y2 - s2.y1) * (s1.x2 - s2.x1);
  const d3 = (s1.x2 - s1.x1) * (s2.y1 - s1.y1) - (s1.y2 - s1.y1) * (s2.x1 - s1.x1);
  const d4 = (s1.x2 - s1.x1) * (s2.y2 - s1.y1) - (s1.y2 - s1.y1) * (s2.x2 - s1.x1);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const denom = (s1.x1 - s1.x2) * (s2.y1 - s2.y2) - (s1.y1 - s1.y2) * (s2.x1 - s2.x2);
    const t = denom !== 0
      ? ((s1.x1 - s2.x1) * (s2.y1 - s2.y2) - (s1.y1 - s2.y1) * (s2.x1 - s2.x2)) / denom
      : 0.5;
    return {
      dist: 0,
      x: s1.x1 + t * (s1.x2 - s1.x1),
      y: s1.y1 + t * (s1.y2 - s1.y1)
    };
  }

  const samples = 5;
  let best = closestPointOnSegment(s1.x1, s1.y1, s2.x1, s2.y1, s2.x2, s2.y2);
  let contact = { dist: best.dist, x: (s1.x1 + best.x) * 0.5, y: (s1.y1 + best.y) * 0.5 };

  for (let i = 1; i <= samples; i++) {
    const u = i / samples;
    const px = s1.x1 + (s1.x2 - s1.x1) * u;
    const py = s1.y1 + (s1.y2 - s1.y1) * u;
    const c = closestPointOnSegment(px, py, s2.x1, s2.y1, s2.x2, s2.y2);
    if (c.dist < contact.dist) {
      contact = { dist: c.dist, x: (px + c.x) * 0.5, y: (py + c.y) * 0.5 };
    }
  }

  return contact;
}

function resolveStickToStickCollision() {
  if (rivalLeftMatch || weaponClashCooldown > 0) return;

  const s1 = getStickSegment(player);
  const s2 = getStickSegment(rival);
  const res = segmentToSegmentCollision(s1, s2);
  const hitRadius = (player.stickWidth + rival.stickWidth) * 0.58;

  if (res.dist <= hitRadius) {
    weaponClashCooldown = 0.24;

    const pPower = Math.hypot(player.vx, player.vy) + player.angularVel * 90 + (player.dashBoostTimer > 0 ? 320 : 0);
    const rPower = Math.hypot(rival.vx, rival.vy) + rival.angularVel * 90 + (rival.dashBoostTimer > 0 ? 320 : 0);
    const totalPower = Math.max(1, pPower + rPower);

    const playerShare = Math.max(0.32, Math.min(0.68, pPower / totalPower));
    const rivalShare = 1 - playerShare;

    const baseForce = Math.max(arenaCanvas.width, arenaCanvas.height) * 0.64;
    let nx = rival.x - player.x;
    let ny = rival.y - player.y;
    const len = Math.hypot(nx, ny);
    if (len > 0.001) {
      nx /= len;
      ny /= len;
    } else {
      nx = Math.cos(player.stickAngle);
      ny = Math.sin(player.stickAngle);
    }

    player.vx = -nx * baseForce * (0.75 + rivalShare * 0.65);
    player.vy = -ny * baseForce * (0.75 + rivalShare * 0.65);
    if (gameMode === 'ai') {
      rival.vx = nx * baseForce * (0.75 + playerShare * 0.65);
      rival.vy = ny * baseForce * (0.75 + playerShare * 0.65);
    }

    player.stickAngle -= 0.32 + rivalShare * 0.25;
    if (gameMode === 'ai') {
      rival.stickAngle += 0.32 + playerShare * 0.25;
      rival.prevStickAngle = rival.stickAngle;
    }
    player.prevStickAngle = player.stickAngle;

    const heavyClash = (pPower + rPower) > Math.max(arenaCanvas.width, arenaCanvas.height) * 1.45;
    screenShake = heavyClash ? 10 : 6;
    spawnSparks(res.x, res.y, heavyClash ? '#ffdd59' : '#00d2d3', heavyClash ? 28 : 18);
    spawnFloatingText(
      res.x,
      res.y - 12,
      heavyClash ? '⚡ CHOQUE PODEROSO!' : '⚔️ CLANK!',
      heavyClash ? '#ffdd59' : '#00d2d3',
      heavyClash
    );
  }
}

function applyDamageToBall(defender, finalDmg, isCrit, hitX, hitY, knockAngle, fromPlayerAttack) {
  if (rivalLeftMatch) return;
  defender.hp = Math.max(0, Math.round((defender.hp - finalDmg) * 10) / 10);
  defender.invuln = 0.42;
  screenShake = isCrit ? 13 : 6;

  const knockForce = Math.max(arenaCanvas.width, arenaCanvas.height) * (isCrit ? 0.85 : 0.62);
  defender.vx = Math.cos(knockAngle) * knockForce;
  defender.vy = Math.sin(knockAngle) * knockForce;

  spawnSparks(hitX, hitY, isCrit ? '#ffdd59' : '#ffa502', isCrit ? 28 : 16);
  const dmgLabel = isCrit
    ? `💥 -${finalDmg.toFixed(1)}!`
    : (defender === player ? `🤕 -${finalDmg.toFixed(1)}` : `-${finalDmg.toFixed(1)}`);
  const dmgColor = isCrit ? '#ffdd59' : (fromPlayerAttack ? '#ff6b81' : '#7bed9f');
  spawnFloatingText(defender.x, defender.y - defender.r - 12, dmgLabel, dmgColor, isCrit);

  updateBattleHUD();

  if (gameMode === 'mp' && conn && conn.open) {
    const w = arenaCanvas.width || 1;
    const h = arenaCanvas.height || 1;
    conn.send({
      type: 'state',
      nx: player.x / w,
      ny: player.y / h,
      nvx: player.vx / w,
      nvy: player.vy / h,
      stickAngle: player.stickAngle,
      dashBoostTimer: player.dashBoostTimer,
      hp: player.hp
    });
    if (defender === rival && defender.hp <= 0) {
      conn.send({ type: 'ko_sync' });
    }
  }

  if (defender.hp <= 0) {
    endBattle(defender === rival);
  }
}

function checkStickHit(attacker, defender) {
  if (rivalLeftMatch || defender.invuln > 0 || defender.hp <= 0) return;

  const seg = getStickSegment(attacker);
  const hit = closestPointOnSegment(defender.x, defender.y, seg.x1, seg.y1, seg.x2, seg.y2);

  if (hit.dist < defender.r + attacker.stickWidth * 0.5) {
    const speedFactor = Math.hypot(attacker.vx, attacker.vy) / Math.max(arenaCanvas.width, arenaCanvas.height);
    const spinBonus = Math.min(4.5, attacker.angularVel * 0.35);
    let rawDamage = 8.5 + (speedFactor * 6.5) + spinBonus + (Math.random() * 2.4);

    let critChance = 0.18;
    if (hit.t > 0.72) critChance += 0.35;
    if (attacker.dashBoostTimer > 0) critChance += 0.45;

    const isCrit = Math.random() < critChance;
    if (isCrit) {
      rawDamage *= 1.65 + Math.random() * 0.35;
    }

    const finalDmg = Math.round(rawDamage * 10) / 10;
    const knockAngle = Math.atan2(defender.y - attacker.y, defender.x - attacker.x);

    if (gameMode === 'mp' && attacker === player && defender === rival && conn && conn.open) {
      conn.send({
        type: 'hit_you',
        dmg: finalDmg,
        isCrit,
        hitXRatio: hit.x / arenaCanvas.width,
        hitYRatio: hit.y / arenaCanvas.height,
        knockAngle
      });
    }

    applyDamageToBall(defender, finalDmg, isCrit, hit.x, hit.y, knockAngle, attacker === player);
  }
}

function spawnFloatingText(x, y, text, color, isCrit) {
  floatingTexts.push({
    x,
    y,
    vy: isCrit ? -75 : -52,
    text,
    color,
    isCrit,
    life: isCrit ? 0.95 : 0.7,
    maxLife: isCrit ? 0.95 : 0.7
  });
}

function spawnSparks(x, y, color, count) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 90 + Math.random() * 290;
    particles.push({
      x, y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0.25 + Math.random() * 0.22,
      maxLife: 0.47,
      color
    });
  }
}

function updateBattleHUD() {
  document.getElementById('player-hp-num').textContent = player.hp.toFixed(1);
  document.getElementById('player-hp-fill').style.width = `${(player.hp / player.maxHp) * 100}%`;
  document.getElementById('rival-hp-num').textContent = rival.hp.toFixed(1);
  document.getElementById('rival-hp-fill').style.width = `${(rival.hp / rival.maxHp) * 100}%`;
}

function endBattle(playerWon, customText = null) {
  battleRunning = false;
  const overlay = document.getElementById('gameover-overlay');
  const txt = document.getElementById('gameover-text');
  const sub = document.getElementById('gameover-subtext');
  const winnerName = playerWon ? playerNickname : rivalNickname;
  const loserName = playerWon ? rivalNickname : playerNickname;

  txt.textContent = customText || (playerWon ? `🏆 ¡GANÓ ${winnerName}!` : `💀 GANÓ ${winnerName}`);
  txt.style.color = playerWon ? '#2ed573' : '#ff4757';
  sub.textContent = customText ? `${playerNickname} se lleva la victoria` : `${winnerName} venció a ${loserName}`;
  updateRematchUI();
  overlay.style.display = 'flex';
}

function drawEntity(ball, labelName) {
  actx.save();
  actx.translate(ball.x, ball.y);
  actx.rotate(ball.stickAngle);

  const stickStart = ball.r * 0.7;
  const stickTotal = ball.r * 0.3 + ball.stickLen;

  if (ball.dashBoostTimer > 0) {
    actx.shadowColor = '#ffdd59';
    actx.shadowBlur = 14;
  }

  actx.fillStyle = '#8e5a2b';
  actx.strokeStyle = '#3d230d';
  actx.lineWidth = 2.5;
  actx.beginPath();
  actx.roundRect(stickStart, -ball.stickWidth / 2, stickTotal, ball.stickWidth, 5);
  actx.fill();
  actx.stroke();

  actx.fillStyle = ball.dashBoostTimer > 0 ? '#ffdd59' : '#dfe4ea';
  actx.fillRect(stickStart + stickTotal - 12, -ball.stickWidth / 2, 12, ball.stickWidth);
  actx.restore();

  actx.save();
  if (ball.invuln > 0 && Math.floor(ball.invuln * 22) % 2 === 0) {
    actx.globalAlpha = 0.45;
  }
  actx.beginPath();
  actx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  actx.closePath();
  actx.clip();
  actx.drawImage(ball.img, ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
  actx.restore();

  actx.beginPath();
  actx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  actx.strokeStyle = ball.color;
  actx.lineWidth = 3.5;
  actx.stroke();

  if (labelName) {
    actx.save();
    actx.font = '800 12px sans-serif';
    actx.textAlign = 'center';
    actx.strokeStyle = '#000000';
    actx.lineWidth = 3;
    actx.strokeText(labelName, ball.x, ball.y - ball.r - 8);
    actx.fillStyle = '#ffffff';
    actx.fillText(labelName, ball.x, ball.y - ball.r - 8);
    actx.restore();
  }
}

function drawArenaUI() {
  const w = arenaCanvas.width;
  const h = arenaCanvas.height;

  actx.save();
  actx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  actx.setLineDash([8, 8]);
  actx.beginPath();
  actx.moveTo(w * 0.5, 0);
  actx.lineTo(w * 0.5, h);
  actx.stroke();
  actx.restore();

  if (pcControlsEnabled && hasMouseAim) {
    actx.save();
    actx.strokeStyle = player.dashCooldown <= 0 ? 'rgba(112, 161, 255, 0.55)' : 'rgba(255, 255, 255, 0.2)';
    actx.lineWidth = 2;
    actx.beginPath();
    actx.arc(mouseAimPos.x, mouseAimPos.y, 12, 0, Math.PI * 2);
    actx.moveTo(mouseAimPos.x - 18, mouseAimPos.y);
    actx.lineTo(mouseAimPos.x + 18, mouseAimPos.y);
    actx.moveTo(mouseAimPos.x, mouseAimPos.y - 18);
    actx.lineTo(mouseAimPos.x, mouseAimPos.y + 18);
    actx.stroke();
    actx.restore();
  }

  if (swipeTouchId !== null) {
    actx.save();
    actx.strokeStyle = player.dashCooldown <= 0 ? '#70a1ff' : 'rgba(255,255,255,0.25)';
    actx.lineWidth = 4;
    actx.beginPath();
    actx.moveTo(swipeStart.x, swipeStart.y);
    actx.lineTo(swipeCurrent.x, swipeCurrent.y);
    actx.stroke();

    actx.fillStyle = player.dashCooldown <= 0 ? '#70a1ff' : '#747d8c';
    actx.beginPath();
    actx.arc(swipeCurrent.x, swipeCurrent.y, 10, 0, Math.PI * 2);
    actx.fill();
    actx.restore();
  }

  if (!pcControlsEnabled) {
    const jBaseX = joyActive ? joyCenter.x : w - 75;
    const jBaseY = joyActive ? joyCenter.y : h - 75;
    const jKnobX = joyActive ? joyPos.x : jBaseX + Math.cos(player.stickAngle) * 20;
    const jKnobY = joyActive ? joyPos.y : jBaseY + Math.sin(player.stickAngle) * 20;

    actx.save();
    actx.beginPath();
    actx.arc(jBaseX, jBaseY, JOY_MAX_RADIUS, 0, Math.PI * 2);
    actx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    actx.fill();
    actx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    actx.lineWidth = 2;
    actx.stroke();

    actx.beginPath();
    actx.arc(jKnobX, jKnobY, 20, 0, Math.PI * 2);
    actx.fillStyle = joyActive ? 'rgba(46, 213, 115, 0.8)' : 'rgba(255, 255, 255, 0.35)';
    actx.fill();
    actx.restore();
  }
}

function battleLoop(now) {
  if (!battleRunning) return;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (weaponClashCooldown > 0) weaponClashCooldown = Math.max(0, weaponClashCooldown - dt);
  if (screenShake > 0) screenShake = Math.max(0, screenShake - dt * 35);

  if (pcControlsEnabled && hasMouseAim) {
    aimPlayerTowardsMouse();
  }

  const dashInd = document.getElementById('dash-indicator');
  if (player.dashCooldown <= 0) {
    dashInd.textContent = pcControlsEnabled ? '⚡ DASH LISTO (ESPACIO)' : '⚡ DASH LISTO (Desliza Izq.)';
    dashInd.style.color = '#70a1ff';
  } else {
    dashInd.textContent = `⏳ Dash en ${player.dashCooldown.toFixed(1)}s`;
    dashInd.style.color = '#a4b0be';
  }

  if (gameMode === 'ai') {
    updateAI(dt);
    updateBallPhysics(player, dt);
    updateBallPhysics(rival, dt);
  } else {
    updateBallPhysics(player, dt);
    updateRemoteRivalSmooth(dt);

    netSyncTimer += dt;
    if (netSyncTimer >= 0.03 && conn && conn.open && !rivalLeftMatch) {
      netSyncTimer = 0;
      const w = arenaCanvas.width || 1;
      const h = arenaCanvas.height || 1;
      conn.send({
        type: 'state',
        nx: player.x / w,
        ny: player.y / h,
        nvx: player.vx / w,
        nvy: player.vy / h,
        stickAngle: player.stickAngle,
        dashBoostTimer: player.dashBoostTimer,
        hp: player.hp
      });
    }
  }

  resolveBallToBallCollision();
  resolveStickToStickCollision();
  if (gameMode === 'ai') {
    checkStickHit(player, rival);
    checkStickHit(rival, player);
  } else {
    checkStickHit(player, rival);
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y += ft.vy * dt;
    ft.vy *= 0.94;
    ft.life -= dt;
    if (ft.life <= 0) floatingTexts.splice(i, 1);
  }

  actx.save();
  if (screenShake > 0) {
    const sx = (Math.random() - 0.5) * screenShake;
    const sy = (Math.random() - 0.5) * screenShake;
    actx.translate(sx, sy);
  }

  actx.clearRect(-20, -20, arenaCanvas.width + 40, arenaCanvas.height + 40);

  actx.strokeStyle = '#181824';
  actx.lineWidth = 1;
  const step = 45;
  for (let x = 0; x < arenaCanvas.width; x += step) {
    actx.beginPath(); actx.moveTo(x, 0); actx.lineTo(x, arenaCanvas.height); actx.stroke();
  }
  for (let y = 0; y < arenaCanvas.height; y += step) {
    actx.beginPath(); actx.moveTo(0, y); actx.lineTo(arenaCanvas.width, y); actx.stroke();
  }

  drawArenaUI();
  drawEntity(player, playerNickname);
  if (!rivalLeftMatch) {
    drawEntity(rival, rivalNickname);
  }

  particles.forEach(p => {
    actx.globalAlpha = Math.max(0, p.life / p.maxLife);
    actx.fillStyle = p.color;
    actx.beginPath();
    actx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    actx.fill();
  });
  actx.globalAlpha = 1;

  floatingTexts.forEach(ft => {
    actx.save();
    actx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
    actx.font = ft.isCrit ? '900 22px sans-serif' : '800 16px sans-serif';
    actx.textAlign = 'center';
    actx.strokeStyle = '#000000';
    actx.lineWidth = 4;
    actx.strokeText(ft.text, ft.x, ft.y);
    actx.fillStyle = ft.color;
    actx.fillText(ft.text, ft.x, ft.y);
    actx.restore();
  });

  actx.restore();
  animFrameId = requestAnimationFrame(battleLoop);
}

document.getElementById('rematch-btn').onclick = () => {
  if (gameMode === 'ai') {
    startBattle('ai');
    return;
  }

  if (rivalLeftMatch || !conn || !conn.open || myRematchVoted) return;
  myRematchVoted = true;
  conn.send({ type: 'rematch_vote' });

  if (rivalRematchVoted) {
    startBattle('mp');
  } else {
    updateRematchUI();
  }
};

function returnToMainMenuFromBattle() {
  battleRunning = false;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  openModeMenu(true);
}

document.getElementById('exit-battle-btn').onclick = returnToMainMenuFromBattle;
document.getElementById('menu-btn').onclick = returnToMainMenuFromBattle;

window.addEventListener('resize', () => {
  if (battleRunning) {
    arenaCanvas.width = battleScreen.clientWidth || window.innerWidth;
    arenaCanvas.height = battleScreen.clientHeight || window.innerHeight;
  }
});
