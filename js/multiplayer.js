import { collection, deleteDoc, doc, getDocs, limit, query, setDoc, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { sessionState, switchGoogleAccount, updateAccountBadge } from './firebase.js';
import { drawCanvas, saveCurrentSlot } from './editor.js';

const PUBLIC_MATCH_SLOTS = ['PUB1', 'PUB2', 'PUB3', 'PUB4'];
const modeMenuModal = document.getElementById('mode-menu-modal');
const mpPanel = document.getElementById('mp-panel');
const mpArrow = document.getElementById('mp-arrow');
const mpStatus = document.getElementById('mp-status');
const roomCodeInput = document.getElementById('room-code-input');
const pcModeBtn = document.getElementById('pc-mode-btn');
const pcModeLabel = document.getElementById('pc-mode-label');

export const mpState = {
  gameMode: 'ai',
  pcControlsEnabled: localStorage.getItem('peleas_bolas_pc_mode') === '1',
  peer: null,
  conn: null,
  isHost: false,
  rivalNickname: 'IA RIVAL',
  myRematchVoted: false,
  rivalRematchVoted: false,
  rivalLeftMatch: false
};

let matchRetryTimer = null;
let activeQueueRoomCode = null;
let mpPanelOpen = false;
let battleCallbacks = {
  startBattle: () => {},
  isBattleRunning: () => false,
  endBattle: () => {},
  onRemoteState: () => {},
  onRemoteDash: () => {},
  onRemoteHitYou: () => {},
  onRemoteKoSync: () => {},
  onRivalLeft: () => {},
  updateRematchUI: () => {}
};

export function registerBattleHooks(callbacks) {
  battleCallbacks = { ...battleCallbacks, ...callbacks };
}

export function setMpStatus(msg) {
  mpStatus.textContent = msg;
}

export function setMpPanelVisible(open) {
  mpPanelOpen = open;
  mpPanel.style.display = open ? 'flex' : 'none';
  mpArrow.textContent = open ? '▲' : '▼';
}

export function updatePcModeUI() {
  pcModeLabel.textContent = mpState.pcControlsEnabled ? 'ON' : 'OFF';
  pcModeBtn.classList.toggle('pc-active', mpState.pcControlsEnabled);
  try { localStorage.setItem('peleas_bolas_pc_mode', mpState.pcControlsEnabled ? '1' : '0'); } catch (_) {}
}

function clearMatchRetry() {
  if (matchRetryTimer) {
    clearTimeout(matchRetryTimer);
    matchRetryTimer = null;
  }
}

async function releaseQueueEntry(codeToRemove = activeQueueRoomCode) {
  activeQueueRoomCode = null;
  if (!codeToRemove || !sessionState.firebaseReady || !sessionState.db || !sessionState.currentUser || sessionState.isGuestSession) return;
  try { await deleteDoc(doc(sessionState.db, 'match_queue', codeToRemove)); } catch (_) {}
}

export function notifyRivalLeavingMatch() {
  if (mpState.gameMode === 'mp' && mpState.conn && mpState.conn.open) {
    try { mpState.conn.send({ type: 'rival_left' }); } catch (_) {}
  }
}

export function cleanupPeer(sendLeaveNotice = true) {
  if (sendLeaveNotice) notifyRivalLeavingMatch();
  clearMatchRetry();
  releaseQueueEntry();
  if (mpState.conn) {
    try { mpState.conn.close(); } catch (_) {}
    mpState.conn = null;
  }
  if (mpState.peer) {
    try { mpState.peer.destroy(); } catch (_) {}
    mpState.peer = null;
  }
  mpState.isHost = false;
  mpState.myRematchVoted = false;
  mpState.rivalRematchVoted = false;
}

export function openModeMenu(shouldSave = true) {
  if (shouldSave) saveCurrentSlot(true);
  cleanupPeer(true);
  updateAccountBadge();
  updatePcModeUI();
  setMpPanelVisible(false);
  setMpStatus('Elige crear sala, unirse o buscar partida');
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  modeMenuModal.style.display = 'flex';
}

export function openBallEditor() {
  cleanupPeer(true);
  modeMenuModal.style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'flex';
}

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
  tmp.getContext('2d').drawImage(drawCanvas, 0, 0, 80, 80);
  return tmp.toDataURL('image/jpeg', 0.65);
}

function awardAutoDisconnectWin() {
  if (mpState.rivalLeftMatch) return;
  mpState.rivalLeftMatch = true;
  battleCallbacks.onRivalLeft();
  if (battleCallbacks.isBattleRunning()) {
    battleCallbacks.endBattle(true, `🏆 ¡VICTORIA AUTOMÁTICA! ${mpState.rivalNickname} se desconectó`);
  } else {
    battleCallbacks.updateRematchUI();
  }
}

function setupConnectionListeners(rivalImgEl) {
  const mySkin = getCompressedSkinDataUrl();

  mpState.conn.on('open', () => {
    clearMatchRetry();
    releaseQueueEntry();
    mpState.conn.send({ type: 'hello', skin: mySkin, nickname: sessionState.playerNickname });
    modeMenuModal.style.display = 'none';
    battleCallbacks.startBattle('mp');
  });

  mpState.conn.on('data', (data) => {
    if (!data || !data.type) return;
    if (data.type === 'hello') {
      if (data.skin) rivalImgEl.src = data.skin;
      if (data.nickname) {
        mpState.rivalNickname = data.nickname;
        document.getElementById('rival-label').textContent = mpState.rivalNickname;
      }
      if (mpState.isHost) {
        mpState.conn.send({ type: 'hello', skin: mySkin, nickname: sessionState.playerNickname });
      }
    } else if (data.type === 'state') {
      battleCallbacks.onRemoteState(data);
    } else if (data.type === 'dash') {
      battleCallbacks.onRemoteDash(data);
    } else if (data.type === 'hit_you') {
      battleCallbacks.onRemoteHitYou(data);
    } else if (data.type === 'ko_sync') {
      battleCallbacks.onRemoteKoSync();
    } else if (data.type === 'rematch_vote') {
      mpState.rivalRematchVoted = true;
      if (mpState.myRematchVoted && mpState.rivalRematchVoted && !mpState.rivalLeftMatch) {
        battleCallbacks.startBattle('mp');
      } else {
        battleCallbacks.updateRematchUI();
      }
    } else if (data.type === 'rival_left') {
      awardAutoDisconnectWin();
    }
  });

  mpState.conn.on('close', () => {
    if (mpState.gameMode === 'mp') awardAutoDisconnectWin();
  });
  mpState.conn.on('error', () => {
    if (mpState.gameMode === 'mp') awardAutoDisconnectWin();
  });
}

function hostMultiplayerRoom(customCode, isQuickMatch, rivalImgEl) {
  cleanupPeer(false);
  const code = (customCode || generateRoomCode()).toUpperCase().replace(/[^A-Z0-9]/g, '');
  roomCodeInput.value = code;
  mpState.isHost = true;
  setMpStatus(isQuickMatch ? `Esperando rival en cola (${code})...` : `Sala ${code} creada. Esperando rival...`);

  mpState.peer = new Peer(`PBC-SALA-${code}`, {
    config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] }
  });

  mpState.peer.on('open', async () => {
    if (isQuickMatch && sessionState.firebaseReady && sessionState.db && sessionState.currentUser && !sessionState.isGuestSession) {
      try {
        activeQueueRoomCode = code;
        await setDoc(doc(sessionState.db, 'match_queue', code), {
          code,
          hostUid: sessionState.currentUser.uid,
          hostNick: sessionState.playerNickname,
          status: 'waiting',
          createdAt: Date.now()
        });
      } catch (_) {}
    }
    setMpStatus(isQuickMatch ? `Buscando rival en la cola (${code})...` : `Sala ${code} lista. Comparte el código.`);
  });

  mpState.peer.on('connection', (incomingConn) => {
    clearMatchRetry();
    releaseQueueEntry(code);
    mpState.conn = incomingConn;
    setupConnectionListeners(rivalImgEl);
    setMpStatus('¡Rival encontrado! Conectando...');
  });

  mpState.peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      if (isQuickMatch) joinMultiplayerRoom(code, true, 0, rivalImgEl);
      else setMpStatus(`El código ${code} ya está en uso. Prueba otro.`);
    } else {
      setMpStatus(`Error de conexión: ${err.type}`);
    }
  });
}

function joinMultiplayerRoom(targetCode, isQuickMatch, slotIndex, rivalImgEl) {
  cleanupPeer(false);
  const code = (targetCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    setMpStatus('Escribe un código de sala para unirte.');
    return;
  }
  mpState.isHost = false;
  setMpStatus(isQuickMatch ? `Buscando partida en ${code}...` : `Uniéndose a ${code}...`);

  mpState.peer = new Peer({
    config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] }
  });

  mpState.peer.on('open', () => {
    mpState.conn = mpState.peer.connect(`PBC-SALA-${code}`, { reliable: true });
    setupConnectionListeners(rivalImgEl);
  });

  mpState.peer.on('error', (err) => {
    if (isQuickMatch) {
      const nextIdx = (slotIndex + 1) % PUBLIC_MATCH_SLOTS.length;
      if (nextIdx === 0) hostMultiplayerRoom(PUBLIC_MATCH_SLOTS[slotIndex], true, rivalImgEl);
      else matchRetryTimer = setTimeout(() => joinMultiplayerRoom(PUBLIC_MATCH_SLOTS[nextIdx], true, nextIdx, rivalImgEl), 250);
    } else {
      setMpStatus(err.type === 'peer-unavailable' ? `No existe la sala ${code}.` : `Error de red: ${err.type}`);
    }
  });
}

async function findMatchInQueue(rivalImgEl) {
  cleanupPeer(false);
  if (sessionState.firebaseReady && sessionState.db && sessionState.currentUser && !sessionState.isGuestSession) {
    setMpStatus('Buscando rival en la cola...');
    try {
      const q = query(collection(sessionState.db, 'match_queue'), where('status', '==', 'waiting'), limit(10));
      const snap = await getDocs(q);
      const now = Date.now();
      const candidate = snap.docs
        .map(d => d.data())
        .find(item => item && item.code && item.hostUid !== sessionState.currentUser.uid && (now - (item.createdAt || 0) < 120000));

      if (candidate) {
        try { await deleteDoc(doc(sessionState.db, 'match_queue', candidate.code)); } catch (_) {}
        roomCodeInput.value = candidate.code;
        joinMultiplayerRoom(candidate.code, false, 0, rivalImgEl);
        return;
      }
      hostMultiplayerRoom(generateRoomCode(), true, rivalImgEl);
      return;
    } catch (_) {}
  }
  joinMultiplayerRoom(PUBLIC_MATCH_SLOTS[0], true, 0, rivalImgEl);
}

export function initMultiplayerUI(rivalImgEl) {
  updatePcModeUI();
  document.getElementById('toggle-mp-btn').onclick = () => setMpPanelVisible(!mpPanelOpen);
  document.getElementById('open-menu-btn').onclick = () => openModeMenu(true);
  document.getElementById('customize-ball-btn').onclick = openBallEditor;
  document.getElementById('switch-account-btn').onclick = switchGoogleAccount;
  pcModeBtn.onclick = () => {
    mpState.pcControlsEnabled = !mpState.pcControlsEnabled;
    updatePcModeUI();
  };
  document.getElementById('create-room-btn').onclick = () => hostMultiplayerRoom(generateRoomCode(), false, rivalImgEl);
  document.getElementById('join-code-btn').onclick = () => joinMultiplayerRoom(roomCodeInput.value.trim(), false, 0, rivalImgEl);
  document.getElementById('search-match-btn').onclick = () => findMatchInQueue(rivalImgEl);
  document.getElementById('play-ai-btn').onclick = () => {
    cleanupPeer(false);
    modeMenuModal.style.display = 'none';
    battleCallbacks.startBattle('ai');
  };
}
