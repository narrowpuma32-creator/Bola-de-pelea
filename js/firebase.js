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
  runTransaction,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAFEQ3gjphCyHnP3WDMVFX7-DozUeYm97U",
  authDomain: "bola-de-pelea.firebaseapp.com",
  projectId: "bola-de-pelea",
  storageBucket: "bola-de-pelea.firebasestorage.app",
  messagingSenderId: "286957245182",
  appId: "1:286957245182:web:f48610c2cd180896650baf",
  measurementId: "G-V349VT12QX"
};

const authModal = document.getElementById('auth-modal');
const authStepLogin = document.getElementById('auth-step-login');
const authStepNick = document.getElementById('auth-step-nick');
const authMsg = document.getElementById('auth-msg');
const accountNameDisplay = document.getElementById('account-name-display');
const menuPlayerTag = document.getElementById('menu-player-tag');
const autosaveStatus = document.getElementById('autosave-status');

export const sessionState = {
  auth: null,
  db: null,
  firebaseReady: false,
  currentUser: null,
  isGuestSession: false,
  hasPermanentNick: false,
  playerNickname: 'INVITADO',
  isSwitchingAccount: false
};

let cloudSaveTimeout = null;
let hooks = {
  onProfileReady: () => {},
  onContextChanged: () => {},
  getSavedBalls: () => [null, null, null, null],
  setSavedBalls: () => {},
  onBeforeAccountSwitch: async () => {}
};

export function registerSessionHooks(newHooks) {
  hooks = { ...hooks, ...newHooks };
}

export function setAutosaveLabel(text, ok = true) {
  if (!autosaveStatus) return;
  autosaveStatus.textContent = text;
  autosaveStatus.style.color = ok ? '#a3f7c2' : '#ffdd59';
}

export function getStorageKeyForUser(user = sessionState.currentUser, guest = sessionState.isGuestSession) {
  if (user && user.uid && !guest) {
    return `peleas_bolas_slots_${user.uid}`;
  }
  return 'peleas_bolas_slots_guest';
}

export function updateAccountBadge() {
  accountNameDisplay.textContent = sessionState.playerNickname;
  menuPlayerTag.textContent = `👤 ${sessionState.playerNickname}`;
  const pLabel = document.getElementById('player-label');
  if (pLabel) pLabel.textContent = sessionState.playerNickname;
}

try {
  const app = initializeApp(firebaseConfig);
  sessionState.auth = getAuth(app);
  sessionState.db = getFirestore(app);
  sessionState.firebaseReady = true;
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
    if (!compactPattern.endsWith(kind)) compactPattern += kind;
    if (!baseSequence.endsWith(ch)) baseSequence += ch;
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

export async function flushCloudSaveNow() {
  const { firebaseReady, db, currentUser, hasPermanentNick, isGuestSession, playerNickname } = sessionState;
  if (!firebaseReady || !db || !currentUser || !hasPermanentNick || isGuestSession) return;
  try {
    const compactBalls = hooks.getSavedBalls().map(b => b || null);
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

export function scheduleCloudSave() {
  setAutosaveLabel('💾 Guardando...');
  const { firebaseReady, db, currentUser, hasPermanentNick, isGuestSession } = sessionState;
  if (!firebaseReady || !db || !currentUser || !hasPermanentNick || isGuestSession) {
    setAutosaveLabel('💾 Guardado local');
    return;
  }
  clearTimeout(cloudSaveTimeout);
  cloudSaveTimeout = setTimeout(flushCloudSaveNow, 450);
}

async function loadCloudProfile(uid) {
  if (!sessionState.firebaseReady || !sessionState.db) return;
  try {
    const snap = await getDoc(doc(sessionState.db, 'users', uid));
    if (snap.exists() && snap.data().nickname) {
      const data = snap.data();
      sessionState.playerNickname = data.nickname;
      sessionState.hasPermanentNick = true;
      sessionState.isGuestSession = false;
      updateAccountBadge();

      if (Array.isArray(data.balls) && data.balls.length === 4) {
        const cleanBalls = data.balls.map(b => b || null);
        hooks.setSavedBalls(cleanBalls);
        localStorage.setItem(getStorageKeyForUser({ uid }, false), JSON.stringify(cleanBalls));
      } else {
        hooks.onContextChanged();
      }

      setAutosaveLabel('💾 Nube sincronizada');
      authModal.style.display = 'none';
      hooks.onProfileReady();
      return;
    }

    sessionState.hasPermanentNick = false;
    sessionState.playerNickname = 'SIN NOMBRE';
    updateAccountBadge();
    hooks.onContextChanged();
    authStepLogin.style.display = 'none';
    authStepNick.style.display = 'flex';
    authMsg.textContent = 'Cuenta conectada. Escribe tu nombre permanente.';
  } catch (err) {
    authMsg.textContent = `Error leyendo perfil: ${err.code || err.message}`;
  }
}

export async function triggerGoogleLoginFlow() {
  if (!sessionState.firebaseReady || !sessionState.auth) {
    authMsg.textContent = 'Error con Firebase.';
    return;
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    authMsg.textContent = 'Abriendo ventana de Google...';
    await signInWithPopup(sessionState.auth, provider);
  } catch (popupErr) {
    if (popupErr.code === 'auth/popup-blocked' || popupErr.code === 'auth/cancelled-popup-request') {
      try {
        authMsg.textContent = 'Redirigiendo a Google...';
        await signInWithRedirect(sessionState.auth, provider);
      } catch (redirectErr) {
        authMsg.textContent = `No se pudo iniciar sesión: ${redirectErr.code || redirectErr.message}`;
      }
    } else {
      authMsg.textContent = `No se pudo iniciar sesión: ${popupErr.code || popupErr.message}`;
    }
  }
}

export async function switchGoogleAccount() {
  await hooks.onBeforeAccountSwitch();
  sessionState.isSwitchingAccount = true;
  sessionState.isGuestSession = false;
  sessionState.hasPermanentNick = false;
  sessionState.playerNickname = 'INVITADO';
  updateAccountBadge();

  if (sessionState.firebaseReady && sessionState.auth && sessionState.auth.currentUser) {
    try { await signOut(sessionState.auth); } catch (_) {}
  }

  document.getElementById('mode-menu-modal').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  authStepLogin.style.display = 'block';
  authStepNick.style.display = 'none';
  authMsg.textContent = 'Selecciona o inicia sesión con otra cuenta de Google.';
  authModal.style.display = 'flex';
  await triggerGoogleLoginFlow();
}

export function initAuthListeners() {
  if (sessionState.firebaseReady && sessionState.auth) {
    getRedirectResult(sessionState.auth).catch((err) => {
      if (err && err.code) authMsg.textContent = `Error al volver de Google: ${err.code}`;
    });

    onAuthStateChanged(sessionState.auth, async (user) => {
      const previousUid = sessionState.currentUser ? sessionState.currentUser.uid : null;
      sessionState.currentUser = user;

      if (user) {
        if (previousUid !== user.uid) {
          sessionState.hasPermanentNick = false;
          sessionState.playerNickname = 'CARGANDO...';
          updateAccountBadge();
        }
        sessionState.isGuestSession = false;
        sessionState.isSwitchingAccount = false;
        await loadCloudProfile(user.uid);
      } else if (!sessionState.isGuestSession) {
        sessionState.hasPermanentNick = false;
        sessionState.playerNickname = 'INVITADO';
        updateAccountBadge();
        hooks.onContextChanged();
        authStepLogin.style.display = 'block';
        authStepNick.style.display = 'none';
        authMsg.textContent = sessionState.isSwitchingAccount ? 'Elige otra cuenta de Google.' : '';
        document.getElementById('mode-menu-modal').style.display = 'none';
        document.getElementById('editor-screen').style.display = 'none';
        document.getElementById('battle-screen').style.display = 'none';
        authModal.style.display = 'flex';
      }
    });
  }

  document.getElementById('google-signin-btn').onclick = triggerGoogleLoginFlow;

  document.getElementById('guest-play-btn').onclick = () => {
    sessionState.isSwitchingAccount = false;
    sessionState.isGuestSession = true;
    sessionState.hasPermanentNick = false;
    sessionState.playerNickname = 'INVITADO';
    updateAccountBadge();
    hooks.onContextChanged();
    setAutosaveLabel('💾 Guardado local');
    authModal.style.display = 'none';
    hooks.onProfileReady();
  };

  document.getElementById('account-pill').onclick = () => {
    if (sessionState.currentUser && sessionState.hasPermanentNick) {
      authMsg.textContent = `Tu nombre "${sessionState.playerNickname}" es permanente y ya está guardado.`;
      return;
    }
    if (!sessionState.currentUser) {
      sessionState.isGuestSession = false;
      authMsg.textContent = '';
      authStepLogin.style.display = 'block';
      authStepNick.style.display = 'none';
      authModal.style.display = 'flex';
    }
  };

  document.getElementById('save-nickname-btn').onclick = async () => {
    if (sessionState.hasPermanentNick) {
      authMsg.textContent = 'Tu nombre ya es permanente y no se puede cambiar.';
      return;
    }
    const check = validatePlayerName(document.getElementById('nickname-input').value);
    if (!check.ok) {
      authMsg.textContent = check.reason;
      return;
    }
    if (!sessionState.firebaseReady || !sessionState.db || !sessionState.currentUser) {
      authMsg.textContent = 'Inicia sesión con Google primero.';
      return;
    }

    const chosenName = check.value;
    authMsg.textContent = 'Comprobando disponibilidad y patrón...';

    try {
      await runTransaction(sessionState.db, async (tx) => {
        const exactRef = doc(sessionState.db, 'nicknames', check.exactId);
        const similarRef = doc(sessionState.db, 'nickname_keys', check.almostSameId);
        const patternRef = doc(sessionState.db, 'nickname_keys', check.patternId);
        const userRef = doc(sessionState.db, 'users', sessionState.currentUser.uid);

        const [exactSnap, similarSnap, patternSnap, userSnap] = await Promise.all([
          tx.get(exactRef),
          tx.get(similarRef),
          tx.get(patternRef),
          tx.get(userRef)
        ]);

        if (userSnap.exists() && userSnap.data().nickname) throw new Error('ALREADY_HAS_NICK');
        if (exactSnap.exists()) throw new Error('NAME_TAKEN');
        if (similarSnap.exists()) throw new Error('SIMILAR_TAKEN');
        if (patternSnap.exists()) throw new Error('PATTERN_TAKEN');

        const payload = { uid: sessionState.currentUser.uid, nickname: chosenName, createdAt: Date.now() };
        tx.set(exactRef, payload);
        tx.set(similarRef, { ...payload, kind: 'similar' });
        tx.set(patternRef, { ...payload, kind: 'pattern' });
        tx.set(userRef, {
          nickname: chosenName,
          locked: true,
          balls: hooks.getSavedBalls(),
          updatedAt: Date.now()
        }, { merge: true });
      });

      sessionState.playerNickname = chosenName;
      sessionState.hasPermanentNick = true;
      updateAccountBadge();
      setAutosaveLabel('💾 Guardado en nube');
      authModal.style.display = 'none';
      hooks.onProfileReady();
    } catch (err) {
      if (err.message === 'NAME_TAKEN') authMsg.textContent = `El nombre "${chosenName}" ya está ocupado por otro jugador.`;
      else if (err.message === 'SIMILAR_TAKEN') authMsg.textContent = `Ya existe un nombre muy parecido a "${chosenName}". Prueba otro.`;
      else if (err.message === 'PATTERN_TAKEN') authMsg.textContent = `Ya existe un nombre con ese mismo patrón de caracteres.`;
      else if (err.message === 'ALREADY_HAS_NICK') await loadCloudProfile(sessionState.currentUser.uid);
      else authMsg.textContent = `Error guardando nombre: ${err.code || err.message}`;
    }
  };
}
