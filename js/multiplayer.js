import { collection, deleteDoc, doc, getDocs, limit, query, setDoc, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { sessionState, switchGoogleAccount, updateAccountBadge } from './firebase.js';
import { drawCanvas, saveCurrentSlot } from './editor.js';

const PUBLIC_MATCH_SLOTS = ['PUB1', 'PUB2', 'PUB3', 'PUB4'];
const PUBLIC_WAVE_SLOTS = ['WAV1', 'WAV2', 'WAV3', 'WAV4'];
const HEARTBEAT_INTERVAL_MS = 2200;

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ]
};

const modeMenuModal = document.getElementById('mode-menu-modal');
const mpPanel = document.getElementById('mp-panel');
const mpArrow = document.getElementById('mp-arrow');
const mpStatus = document.getElementById('mp-status');
const roomCodeInput = document.getElementById('room-code-input');
const createModePicker = document.getElementById('create-mode-picker');
const pcModeBtn = document.getElementById('pc-mode-btn');
const pcModeLabel = document.getElementById('pc-mode-label');

export const mpState = {
  gameMode: 'ai', // 'ai' | 'mp' | 'wave_solo' | 'wave_coop'
  pcControlsEnabled: localStorage.getItem('peleas_bolas_pc_mode') === '1',
  peer: null,
  conn: null,
  isHost: false,
  roomMode: 'mp',
  rivalNickname: 'IA RIVAL',
  myRematchVoted: false,
  rivalRematchVoted: false,
  rivalLeftMatch: false,
  lastRemotePacketAt: 0,
  rttMs: 0
};

let matchRetryTimer = null;
let helloRetryTimer = null;
let heartbeatTimer = null;
let activeQueueRoomCode = null;
let mpPanelOpen = false;
let createPickerOpen = false;
let uiInitialized = false;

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

let waveCallbacks = {
  startWaveMode: () => {},
  isWaveRunning: () => false,
  onRemoteWaveSync: () => {},
  onRemoteP2Input: () => {},
  onRemoteP1Dash: () => {},
  onRemoteWaveFx: () => {},
  onRemoteWaveRematchVote: () => {},
  onWaveRivalLeft: () => {},
  onRemoteSkinReceived: () => {}
};

export function registerBattleHooks(callbacks) {
  battleCallbacks = { ...battleCallbacks, ...callbacks };
}

export function registerWaveHooks(callbacks) {
  waveCallbacks = { ...waveCallbacks, ...callbacks };
}

export function safeSend(payload) {
  const conn = mpState.conn;
  if (!conn || !conn.open || mpState.rivalLeftMatch) return false;
  const dc = conn.dataChannel;
  if (dc && typeof dc.bufferedAmount === 'number' && dc.bufferedAmount > 262144) {
    return false;
  }
  try {
    conn.send(payload);
    return true;
  } catch (_) {
    return false;
  }
}

export function setMpStatus(msg) {
  mpStatus.textContent = msg;
}

export function setMpPanelVisible(open) {
  mpPanelOpen = open;
  mpPanel.style.display = open ? 'flex' : 'none';
  mpArrow.textContent = open ? '▲' : '▼';
  if (!open) {
    createPickerOpen = false;
    createModePicker.style.display = 'none';
  }
}

export function updatePcModeUI() {
  pcModeLabel.textContent = mpState.pcControlsEnabled ? 'ON' : 'OFF';
  pcModeBtn.classList.toggle('pc-active', mpState.pcControlsEnabled);
  try { localStorage.setItem('peleas_bolas_pc_mode', mpState.pcControlsEnabled ? '1' : '0'); } catch (_) {}
}

function clearTimers() {
  if (matchRetryTimer) { clearTimeout(matchRetryTimer); matchRetryTimer = null; }
  if (helloRetryTimer) { clearTimeout(helloRetryTimer); helloRetryTimer = null; }
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
}

async function releaseQueueEntry(codeToRemove = activeQueueRoomCode) {
  activeQueueRoomCode = null;
  if (!codeToRemove || !sessionState.firebaseReady || !sessionState.db || !sessionState.currentUser || sessionState.isGuestSession) return;
  try { await deleteDoc(doc(sessionState.db, 'match_queue', codeToRemove)); } catch (_) {}
}

export function notifyRivalLeavingMatch() {
  if ((mpState.gameMode === 'mp' || mpState.gameMode === 'wave_coop') && mpState.conn && mpState.conn.open) {
    try { mpState.conn.send({ type: 'rival_left' }); } catch (_) {}
  }
}

export function cleanupPeer(sendLeaveNotice = true) {
  if (sendLeaveNotice) notifyRivalLeavingMatch();
  clearTimers();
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
  mpState.rivalLeftMatch = false;
  mpState.lastRemotePacketAt = 0;
  mpState.rttMs = 0;
}

export function openModeMenu(shouldSave = true) {
  if (shouldSave) saveCurrentSlot(true);
  cleanupPeer(true);
  updateAccountBadge();
  updatePcModeUI();
  setMpPanelVisible(false);
  setMpStatus('Elige crear sala, buscar partida o modo oleada');
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  document.getElementById('wave-screen').style.display = 'none';
  modeMenuModal.style.display = 'flex';
}

export function openBallEditor() {
  cleanupPeer(true);
  modeMenuModal.style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  document.getElementById('wave-screen').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'flex';
}

function generateRoomCode(prefix = '') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = prefix;
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function getCompressedSkinDataUrl() {
  try {
    saveCurrentSlot(false);
    const tmp = document.createElement('canvas');
    tmp.width = 48;
    tmp.height = 48;
    const tctx = tmp.getContext('2d');
    tctx.fillStyle = '#1e272e';
    tctx.fillRect(0, 0, 48, 48);
    if (drawCanvas && drawCanvas.width > 0 && drawCanvas.height > 0) {
      tctx.drawImage(drawCanvas, 0, 0, 48, 48);
    }
    return tmp.toDataURL('image/jpeg', 0.42);
  } catch (_) {
    return '';
  }
}

function applyReceivedSkin(skinDataUrl, rivalImgEl, p2ImgEl) {
  if (!skinDataUrl || typeof skinDataUrl !== 'string') return;
  if (rivalImgEl) {
    rivalImgEl.onload = () => {
      if (battleCallbacks.updateRematchUI) battleCallbacks.updateRematchUI();
    };
    rivalImgEl.src = skinDataUrl;
  }
  if (p2ImgEl) {
    p2ImgEl.onload = () => {
      if (waveCallbacks.onRemoteSkinReceived) waveCallbacks.onRemoteSkinReceived(skinDataUrl);
    };
    p2ImgEl.src = skinDataUrl;
  }
  if (waveCallbacks.onRemoteSkinReceived) {
    waveCallbacks.onRemoteSkinReceived(skinDataUrl);
  }
}

function handlePeerDisconnect() {
  if (mpState.rivalLeftMatch) return;
  mpState.rivalLeftMatch = true;
  clearTimers();
  if (mpState.conn) {
    try { mpState.conn.close(); } catch (_) {}
    mpState.conn = null;
  }

  if (mpState.gameMode === 'wave_coop') {
    waveCallbacks.onWaveRivalLeft();
    return;
  }

  battleCallbacks.onRivalLeft();
  battleCallbacks.updateRematchUI();
}

function startHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  mpState.lastRemotePacketAt = Date.now();

  heartbeatTimer = setInterval(() => {
    if (mpState.rivalLeftMatch || !mpState.conn || !mpState.conn.open) return;
    if (document.hidden) return;
    const now = Date.now();
    if (mpState.lastRemotePacketAt > 0 && now - mpState.lastRemotePacketAt > 9500) {
      handlePeerDisconnect();
      return;
    }
    safeSend({ type: 'ping', t: now });
  }, HEARTBEAT_INTERVAL_MS);
}

function setupConnectionListeners(rivalImgEl, p2ImgEl, intendedMode) {
  const mySkin = getCompressedSkinDataUrl();
  let helloSent = false;

  const sendHello = (force = false) => {
    if (!mpState.conn || !mpState.conn.open) return;
    if (helloSent && !force) return;
    helloSent = true;
    const resolvedMode = mpState.roomMode || intendedMode || 'mp';
    safeSend({
      type: 'hello',
      skin: mySkin,
      nickname: sessionState.playerNickname,
      mode: resolvedMode
    });
  };

  mpState.conn.on('open', () => {
    releaseQueueEntry();
    startHeartbeat();
    const resolvedMode = mpState.roomMode || intendedMode || 'mp';
    sendHello(true);
    helloRetryTimer = setTimeout(() => sendHello(true), 850);
    modeMenuModal.style.display = 'none';
    if (resolvedMode === 'wave_coop') {
      waveCallbacks.startWaveMode(true);
    } else {
      battleCallbacks.startBattle('mp');
    }
  });

  mpState.conn.on('data', (data) => {
    if (!data || !data.type) return;
    const now = Date.now();
    mpState.lastRemotePacketAt = now;

    if (data.type === 'ping') {
      safeSend({ type: 'pong', t: data.t });
      return;
    }
    if (data.type === 'pong') {
      if (typeof data.t === 'number') mpState.rttMs = Math.max(0, now - data.t);
      return;
    }
    if (data.type === 'hello') {
      if (data.skin) applyReceivedSkin(data.skin, rivalImgEl, p2ImgEl);
      if (data.nickname) {
        mpState.rivalNickname = data.nickname;
        document.getElementById('rival-label').textContent = mpState.rivalNickname;
        const wP2 = document.getElementById('wave-p2-label');
        if (wP2) wP2.textContent = mpState.rivalNickname;
      }
      if (data.mode && !mpState.isHost) mpState.roomMode = data.mode;
      if (mpState.isHost && !helloSent) sendHello(true);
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
    } else if (data.type === 'wave_sync') {
      waveCallbacks.onRemoteWaveSync(data);
    } else if (data.type === 'wave_p2_input') {
      waveCallbacks.onRemoteP2Input(data);
    } else if (data.type === 'wave_p1_dash') {
      waveCallbacks.onRemoteP1Dash(data);
    } else if (data.type === 'wave_fx') {
      waveCallbacks.onRemoteWaveFx(data);
    } else if (data.type === 'wave_rematch_vote') {
      mpState.rivalRematchVoted = true;
      waveCallbacks.onRemoteWaveRematchVote();
    } else if (data.type === 'rival_left') {
      handlePeerDisconnect();
    }
  });

  mpState.conn.on('close', () => {
    if (mpState.gameMode === 'mp' || mpState.gameMode === 'wave_coop') handlePeerDisconnect();
  });
  mpState.conn.on('error', () => {
    if (mpState.gameMode === 'mp' || mpState.gameMode === 'wave_coop') handlePeerDisconnect();
  });
}

function hostRoomWithMode(customCode, roomMode, isQuickMatch, rivalImgEl, p2ImgEl) {
  cleanupPeer(false);
  const code = (customCode || generateRoomCode()).toUpperCase().replace(/[^A-Z0-9]/g, '');
  roomCodeInput.value = code;
  mpState.isHost = true;
  mpState.roomMode = roomMode;
  const tag = roomMode === 'wave_coop' ? 'OLEADA' : 'NORMAL';
  setMpStatus(isQuickMatch ? `Buscando compañero de ${tag} (${code})...` : `Sala ${tag} [${code}] creada. Esperando...`);

  mpState.peer = new Peer(`PBC-SALA-${code}`, { config: ICE_CONFIG });

  mpState.peer.on('open', async () => {
    if (isQuickMatch && sessionState.firebaseReady && sessionState.db && sessionState.currentUser && !sessionState.isGuestSession) {
      try {
        activeQueueRoomCode = code;
        await setDoc(doc(sessionState.db, 'match_queue', code), {
          code,
          mode: roomMode,
          hostUid: sessionState.currentUser.uid,
          hostNick: sessionState.playerNickname,
          status: 'waiting',
          createdAt: Date.now()
        });
      } catch (_) {}
    }
    setMpStatus(isQuickMatch ? `Esperando rival de ${tag} (${code})...` : `Sala ${tag} lista. Código: ${code}`);
  });

  mpState.peer.on('connection', (incomingConn) => {
    clearTimers();
    releaseQueueEntry(code);
    mpState.conn = incomingConn;
    setupConnectionListeners(rivalImgEl, p2ImgEl, roomMode);
    setMpStatus('¡Jugador conectado! Entrando...');
  });

  mpState.peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      if (isQuickMatch) joinRoomByCode(code, roomMode, true, 0, rivalImgEl, p2ImgEl);
      else setMpStatus(`El código ${code} ya está en uso.`);
    } else {
      setMpStatus(`Error de conexión: ${err.type}`);
    }
  });
}

function joinRoomByCode(targetCode, fallbackMode, isQuickMatch, slotIndex, rivalImgEl, p2ImgEl) {
  cleanupPeer(false);
  const code = (targetCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    setMpStatus('Escribe un código de sala (normal o de oleada).');
    return;
  }
  const inferredMode = fallbackMode || (code.startsWith('W') ? 'wave_coop' : 'mp');
  mpState.isHost = false;
  mpState.roomMode = inferredMode;
  setMpStatus(isQuickMatch ? `Buscando sala ${code}...` : `Uniéndose a sala ${code}...`);

  mpState.peer = new Peer({ config: ICE_CONFIG });

  mpState.peer.on('open', () => {
    mpState.conn = mpState.peer.connect(`PBC-SALA-${code}`, { reliable: false });
    setupConnectionListeners(rivalImgEl, p2ImgEl, inferredMode);
  });

  mpState.peer.on('error', (err) => {
    if (isQuickMatch) {
      const slots = inferredMode === 'wave_coop' ? PUBLIC_WAVE_SLOTS : PUBLIC_MATCH_SLOTS;
      const nextIdx = (slotIndex + 1) % slots.length;
      if (nextIdx === 0) hostRoomWithMode(slots[slotIndex], inferredMode, true, rivalImgEl, p2ImgEl);
      else matchRetryTimer = setTimeout(() => joinRoomByCode(slots[nextIdx], inferredMode, true, nextIdx, rivalImgEl, p2ImgEl), 250);
    } else {
      setMpStatus(err.type === 'peer-unavailable' ? `No existe la sala ${code}.` : `Error de red: ${err.type}`);
    }
  });
}

async function searchQuickMatchByMode(desiredMode, rivalImgEl, p2ImgEl) {
  cleanupPeer(false);
  const label = desiredMode === 'wave_coop' ? 'modo oleada' : 'partida rápida';
  if (sessionState.firebaseReady && sessionState.db && sessionState.currentUser && !sessionState.isGuestSession) {
    setMpStatus(`Buscando jugador en ${label}...`);
    try {
      const q = query(collection(sessionState.db, 'match_queue'), where('status', '==', 'waiting'), limit(16));
      const snap = await getDocs(q);
      const now = Date.now();
      const candidate = snap.docs
        .map(d => d.data())
        .find(item => item && item.code && item.hostUid !== sessionState.currentUser.uid && (now - (item.createdAt || 0) < 120000) && (item.mode || 'mp') === desiredMode);

      if (candidate) {
        try { await deleteDoc(doc(sessionState.db, 'match_queue', candidate.code)); } catch (_) {}
        roomCodeInput.value = candidate.code;
        mpState.roomMode = desiredMode;
        joinRoomByCode(candidate.code, desiredMode, false, 0, rivalImgEl, p2ImgEl);
        return;
      }
      const newCode = generateRoomCode(desiredMode === 'wave_coop' ? 'W' : 'N');
      hostRoomWithMode(newCode, desiredMode, true, rivalImgEl, p2ImgEl);
      return;
    } catch (_) {}
  }

  const slots = desiredMode === 'wave_coop' ? PUBLIC_WAVE_SLOTS : PUBLIC_MATCH_SLOTS;
  joinRoomByCode(slots[0], desiredMode, true, 0, rivalImgEl, p2ImgEl);
}

export function initMultiplayerUI(rivalImgEl, p2ImgEl) {
  updatePcModeUI();
  document.getElementById('toggle-mp-btn').onclick = () => setMpPanelVisible(!mpPanelOpen);
  document.getElementById('open-menu-btn').onclick = () => openModeMenu(true);
  document.getElementById('customize-ball-btn').onclick = openBallEditor;
  document.getElementById('switch-account-btn').onclick = switchGoogleAccount;

  if (!uiInitialized) {
    uiInitialized = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (mpState.gameMode === 'mp' || mpState.gameMode === 'wave_coop')) {
        notifyRivalLeavingMatch();
      }
    });

    window.addEventListener('pagehide', () => {
      if (mpState.gameMode === 'mp' || mpState.gameMode === 'wave_coop') {
        notifyRivalLeavingMatch();
      }
    });
  }

  pcModeBtn.onclick = () => {
    mpState.pcControlsEnabled = !mpState.pcControlsEnabled;
    updatePcModeUI();
  };

  document.getElementById('play-wave-solo-btn').onclick = () => {
    cleanupPeer(false);
    modeMenuModal.style.display = 'none';
    waveCallbacks.startWaveMode(false);
  };

  document.getElementById('create-room-btn').onclick = () => {
    createPickerOpen = !createPickerOpen;
    createModePicker.style.display = createPickerOpen ? 'flex' : 'none';
    if (createPickerOpen) setMpStatus('Elige si querés crear sala NORMAL o de OLEADA');
  };

  document.getElementById('create-normal-room-btn').onclick = () => {
    createPickerOpen = false;
    createModePicker.style.display = 'none';
    hostRoomWithMode(generateRoomCode('N'), 'mp', false, rivalImgEl, p2ImgEl);
  };

  document.getElementById('create-wave-room-btn').onclick = () => {
    createPickerOpen = false;
    createModePicker.style.display = 'none';
    hostRoomWithMode(generateRoomCode('W'), 'wave_coop', false, rivalImgEl, p2ImgEl);
  };

  document.getElementById('join-code-btn').onclick = () => {
    joinRoomByCode(roomCodeInput.value.trim(), null, false, 0, rivalImgEl, p2ImgEl);
  };

  document.getElementById('search-match-btn').onclick = () => {
    searchQuickMatchByMode('mp', rivalImgEl, p2ImgEl);
  };

  document.getElementById('search-wave-btn').onclick = () => {
    searchQuickMatchByMode('wave_coop', rivalImgEl, p2ImgEl);
  };

  document.getElementById('play-ai-btn').onclick = () => {
    cleanupPeer(false);
    modeMenuModal.style.display = 'none';
    battleCallbacks.startBattle('ai');
  };
}
