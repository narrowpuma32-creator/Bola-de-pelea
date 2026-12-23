import { sessionState } from './firebase.js';
import { drawCanvas, drawPlayerWeapon, saveCurrentSlot } from './editor.js';
import { mpState, openModeMenu, registerWaveHooks } from './multiplayer.js';
import { TOTAL_WAVES, buildWavePlan } from './waves-data.js';

const MAX_ACTIVE_HEAL_ORBS = 3;
const MAX_TOTAL_HEALS_PER_WAVE = 5;
const LAG_HITBOX_PAD = 5;
const MAX_DPR = 1.5;

const waveScreen = document.getElementById('wave-screen');
const waveCanvas = document.getElementById('wave-canvas');
const wctx = waveCanvas.getContext('2d', { alpha: false });
const waveBanner = document.getElementById('wave-banner');
const waveEndOverlay = document.getElementById('wave-gameover-overlay');
const waveEndTitle = document.getElementById('wave-end-title');
const waveEndSub = document.getElementById('wave-end-sub');
const waveRematchStatus = document.getElementById('wave-rematch-status');
const waveRestartBtn = document.getElementById('wave-restart-btn');
const waveMenuBtn = document.getElementById('wave-menu-btn');

const p1Img = new Image();
const p2Img = new Image();
let remoteSkinLoaded = false;

let bgCacheCanvas = null;
let bgCacheW = 0;
let bgCacheH = 0;

let waveRunning = false;
let animId = null;
let lastNow = 0;
let currentWave = 1;
let enemies = [];
let spawnQueue = [];
let spawnTimer = 0;
let projectiles = [];
let traps = [];
let healOrbs = [];
let waveHealsSpawned = 0;
let healSpawnTimer = 6.5;
let particles = [];
let floatingTexts = [];
let bannerTimer = 0;
let screenShake = 0;
let waveSyncTimer = 0;
let waveSyncSeq = 0;
let lastWaveSyncSeq = 0;
let lastRemoteSyncAt = 0;
let lastSentP2InputAt = 0;
let p2PacketAge = 0;
let lastHudHp1 = -1;
let lastHudHp2 = -1;
let lastHudWave = -1;
let lastHudRemaining = -1;
let nextEntityId = 1;
let nextHealOrbId = 1;
let showHitboxes = false;

let p1 = {};
let p2 = {};

let mouseAimPos = { x: 0, y: 0 };
let hasMouseAim = false;
let swipeTouchId = null;
let swipeStart = { x: 0, y: 0 };
let swipeCurrent = { x: 0, y: 0 };
let joyTouchId = null;
let joyCenter = { x: 0, y: 0 };
let joyPos = { x: 0, y: 0 };
let joyActive = false;
const JOY_MAX_RADIUS = 55;

function lerpVal(a, b, t) {
  return a + (b - a) * t;
}

function resizeWaveCanvas() {
  const cssW = Math.max(1, waveScreen.clientWidth || window.innerWidth || 1);
  const cssH = Math.max(1, waveScreen.clientHeight || window.innerHeight || 1);
  const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);

  waveCanvas.width = Math.round(cssW * dpr);
  waveCanvas.height = Math.round(cssH * dpr);
  wctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  return { width: cssW, height: cssH, dpr };
}

function getWaveLogicalSize() {
  const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  return {
    width: Math.max(1, waveCanvas.width / dpr),
    height: Math.max(1, waveCanvas.height / dpr)
  };
}

function ensureBgCache() {
  const { width: w, height: h } = getWaveLogicalSize();
  if (bgCacheCanvas && bgCacheW === w && bgCacheH === h) return;
  bgCacheW = w;
  bgCacheH = h;
  bgCacheCanvas = document.createElement('canvas');
  bgCacheCanvas.width = Math.max(1, Math.round(w));
  bgCacheCanvas.height = Math.max(1, Math.round(h));
  const bctx = bgCacheCanvas.getContext('2d');
  bctx.fillStyle = '#0e0e16';
  bctx.fillRect(0, 0, w, h);
  bctx.strokeStyle = '#171724';
  bctx.lineWidth = 1;
  bctx.beginPath();
  for (let x = 0; x < w; x += 52) { bctx.moveTo(x, 0); bctx.lineTo(x, h); }
  for (let y = 0; y < h; y += 52) { bctx.moveTo(0, y); bctx.lineTo(w, y); }
  bctx.stroke();
}

function sendWaveFx(kind, x, y, text, color, big = false, shake = 0) {
  if (mpState.gameMode !== 'wave_coop' || mpState.rivalLeftMatch || !mpState.conn || !mpState.conn.open) return;
  const { width: w, height: h } = getWaveLogicalSize();
  try {
    mpState.conn.send({
      type: 'wave_fx',
      kind,
      nx: x / w,
      ny: y / h,
      text,
      color,
      big,
      shake
    });
  } catch (_) {}
}

function showWaveBanner(text, duration = 1.6) {
  waveBanner.textContent = text;
  waveBanner.style.display = 'block';
  bannerTimer = duration;
}

function createAllySkin() {
  const off = document.createElement('canvas');
  off.width = 120; off.height = 120;
  const octx = off.getContext('2d');
  octx.fillStyle = '#1e90ff'; octx.fillRect(0, 0, 120, 120);
  octx.fillStyle = '#ffffff';
  octx.beginPath(); octx.arc(42, 51, 9, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(78, 51, 9, 0, Math.PI * 2); octx.fill();
  octx.fillStyle = '#0c1c36';
  octx.beginPath(); octx.arc(44, 51, 4, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(76, 51, 4, 0, Math.PI * 2); octx.fill();
  return off.toDataURL();
}

function updateWaveHUD(force = false) {
  const myHp = Math.max(0, p1.hp ?? 135);
  const myMaxHp = p1.maxHp || 135;
  const allyHp = Math.max(0, p2.hp ?? 135);
  const allyMaxHp = p2.maxHp || 135;
  const totalRemaining = enemies.length + spawnQueue.length;

  if (!force && myHp === lastHudHp1 && allyHp === lastHudHp2 && currentWave === lastHudWave && totalRemaining === lastHudRemaining) {
    return;
  }

  lastHudHp1 = myHp;
  lastHudHp2 = allyHp;
  lastHudWave = currentWave;
  lastHudRemaining = totalRemaining;

  document.getElementById('wave-p1-label').textContent = sessionState.playerNickname;
  document.getElementById('wave-p1-hp').textContent = myHp.toFixed(1);
  document.getElementById('wave-p1-fill').style.width = `${Math.max(0, (myHp / myMaxHp) * 100)}%`;

  const p2Box = document.getElementById('wave-p2-box');
  if (mpState.gameMode === 'wave_coop') {
    p2Box.style.display = 'block';
    document.getElementById('wave-p2-label').textContent = mpState.rivalNickname || 'COMPAÑERO';
    document.getElementById('wave-p2-hp').textContent = allyHp.toFixed(1);
    document.getElementById('wave-p2-fill').style.width = `${Math.max(0, (allyHp / allyMaxHp) * 100)}%`;
  } else {
    p2Box.style.display = 'none';
  }

  document.getElementById('wave-counter-badge').textContent = `🌊 OLEADA ${currentWave} / ${TOTAL_WAVES}`;
  document.getElementById('wave-enemies-badge').textContent = `Enemigos: ${totalRemaining}`;
}

function updateWaveRematchUI() {
  if (mpState.gameMode !== 'wave_coop') return;
  if (mpState.rivalLeftMatch) {
    waveRestartBtn.disabled = true;
    waveRestartBtn.style.opacity = '0.45';
    waveRematchStatus.textContent = `⚠️ ${mpState.rivalNickname || 'Tu compañero'} se desconectó — seguís jugando solo`;
    return;
  }

  const votes = (mpState.myRematchVoted ? 1 : 0) + (mpState.rivalRematchVoted ? 1 : 0);
  waveRestartBtn.disabled = false;
  waveRestartBtn.style.opacity = '1';
  waveRematchStatus.textContent = `Revancha: ${votes}/2`;
}

function addFloat(x, y, text, color, big = false) {
  if (floatingTexts.length > 18) floatingTexts.shift();
  floatingTexts.push({ x, y, vy: big ? -72 : -50, text, color, big, life: 0.85, maxLife: 0.85 });
}

function addSparks(x, y, color, count = 7) {
  const actual = Math.min(count, Math.max(2, 42 - particles.length));
  for (let i = 0; i < actual; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 80 + Math.random() * 210;
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.24 + Math.random() * 0.16, maxLife: 0.4, color });
  }
}

function applyDashImpulse(unit, angle, boostMult = 1.45, duration = 0.35) {
  const { width: w, height: h } = getWaveLogicalSize();
  const baseSpd = unit.baseSpeed || Math.max(w, h) * 0.34;
  const dashSpd = baseSpd * boostMult;
  unit.vx = Math.cos(angle) * dashSpd;
  unit.vy = Math.sin(angle) * dashSpd;
  unit.dashBoostTimer = duration;
}

function triggerPlayerDash(angle) {
  if (p1.dashCooldown > 0 || p1.hp <= 0) return;
  applyDashImpulse(p1, angle, 1.45, 0.35);
  p1.dashCooldown = 2.6;
  addSparks(p1.x, p1.y, '#70a1ff', 7);
  if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && mpState.conn && mpState.conn.open) {
    try { mpState.conn.send({ type: 'wave_p1_dash', angle }); } catch (_) {}
  }
}

function aimP1ToMouse() {
  if (!waveRunning || !p1.x) return;
  const dx = mouseAimPos.x - p1.x;
  const dy = mouseAimPos.y - p1.y;
  if (Math.hypot(dx, dy) > 2) p1.stickAngle = Math.atan2(dy, dx);
}

function getSwordSegment(entity, angleOverride = null, posOverride = null, pad = 0) {
  const ang = angleOverride !== null ? angleOverride : entity.stickAngle;
  const bx = posOverride ? posOverride.x : entity.x;
  const by = posOverride ? posOverride.y : entity.y;
  const startR = entity.r * 0.7;
  const len = (entity.stickLen || entity.r * 2.2) + pad;
  const width = entity.stickWidth || Math.max(9, entity.r * 0.3);
  const endR = startR + len;
  return {
    startR,
    len,
    endR,
    width,
    x1: bx + Math.cos(ang) * startR,
    y1: by + Math.sin(ang) * startR,
    x2: bx + Math.cos(ang) * endR,
    y2: by + Math.sin(ang) * endR,
    radius: width * 0.68 + pad * 0.5
  };
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
}

function distPointToSweptSegment(px, py, segCurr, segPrev) {
  const dCurr = distToSeg(px, py, segCurr.x1, segCurr.y1, segCurr.x2, segCurr.y2);
  if (!segPrev) return dCurr;
  const mx1 = (segCurr.x1 + segPrev.x1) * 0.5;
  const my1 = (segCurr.y1 + segPrev.y1) * 0.5;
  const mx2 = (segCurr.x2 + segPrev.x2) * 0.5;
  const my2 = (segCurr.y2 + segPrev.y2) * 0.5;
  const dMid = distToSeg(px, py, mx1, my1, mx2, my2);
  return dMid.dist < dCurr.dist ? dMid : dCurr;
}

function segmentsIntersect(a, b) {
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = a.x1 + (a.x2 - a.x1) * t;
    const py = a.y1 + (a.y2 - a.y1) * t;
    const d = distToSeg(px, py, b.x1, b.y1, b.x2, b.y2);
    if (d.dist <= a.radius + b.radius) {
      return { hit: true, x: px, y: py };
    }
  }
  return { hit: false, x: 0, y: 0 };
}

function pickSpawnEdgePoint(r) {
  const { width: w, height: h } = getWaveLogicalSize();
  const edge = Math.floor(Math.random() * 4);
  if (edge === 0) return { x: r + Math.random() * Math.max(10, w - r * 2), y: r + 6 };
  if (edge === 1) return { x: w - r - 6, y: r + Math.random() * Math.max(10, h - r * 2) };
  if (edge === 2) return { x: r + Math.random() * Math.max(10, w - r * 2), y: h - r - 6 };
  return { x: r + 6, y: r + Math.random() * Math.max(10, h - r * 2) };
}

function spawnEnemyInstance(def, customPos = null) {
  const { width: w, height: h } = getWaveLogicalSize();
  const baseR = Math.min(w, h) * 0.065;
  const baseSpd = Math.max(w, h) * 0.28;
  const hpScale = 1 + (currentWave - 1) * 0.055;
  const r = Math.max(14, baseR * (def.rScale || 0.9));
  const pt = customPos || pickSpawnEdgePoint(r);
  const toCenter = Math.atan2(h * 0.5 - pt.y, w * 0.5 - pt.x) + (Math.random() - 0.5) * 0.7;
  const spd = baseSpd * (def.speedScale || 0.85);

  return {
    id: nextEntityId++,
    ...def,
    x: pt.x,
    y: pt.y,
    prevX: pt.x,
    prevY: pt.y,
    vx: Math.cos(toCenter) * spd,
    vy: Math.sin(toCenter) * spd,
    baseSpeed: spd,
    r,
    hp: Math.round(def.hp * hpScale * 10) / 10,
    maxHp: Math.round(def.hp * hpScale * 10) / 10,
    stickAngle: toCenter,
    prevStickAngle: toCenter,
    angularVel: 0,
    stickLen: r * (def.isBoss ? 2.35 : 2.15),
    stickWidth: Math.max(9, r * (def.isBoss ? 0.32 : 0.3)),
    skillTimer: (def.trapCooldown || 2.4) + Math.random() * 0.8,
    swordHitCooldown: 0,
    swordClashCooldown: 0,
    clumsyTimer: 0.35,
    clumsyDir: Math.random() > 0.5 ? 1 : -1,
    animPhase: Math.random() * Math.PI * 2,
    dashBoostTimer: 0,
    invuln: 0
  };
}

function spawnSpiderlingsOnDeath(bossX, bossY) {
  const count = 4;
  for (let i = 0; i < count; i++) {
    const a = (Math.PI * 2 * i) / count;
    const sp = spawnEnemyInstance({
      id: 'spiderling_bite',
      name: 'Arañita',
      role: 'contact',
      trait: 'spider_legs',
      hp: 14,
      rScale: 0.52,
      speedScale: 1.05,
      color: '#e84118',
      eye: '#ffdd59',
      touchDmg: 6.5,
      ability: 'none',
      isBoss: false
    }, { x: bossX + Math.cos(a) * 26, y: bossY + Math.sin(a) * 26 });
    enemies.push(sp);
  }
  addFloat(bossX, bossY - 18, '🕷️ ¡SALEN ARAÑITAS!', '#ff6b81', true);
  sendWaveFx('burst', bossX, bossY - 18, '🕷️ ¡SALEN ARAÑITAS!', '#ff6b81', true, 0);
}

function canSpawnHealOrb() {
  return healOrbs.length < MAX_ACTIVE_HEAL_ORBS && waveHealsSpawned < MAX_TOTAL_HEALS_PER_WAVE;
}

function spawnHealOrb() {
  if (!canSpawnHealOrb()) return false;
  const { width: w, height: h } = getWaveLogicalSize();
  const r = Math.max(15, Math.min(w, h) * 0.036);
  const margin = r + 32;
  const x = margin + Math.random() * Math.max(20, w - margin * 2);
  const y = margin + Math.random() * Math.max(20, h - margin * 2);
  healOrbs.push({ id: nextHealOrbId++, x, y, r, heal: 15, life: 13, pulse: 0 });
  waveHealsSpawned += 1;
  return true;
}

function healPlayerUnit(unit, amount) {
  if (!unit || unit.hp <= 0 || unit.hp >= unit.maxHp) return false;
  const before = unit.hp;
  unit.hp = Math.min(unit.maxHp, Math.round((unit.hp + amount) * 10) / 10);
  const actual = Math.round((unit.hp - before) * 10) / 10;
  if (actual > 0) {
    const txt = `+${actual.toFixed(0)} ❤️`;
    addSparks(unit.x, unit.y, '#ff4757', 7);
    addFloat(unit.x, unit.y - unit.r - 12, txt, '#ff6b81', true);
    sendWaveFx('heal', unit.x, unit.y - unit.r - 12, txt, '#ff6b81', true, 0);
    updateWaveHUD();
    return true;
  }
  return false;
}

function serializeWaveSnapshot() {
  const { width: w, height: h } = getWaveLogicalSize();
  waveSyncSeq += 1;
  return {
    type: 'wave_sync',
    seq: waveSyncSeq,
    wave: currentWave,
    hostState: {
      nx: p1.x / w, ny: p1.y / h, nvx: p1.vx / w, nvy: p1.vy / h,
      stickAngle: p1.stickAngle, hp: p1.hp, dashBoostTimer: p1.dashBoostTimer
    },
    clientHp: p2.hp,
    enemies: enemies.map(e => ({
      id: e.id, name: e.name, role: e.role, trait: e.trait, ability: e.ability, isBoss: !!e.isBoss,
      nx: e.x / w, ny: e.y / h, nvx: (e.vx || 0) / w, nvy: (e.vy || 0) / h,
      r: e.r, hp: e.hp, maxHp: e.maxHp,
      stickAngle: e.stickAngle, stickLen: e.stickLen, stickWidth: e.stickWidth,
      color: e.color, eye: e.eye, touchDmg: e.touchDmg, swordDmg: e.swordDmg || 0, animPhase: e.animPhase || 0
    })),
    projectiles: projectiles.map(pr => ({
      nx: pr.x / w, ny: pr.y / h, nvx: (pr.vx || 0) / w, nvy: (pr.vy || 0) / h,
      r: pr.r, color: pr.color, dmg: pr.dmg
    })),
    traps: traps.map(tr => ({
      nx: tr.x / w, ny: tr.y / h, r: tr.r, life: tr.life
    })),
    healOrbs: healOrbs.map(ho => ({
      id: ho.id, nx: ho.x / w, ny: ho.y / h, r: ho.r, heal: ho.heal, life: ho.life
    }))
  };
}

function applyRemoteWaveSnapshot(data) {
  if (!data || mpState.isHost) return;
  if (typeof data.seq === 'number') {
    if (data.seq <= lastWaveSyncSeq) return;
    lastWaveSyncSeq = data.seq;
  }

  lastRemoteSyncAt = performance.now();

  const { width: w, height: h } = getWaveLogicalSize();
  currentWave = data.wave || currentWave;

  if (typeof data.clientHp === 'number' && Math.abs(data.clientHp - p1.hp) > 0.05) {
    p1.hp = data.clientHp;
  }

  if (data.hostState) {
    const r = p2.r || 16;
    const allyX = Math.max(r, Math.min(w - r, data.hostState.nx * w));
    const allyY = Math.max(r, Math.min(h - r, data.hostState.ny * h));
    p2.tx = allyX;
    p2.ty = allyY;
    p2.vx = (data.hostState.nvx || 0) * w;
    p2.vy = (data.hostState.nvy || 0) * h;
    p2.prevStickAngle = p2.stickAngle;
    p2.stickAngle = data.hostState.stickAngle;
    if (typeof data.hostState.hp === 'number') p2.hp = data.hostState.hp;
    p2.dashBoostTimer = data.hostState.dashBoostTimer || 0;
  }

  const existingById = new Map(enemies.map(item => [item.id, item]));
  enemies = (data.enemies || []).map(e => {
    const prev = existingById.get(e.id);
    const tx = e.nx * w;
    const ty = e.ny * h;
    return {
      ...e,
      x: prev ? prev.x : tx,
      y: prev ? prev.y : ty,
      tx,
      ty,
      vx: (e.nvx || 0) * w,
      vy: (e.nvy || 0) * h,
      snapAge: 0
    };
  });
  projectiles = (data.projectiles || []).map(pr => ({
    ...pr,
    x: pr.nx * w,
    y: pr.ny * h,
    vx: (pr.nvx || 0) * w,
    vy: (pr.nvy || 0) * h,
    life: 1.5
  }));
  traps = (data.traps || []).map(tr => ({ ...tr, x: tr.nx * w, y: tr.ny * h }));
  healOrbs = (data.healOrbs || []).map((ho, idx) => ({
    ...ho,
    id: ho.id ?? idx + 1,
    x: ho.nx * w,
    y: ho.ny * h,
    pulse: 0
  }));

  if (p1.hp <= 0 && p2.hp <= 0 && waveRunning) {
    finishWaveGame(false, `Ambos cayeron en la oleada ${currentWave}`);
  }
  updateWaveHUD();
}

function loadWave(waveNum) {
  currentWave = waveNum;
  projectiles = [];
  traps = [];
  enemies = [];
  waveHealsSpawned = 0;
  healSpawnTimer = 5.5;
  const plan = buildWavePlan(currentWave);

  const initialCount = Math.min(2, plan.length);
  for (let i = 0; i < initialCount; i++) {
    enemies.push(spawnEnemyInstance(plan[i]));
  }
  spawnQueue = plan.slice(initialCount);
  spawnTimer = 1.65;

  const boss = plan.find(e => e.isBoss);
  showWaveBanner(boss ? `⚠️ OLEADA ${currentWave} - ¡JEFE: ${boss.name}!` : `🌊 OLEADA ${currentWave} / ${TOTAL_WAVES}`, 1.7);
  updateWaveHUD(true);
}

export function startWaveMode(coop = false) {
  mpState.gameMode = coop ? 'wave_coop' : 'wave_solo';
  mpState.myRematchVoted = false;
  mpState.rivalRematchVoted = false;
  mpState.rivalLeftMatch = false;
  waveSyncSeq = 0;
  lastWaveSyncSeq = 0;
  lastRemoteSyncAt = performance.now();
  lastSentP2InputAt = 0;
  p2PacketAge = 0;
  lastHudHp1 = -1;
  lastHudHp2 = -1;
  lastHudWave = -1;
  lastHudRemaining = -1;

  saveCurrentSlot(true);
  p1Img.src = drawCanvas.toDataURL();
  if (!coop) {
    p2Img.src = createAllySkin();
    remoteSkinLoaded = true;
    mpState.rivalNickname = 'ALIADO';
  } else if (!remoteSkinLoaded) {
    const domRival = document.getElementById('rival-skin-img');
    if (domRival && domRival.src) {
      p2Img.src = domRival.src;
    } else {
      p2Img.src = createAllySkin();
    }
  }

  document.getElementById('mode-menu-modal').style.display = 'none';
  document.getElementById('editor-screen').style.display = 'none';
  document.getElementById('battle-screen').style.display = 'none';
  waveEndOverlay.style.display = 'none';
  waveScreen.style.display = 'block';

  const { width: w, height: h } = resizeWaveCanvas();
  ensureBgCache();

  const r = Math.min(w, h) * 0.085;
  const spd = Math.max(w, h) * 0.34;
  const ang1 = -0.35;
  const ang2 = Math.PI + 0.35;

  const startX1 = w * 0.25;
  const startY1 = h * 0.45;
  const startX2 = w * 0.75;
  const startY2 = h * 0.55;

  p1 = {
    x: startX1, y: startY1, prevX: startX1, prevY: startY1, tx: startX1, ty: startY1,
    vx: Math.cos(ang1) * spd, vy: Math.sin(ang1) * spd,
    baseSpeed: spd, r, hp: 135, maxHp: 135, stickAngle: 0, prevStickAngle: 0, angularVel: 0,
    stickLen: r * 2.35, stickWidth: Math.max(9, r * 0.3), dashCooldown: 0, dashBoostTimer: 0,
    invuln: 0, rootTimer: 0, img: p1Img, color: '#2ed573'
  };

  p2 = {
    x: startX2, y: startY2, prevX: startX2, prevY: startY2, tx: startX2, ty: startY2,
    vx: Math.cos(ang2) * spd, vy: Math.sin(ang2) * spd,
    baseSpeed: spd, r, hp: 135, maxHp: 135, stickAngle: Math.PI, prevStickAngle: Math.PI, angularVel: 0,
    stickLen: r * 2.35, stickWidth: Math.max(9, r * 0.3), dashCooldown: 0, dashBoostTimer: 0,
    invuln: 0, rootTimer: 0, img: p2Img, color: '#1e90ff'
  };

  if (!hasMouseAim) mouseAimPos = { x: w * 0.5, y: h * 0.5 };
  healOrbs = [];
  waveHealsSpawned = 0;
  healSpawnTimer = 5.5;
  particles = [];
  floatingTexts = [];
  nextEntityId = 1;
  nextHealOrbId = 1;
  screenShake = 0;
  waveSyncTimer = 0;
  swipeTouchId = null;
  joyTouchId = null;
  joyActive = false;

  loadWave(1);
  waveRunning = true;
  lastNow = performance.now();
  if (animId) cancelAnimationFrame(animId);
  animId = requestAnimationFrame(waveLoop);
}

function finishWaveGame(victory, reasonText = '') {
  waveRunning = false;
  if (animId) {
    cancelAnimationFrame(animId);
    animId = null;
  }
  waveEndTitle.textContent = victory ? '🏆 ¡30 OLEADAS COMPLETADAS!' : '💀 ¡DERROTA EN OLEADAS!';
  waveEndTitle.style.color = victory ? '#2ed573' : '#ff4757';
  waveEndSub.textContent = reasonText || `Derrotado en la oleada ${currentWave} de ${TOTAL_WAVES}`;

  if (mpState.gameMode === 'wave_coop') {
    updateWaveRematchUI();
  } else {
    waveRestartBtn.disabled = false;
    waveRestartBtn.style.opacity = '1';
    waveRematchStatus.textContent = '';
  }

  waveEndOverlay.style.display = 'flex';
}

function damagePlayerUnit(unit, dmg, label = '') {
  if (!unit || unit.hp <= 0 || unit.invuln > 0) return;
  unit.hp = Math.max(0, Math.round((unit.hp - dmg) * 10) / 10);
  unit.invuln = 0.45;
  screenShake = 6;
  const txt = `${label}-${dmg.toFixed(1)}`;
  addSparks(unit.x, unit.y, '#ff4757', 7);
  addFloat(unit.x, unit.y - unit.r - 10, txt, '#ff6b81', false);
  sendWaveFx('hit_player', unit.x, unit.y - unit.r - 10, txt, '#ff6b81', false, 5);
  updateWaveHUD();

  const bothDead = mpState.gameMode === 'wave_coop' ? (p1.hp <= 0 && p2.hp <= 0) : (p1.hp <= 0);
  if (bothDead && waveRunning) {
    finishWaveGame(false, mpState.gameMode === 'wave_coop' ? `Ambos cayeron en la oleada ${currentWave}` : `Derrotado en la oleada ${currentWave}`);
  }
}

function damageEnemyUnit(enemy, dmg, isCrit) {
  if (enemy.invuln > 0) return;
  enemy.hp = Math.round((enemy.hp - dmg) * 10) / 10;
  enemy.invuln = 0.16;
  const txt = isCrit ? `💥 -${dmg.toFixed(1)}` : `-${dmg.toFixed(1)}`;
  const col = isCrit ? '#ffdd59' : '#7bed9f';
  addSparks(enemy.x, enemy.y, isCrit ? '#ffdd59' : '#ffa502', isCrit ? 9 : 5);
  addFloat(enemy.x, enemy.y - enemy.r - 8, txt, col, isCrit);
  sendWaveFx('hit_enemy', enemy.x, enemy.y - enemy.r - 8, txt, col, isCrit, isCrit ? 4 : 0);

  if (enemy.hp <= 0) {
    addSparks(enemy.x, enemy.y, enemy.color, enemy.isBoss ? 14 : 8);
    if (enemy.id === 'boss_spider' || enemy.id === 'boss_venom_queen') {
      spawnSpiderlingsOnDeath(enemy.x, enemy.y);
    }
    const idx = enemies.indexOf(enemy);
    if (idx !== -1) enemies.splice(idx, 1);
    updateWaveHUD();
  }
}

function spawnOrb(x, y, angle, speed, color, dmg, r = 7) {
  projectiles.push({
    x, y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    r, color, dmg, life: 3.0
  });
}

function resolveBallToBallCollision(a, b, isAllies = false) {
  if (!a || !b || a.hp <= 0 || b.hp <= 0 || isAllies) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const minDist = a.r + b.r + 3;
  if (dist > 0 && dist < minDist) {
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = (minDist - dist) * 0.55;
    a.x -= nx * overlap;
    a.y -= ny * overlap;
    b.x += nx * overlap;
    b.y += ny * overlap;

    const rvx = b.vx - a.vx;
    const rvy = b.vy - a.vy;
    const velAlongNormal = rvx * nx + rvy * ny;
    if (velAlongNormal < 0) {
      const impulse = -velAlongNormal * 0.72;
      a.vx -= nx * impulse;
      a.vy -= ny * impulse;
      b.vx += nx * impulse;
      b.vy += ny * impulse;
    }
  }
}

function enemyHasSword(en) {
  return en.role === 'clumsy_sword' || en.role === 'poke_weapon' || en.isBoss;
}

function updateEnemyAIAndAbility(en, dt) {
  const { width: w, height: h } = getWaveLogicalSize();
  en.animPhase = (en.animPhase || 0) + dt * 5;
  if (en.swordHitCooldown > 0) en.swordHitCooldown = Math.max(0, en.swordHitCooldown - dt);
  if (en.swordClashCooldown > 0) en.swordClashCooldown = Math.max(0, en.swordClashCooldown - dt);

  en.prevStickAngle = en.stickAngle;

  const targets = [];
  if (p1.hp > 0) targets.push(p1);
  if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && p2.hp > 0) targets.push(p2);
  const nearest = targets.sort((a, b) => Math.hypot(a.x - en.x, a.y - en.y) - Math.hypot(b.x - en.x, b.y - en.y))[0];
  const aimAngle = nearest ? Math.atan2(nearest.y - en.y, nearest.x - en.x) : en.stickAngle;

  if (en.role === 'clumsy_sword') {
    en.clumsyTimer -= dt;
    if (en.clumsyTimer <= 0) {
      en.clumsyTimer = 0.25 + Math.random() * 0.45;
      en.clumsyDir = Math.random() < 0.25 ? -en.clumsyDir : en.clumsyDir;
    }
    en.stickAngle += en.clumsyDir * 2.2 * dt + (Math.random() - 0.5) * 0.12;
  } else if (en.role === 'poke_weapon' || en.isBoss) {
    let diff = aimAngle - en.stickAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    en.stickAngle += diff * Math.min(1, dt * 6.5);
  } else {
    en.stickAngle += 2.4 * dt;
  }

  let angDiff = en.stickAngle - en.prevStickAngle;
  while (angDiff > Math.PI) angDiff -= Math.PI * 2;
  while (angDiff < -Math.PI) angDiff += Math.PI * 2;
  en.angularVel = Math.abs(angDiff) / Math.max(0.001, dt);

  en.skillTimer -= dt;
  if (en.skillTimer <= 0 && nearest) {
    const orbSpd = Math.max(w, h) * 0.44;
    if (en.ability === 'fire_orb' || en.ability === 'frost_orb' || en.ability === 'void_orb' || en.ability === 'fast_arrow' || en.ability === 'ember_shot') {
      spawnOrb(en.x, en.y, aimAngle, orbSpd, en.orbColor || '#ff9f43', en.orbDmg || 7, en.ability === 'fast_arrow' ? 6 : 8);
      en.skillTimer = 2.4;
    } else if (en.ability === 'volt_orb') {
      spawnOrb(en.x, en.y, aimAngle, orbSpd * 1.18, en.orbColor || '#ffdd59', en.orbDmg || 7.5, 7);
      en.skillTimer = 1.9;
    } else if (en.ability === 'twin_orb') {
      spawnOrb(en.x, en.y, aimAngle - 0.16, orbSpd, en.orbColor || '#a29bfe', en.orbDmg || 6, 7.5);
      spawnOrb(en.x, en.y, aimAngle + 0.16, orbSpd, en.orbColor || '#a29bfe', en.orbDmg || 6, 7.5);
      en.skillTimer = 2.8;
    } else if (en.ability === 'nova_ring' || en.ability === 'spore_burst' || en.ability === 'thorn_nova' || en.ability === 'flame_ring') {
      const count = en.isBoss ? 8 : 5;
      for (let i = 0; i < count; i++) {
        spawnOrb(en.x, en.y, (Math.PI * 2 * i) / count, orbSpd * 0.78, en.orbColor || '#00cec9', en.orbDmg || 7, 7);
      }
      en.skillTimer = en.isBoss ? 3.2 : 3.4;
    } else if (en.ability === 'quick_dash' || en.ability === 'viper_dash' || en.ability === 'phase_dash' || en.ability === 'slam_dash' || en.ability === 'bounce_surge') {
      applyDashImpulse(en, aimAngle, 1.38, 0.32);
      addSparks(en.x, en.y, en.color, 7);
      en.skillTimer = 2.6;
    } else if (en.ability === 'spider_trap_swarm') {
      traps.push({ x: nearest.x, y: nearest.y, r: Math.max(22, en.r * 0.75), life: 3.4, dmg: 6.5 });
      addFloat(nearest.x, nearest.y - 16, '🕸️ ¡TELARAÑA!', '#dfe6e9', false);
      en.skillTimer = en.trapCooldown || 5.4;
    } else if (en.ability === 'blade_storm' || en.ability === 'arcane_barrage' || en.ability === 'slime_split_orbs' || en.ability === 'void_nova' || en.ability === 'supreme_barrage') {
      for (let k = -1; k <= 1; k++) {
        spawnOrb(en.x, en.y, aimAngle + k * 0.24, orbSpd * 0.9, '#ffdd59', 8.5, 8);
      }
      en.skillTimer = en.trapCooldown || 3.2;
    } else {
      en.skillTimer = 2.6;
    }
  }
}

function stepBounceEntity(ent, dt, minRatio = 0.34) {
  const { width: w, height: h } = getWaveLogicalSize();
  const targetSpd = ent.baseSpeed || (Math.max(w, h) * minRatio);

  ent.prevX = ent.x;
  ent.prevY = ent.y;

  if (ent.rootTimer > 0) {
    ent.rootTimer = Math.max(0, ent.rootTimer - dt);
    ent.vx *= 0.72;
    ent.vy *= 0.72;
  }

  if (ent.dashBoostTimer !== undefined && ent.dashBoostTimer > 0) {
    ent.dashBoostTimer = Math.max(0, ent.dashBoostTimer - dt);
  }

  ent.x += ent.vx * dt;
  ent.y += ent.vy * dt;

  const spd = Math.hypot(ent.vx, ent.vy);
  if (ent.rootTimer <= 0) {
    const dirX = spd > 0.01 ? ent.vx / spd : Math.cos(ent.stickAngle || 0);
    const dirY = spd > 0.01 ? ent.vy / spd : Math.sin(ent.stickAngle || 0);
    const desiredSpd = (ent.dashBoostTimer && ent.dashBoostTimer > 0) ? targetSpd * 1.45 : targetSpd;
    const settleRate = Math.min(1, dt * ((ent.dashBoostTimer && ent.dashBoostTimer > 0) ? 4 : 11));
    const nextSpd = spd + (desiredSpd - spd) * settleRate;
    ent.vx = dirX * nextSpd;
    ent.vy = dirY * nextSpd;
  }

  if (ent.x - ent.r < 0) { ent.x = ent.r; ent.vx = Math.abs(ent.vx); }
  else if (ent.x + ent.r > w) { ent.x = w - ent.r; ent.vx = -Math.abs(ent.vx); }
  if (ent.y - ent.r < 0) { ent.y = ent.r; ent.vy = Math.abs(ent.vy); }
  else if (ent.y + ent.r > h) { ent.y = h - ent.r; ent.vy = -Math.abs(ent.vy); }

  if (ent.dashCooldown !== undefined && ent.dashCooldown > 0) ent.dashCooldown = Math.max(0, ent.dashCooldown - dt);
  if (ent.invuln !== undefined && ent.invuln > 0) ent.invuln = Math.max(0, ent.invuln - dt);
}

function resolveSwordCombat(playerUnit, en, isRemotePlayer = false) {
  if (!playerUnit || playerUnit.hp <= 0 || !en || en.hp <= 0) return;

  const pad = isRemotePlayer ? LAG_HITBOX_PAD : 0;
  const pSword = getSwordSegment(playerUnit, null, null, pad);
  const pSwordPrev = getSwordSegment(playerUnit, playerUnit.prevStickAngle, { x: playerUnit.prevX ?? playerUnit.x, y: playerUnit.prevY ?? playerUnit.y }, pad);
  const eHasSword = enemyHasSword(en);
  const eSword = eHasSword ? getSwordSegment(en) : null;

  if (eSword && (en.swordClashCooldown || 0) <= 0) {
    const clash = segmentsIntersect(pSword, eSword);
    if (clash.hit) {
      en.swordClashCooldown = 0.25;
      en.stickAngle += (en.clumsyDir || 1) * 0.45;
      addSparks(clash.x, clash.y, '#ffdd59', 7);
      addFloat(clash.x, clash.y - 10, '⚔️ CHOQUE', '#ffdd59', false);
      sendWaveFx('clash', clash.x, clash.y - 10, '⚔️ CHOQUE', '#ffdd59', false, 0);
    }
  }

  if (en.invuln <= 0) {
    const hitBody = distPointToSweptSegment(en.x, en.y, pSword, pSwordPrev);
    if (hitBody.dist <= en.r + pSword.radius + pad) {
      const isCrit = playerUnit.dashBoostTimer > 0 || hitBody.t > 0.75 || Math.random() < 0.22;
      const dmg = Math.round((12 + Math.random() * 4) * (isCrit ? 1.7 : 1) * 10) / 10;
      const ka = Math.atan2(en.y - playerUnit.y, en.x - playerUnit.x);
      en.vx = Math.cos(ka) * (en.baseSpeed || 140) * 1.25;
      en.vy = Math.sin(ka) * (en.baseSpeed || 140) * 1.25;
      damageEnemyUnit(en, dmg, isCrit);
    }
  }

  if (enemies.includes(en) && playerUnit.invuln <= 0) {
    if ((en.touchDmg || 0) > 0 && Math.hypot(playerUnit.x - en.x, playerUnit.y - en.y) <= playerUnit.r + en.r + pad) {
      const ka = Math.atan2(playerUnit.y - en.y, playerUnit.x - en.x);
      playerUnit.vx = Math.cos(ka) * (playerUnit.baseSpeed || 160) * 1.3;
      playerUnit.vy = Math.sin(ka) * (playerUnit.baseSpeed || 160) * 1.3;
      damagePlayerUnit(playerUnit, en.touchDmg, '');
      return;
    }

    if (eSword && (en.swordDmg || 0) > 0 && (en.swordHitCooldown || 0) <= 0) {
      const hitPlayer = distToSeg(playerUnit.x, playerUnit.y, eSword.x1, eSword.y1, eSword.x2, eSword.y2);
      if (hitPlayer.dist <= playerUnit.r + eSword.radius + pad) {
        en.swordHitCooldown = 0.55;
        damagePlayerUnit(playerUnit, en.swordDmg, '⚔️');
      }
    }
  }
}

function checkPlayerWeaponDestroysProjectile(attacker, pr, isRemotePlayer = false) {
  if (attacker.hp <= 0) return false;
  const pad = isRemotePlayer ? LAG_HITBOX_PAD : 0;
  const sword = getSwordSegment(attacker, null, null, pad);
  const swordPrev = getSwordSegment(attacker, attacker.prevStickAngle, { x: attacker.prevX ?? attacker.x, y: attacker.prevY ?? attacker.y }, pad);
  const hit = distPointToSweptSegment(pr.x, pr.y, sword, swordPrev);
  if (hit.dist <= pr.r + sword.radius + 3 + pad) {
    addSparks(pr.x, pr.y, pr.color || '#ffdd59', 7);
    addFloat(pr.x, pr.y - 8, '⚔️ BLOQUEADO', '#ffdd59', false);
    sendWaveFx('block', pr.x, pr.y - 8, '⚔️ BLOQUEADO', '#ffdd59', false, 0);
    return true;
  }
  return false;
}

function drawEntityTrait(ball) {
  const r = ball.r;
  const wave = Math.sin(ball.animPhase || 0);
  wctx.save();
  wctx.translate(ball.x, ball.y);

  if (ball.trait === 'ears' || ball.trait === 'ears_bat') {
    const spread = ball.trait === 'ears_bat' ? r * 1.15 : r * 0.75;
    const hEar = ball.trait === 'ears_bat' ? r * 0.72 : r * 0.48;
    wctx.fillStyle = ball.color || '#7bed9f';
    wctx.strokeStyle = '#14141e';
    wctx.lineWidth = 2;
    [-1, 1].forEach(dir => {
      wctx.beginPath();
      wctx.moveTo(dir * r * 0.35, -r * 0.75);
      wctx.lineTo(dir * spread, -r * 0.75 - hEar + wave * 2);
      wctx.lineTo(dir * r * 0.85, -r * 0.35);
      wctx.closePath();
      wctx.fill();
      wctx.stroke();

      if (ball.trait === 'ears_bat') {
        wctx.beginPath();
        wctx.moveTo(dir * r * 0.88, -r * 0.1);
        wctx.lineTo(dir * r * 1.52, -r * 0.45 + wave * 4);
        wctx.lineTo(dir * r * 1.38, r * 0.12);
        wctx.lineTo(dir * r * 0.92, r * 0.25);
        wctx.closePath();
        wctx.fill();
        wctx.stroke();
      }
    });
  } else if (ball.trait === 'horns' || ball.trait === 'horns_broken') {
    wctx.fillStyle = '#f5cd79';
    wctx.strokeStyle = '#2d2214';
    wctx.lineWidth = 2;
    wctx.beginPath();
    wctx.moveTo(-r * 0.45, -r * 0.78);
    wctx.lineTo(-r * 0.82, -r * 1.35);
    wctx.lineTo(-r * 0.15, -r * 0.92);
    wctx.closePath();
    wctx.fill(); wctx.stroke();

    const rightTipY = ball.trait === 'horns_broken' ? -r * 1.05 : -r * 1.35;
    wctx.beginPath();
    wctx.moveTo(r * 0.45, -r * 0.78);
    wctx.lineTo(r * 0.82, rightTipY);
    wctx.lineTo(r * 0.15, -r * 0.92);
    wctx.closePath();
    wctx.fill(); wctx.stroke();
  } else if (ball.trait === 'hat_mage') {
    wctx.fillStyle = '#5f27cd';
    wctx.strokeStyle = '#1e1035';
    wctx.lineWidth = 2;
    wctx.beginPath();
    wctx.moveTo(-r * 1.12, -r * 0.72);
    wctx.lineTo(r * 1.12, -r * 0.72);
    wctx.lineTo(r * 0.55, -r * 0.98);
    wctx.lineTo(wave * 3, -r * 1.72);
    wctx.lineTo(-r * 0.55, -r * 0.98);
    wctx.closePath();
    wctx.fill(); wctx.stroke();

    wctx.fillStyle = '#ffdd59';
    wctx.beginPath();
    wctx.arc(wave * 3, -r * 1.72, 3.5, 0, Math.PI * 2);
    wctx.fill();
  } else if (ball.trait === 'crown') {
    wctx.fillStyle = '#ffdd59';
    wctx.strokeStyle = '#4b3800';
    wctx.lineWidth = 2;
    wctx.beginPath();
    wctx.moveTo(-r * 0.75, -r * 0.8);
    wctx.lineTo(-r * 0.85, -r * 1.38);
    wctx.lineTo(-r * 0.35, -r * 1.05);
    wctx.lineTo(0, -r * 1.52);
    wctx.lineTo(r * 0.35, -r * 1.05);
    wctx.lineTo(r * 0.85, -r * 1.38);
    wctx.lineTo(r * 0.75, -r * 0.8);
    wctx.closePath();
    wctx.fill(); wctx.stroke();

    wctx.fillStyle = '#ff4757';
    wctx.beginPath();
    wctx.arc(0, -r * 1.02, 3.2, 0, Math.PI * 2);
    wctx.fill();
  } else if (ball.trait === 'spikes' || ball.trait === 'crest') {
    wctx.fillStyle = '#dfe6e9';
    wctx.strokeStyle = '#1e272e';
    wctx.lineWidth = 1.8;
    const angles = ball.trait === 'crest' ? [-Math.PI / 2] : [-Math.PI * 0.78, -Math.PI * 0.5, -Math.PI * 0.22, Math.PI * 0.5];
    angles.forEach(a => {
      wctx.beginPath();
      wctx.moveTo(Math.cos(a - 0.2) * r, Math.sin(a - 0.2) * r);
      wctx.lineTo(Math.cos(a) * (r * 1.38), Math.sin(a) * (r * 1.38));
      wctx.lineTo(Math.cos(a + 0.2) * r, Math.sin(a + 0.2) * r);
      wctx.closePath();
      wctx.fill(); wctx.stroke();
    });
  } else if (ball.trait === 'spider_legs') {
    wctx.strokeStyle = ball.color || '#2d3436';
    wctx.lineWidth = Math.max(2, r * 0.14);
    [-0.45, -0.1, 0.25, 0.55].forEach((offset, idx) => {
      const swing = Math.sin((ball.animPhase || 0) + idx) * 3;
      [-1, 1].forEach(side => {
        wctx.beginPath();
        wctx.moveTo(side * r * 0.85, r * offset);
        wctx.lineTo(side * r * 1.42, r * (offset - 0.2) + swing);
        wctx.lineTo(side * r * 1.56, r * (offset + 0.25) - swing);
        wctx.stroke();
      });
    });
  }

  wctx.restore();
}

function drawWeaponHitbox(entity, strokeColor = '#ff4757') {
  const seg = getSwordSegment(entity);
  wctx.save();
  wctx.strokeStyle = strokeColor;
  wctx.lineWidth = Math.max(2, seg.radius * 2);
  wctx.lineCap = 'round';
  wctx.globalAlpha = 0.28;
  wctx.beginPath();
  wctx.moveTo(seg.x1, seg.y1);
  wctx.lineTo(seg.x2, seg.y2);
  wctx.stroke();

  wctx.globalAlpha = 0.92;
  wctx.lineWidth = 1.6;
  wctx.strokeStyle = '#ffffff';
  wctx.strokeRect(
    Math.min(seg.x1, seg.x2) - seg.radius,
    Math.min(seg.y1, seg.y2) - seg.radius,
    Math.abs(seg.x2 - seg.x1) + seg.radius * 2,
    Math.abs(seg.y2 - seg.y1) + seg.radius * 2
  );
  wctx.restore();
}

function drawSwordVisual(ball, isEnemy = false) {
  drawPlayerWeapon(wctx, ball, {
    isEnemy,
    glowOnDash: !isEnemy,
    shadowBlur: 12
  });

  if (showHitboxes) {
    drawWeaponHitbox(ball, isEnemy ? '#ff4757' : '#2ed573');
  }
}

function drawHealOrb(ho) {
  const pulseR = ho.r + Math.sin(ho.pulse || 0) * 2.2;
  wctx.save();
  wctx.translate(ho.x, ho.y);

  wctx.beginPath();
  wctx.arc(0, 0, pulseR, 0, Math.PI * 2);
  wctx.fillStyle = 'rgba(255, 71, 87, 0.34)';
  wctx.fill();
  wctx.lineWidth = 2.5;
  wctx.strokeStyle = 'rgba(255, 107, 129, 0.9)';
  wctx.stroke();

  const s = pulseR * 0.42;
  wctx.fillStyle = '#ff4757';
  wctx.strokeStyle = '#ffffff';
  wctx.lineWidth = 1.4;
  wctx.beginPath();
  wctx.moveTo(0, s * 0.85);
  wctx.bezierCurveTo(-s * 1.4, -s * 0.1, -s * 0.9, -s * 1.25, 0, -s * 0.45);
  wctx.bezierCurveTo(s * 0.9, -s * 1.25, s * 1.4, -s * 0.1, 0, s * 0.85);
  wctx.closePath();
  wctx.fill();
  wctx.stroke();

  if (showHitboxes) {
    wctx.strokeStyle = '#ff6b81';
    wctx.lineWidth = 1.5;
    wctx.setLineDash([4, 3]);
    wctx.beginPath();
    wctx.arc(0, 0, ho.r, 0, Math.PI * 2);
    wctx.stroke();
  }

  wctx.restore();
}

function drawBallWithStick(ball, label, isEnemy = false) {
  if (!isEnemy) {
    drawSwordVisual(ball, false);
  } else {
    drawEntityTrait(ball);
    if (enemyHasSword(ball)) {
      drawSwordVisual(ball, true);
    }
  }

  wctx.save();
  if (ball.invuln > 0 && Math.floor(ball.invuln * 20) % 2 === 0) wctx.globalAlpha = 0.5;
  wctx.beginPath();
  wctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  wctx.closePath();
  wctx.clip();
  if (ball.img && ball.img.complete && ball.img.naturalWidth > 0) {
    wctx.drawImage(ball.img, ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
  } else {
    wctx.fillStyle = ball.color || '#ff4757';
    wctx.fillRect(ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);

    if (ball.isBoss) {
      wctx.strokeStyle = 'rgba(255, 221, 89, 0.35)';
      wctx.lineWidth = 2;
      wctx.beginPath();
      wctx.arc(ball.x, ball.y, ball.r * 0.65, 0, Math.PI * 2);
      wctx.stroke();
    }

    wctx.fillStyle = ball.eye || '#ffffff';
    wctx.beginPath();
    wctx.arc(ball.x - ball.r * 0.32, ball.y - ball.r * 0.12, ball.r * 0.16, 0, Math.PI * 2);
    wctx.arc(ball.x + ball.r * 0.32, ball.y - ball.r * 0.12, ball.r * 0.16, 0, Math.PI * 2);
    wctx.fill();
  }
  wctx.restore();

  wctx.beginPath();
  wctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  wctx.strokeStyle = ball.isBoss ? '#ffdd59' : ball.color;
  wctx.lineWidth = ball.isBoss ? 4 : 3;
  wctx.stroke();

  if (showHitboxes) {
    wctx.save();
    wctx.strokeStyle = isEnemy ? '#ff6b81' : '#7bed9f';
    wctx.lineWidth = 1.6;
    wctx.setLineDash([4, 3]);
    wctx.beginPath();
    wctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    wctx.stroke();
    wctx.restore();
  }

  if (isEnemy) {
    const bw = ball.r * 2;
    const bh = 5;
    const pct = Math.max(0, ball.hp / ball.maxHp);
    wctx.fillStyle = 'rgba(0,0,0,0.65)';
    wctx.fillRect(ball.x - ball.r, ball.y - ball.r - 11, bw, bh);
    wctx.fillStyle = ball.isBoss ? '#ffdd59' : '#ff4757';
    wctx.fillRect(ball.x - ball.r, ball.y - ball.r - 11, bw * pct, bh);
  }

  if (label) {
    wctx.save();
    wctx.font = ball.isBoss ? '900 12px sans-serif' : '700 10px sans-serif';
    wctx.textAlign = 'center';
    wctx.strokeStyle = '#000';
    wctx.lineWidth = 3;
    wctx.strokeText(label, ball.x, ball.y - ball.r - (isEnemy ? 16 : 8));
    wctx.fillStyle = '#fff';
    wctx.fillText(label, ball.x, ball.y - ball.r - (isEnemy ? 16 : 8));
    wctx.restore();
  }
}

function drawWaveControlsUI() {
  const { width: w, height: h } = getWaveLogicalSize();

  wctx.save();
  wctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  wctx.setLineDash([8, 8]);
  wctx.beginPath();
  wctx.moveTo(w * 0.5, 0);
  wctx.lineTo(w * 0.5, h);
  wctx.stroke();
  wctx.restore();

  if (mpState.pcControlsEnabled && hasMouseAim) {
    wctx.save();
    wctx.strokeStyle = p1.dashCooldown <= 0 ? 'rgba(112, 161, 255, 0.6)' : 'rgba(255, 255, 255, 0.22)';
    wctx.lineWidth = 2;
    wctx.beginPath();
    wctx.arc(mouseAimPos.x, mouseAimPos.y, 12, 0, Math.PI * 2);
    wctx.moveTo(mouseAimPos.x - 18, mouseAimPos.y);
    wctx.lineTo(mouseAimPos.x + 18, mouseAimPos.y);
    wctx.moveTo(mouseAimPos.x, mouseAimPos.y - 18);
    wctx.lineTo(mouseAimPos.x, mouseAimPos.y + 18);
    wctx.stroke();
    wctx.restore();
  }

  if (swipeTouchId !== null) {
    wctx.save();
    wctx.strokeStyle = p1.dashCooldown <= 0 ? '#70a1ff' : 'rgba(255,255,255,0.25)';
    wctx.lineWidth = 4;
    wctx.beginPath();
    wctx.moveTo(swipeStart.x, swipeStart.y);
    wctx.lineTo(swipeCurrent.x, swipeCurrent.y);
    wctx.stroke();

    wctx.fillStyle = p1.dashCooldown <= 0 ? '#70a1ff' : '#747d8c';
    wctx.beginPath();
    wctx.arc(swipeCurrent.x, swipeCurrent.y, 10, 0, Math.PI * 2);
    wctx.fill();
    wctx.restore();
  }

  if (!mpState.pcControlsEnabled) {
    const jBaseX = joyActive ? joyCenter.x : w - 75;
    const jBaseY = joyActive ? joyCenter.y : h - 75;
    const jKnobX = joyActive ? joyPos.x : jBaseX + Math.cos(p1.stickAngle) * 20;
    const jKnobY = joyActive ? joyPos.y : jBaseY + Math.sin(p1.stickAngle) * 20;

    wctx.save();
    wctx.beginPath();
    wctx.arc(jBaseX, jBaseY, JOY_MAX_RADIUS, 0, Math.PI * 2);
    wctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    wctx.fill();
    wctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    wctx.lineWidth = 2;
    wctx.stroke();

    wctx.beginPath();
    wctx.arc(jKnobX, jKnobY, 20, 0, Math.PI * 2);
    wctx.fillStyle = joyActive ? 'rgba(46, 213, 115, 0.8)' : 'rgba(255, 255, 255, 0.35)';
    wctx.fill();
    wctx.restore();
  }
}

function waveLoop(now) {
  if (!waveRunning) return;
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;

  const { width: w, height: h } = getWaveLogicalSize();

  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0) waveBanner.style.display = 'none';
  }
  if (screenShake > 0) screenShake = Math.max(0, screenShake - dt * 35);
  if (mpState.pcControlsEnabled && hasMouseAim) aimP1ToMouse();

  const dashInd = document.getElementById('wave-dash-indicator');
  dashInd.textContent = p1.dashCooldown <= 0
    ? (mpState.pcControlsEnabled ? '⚡ DASH LISTO (ESPACIO)' : '⚡ DASH LISTO (Desliza Izq.)')
    : `⏳ Dash ${p1.dashCooldown.toFixed(1)}s`;

  const isCoopClient = mpState.gameMode === 'wave_coop' && !mpState.isHost && !mpState.rivalLeftMatch;

  if (!isCoopClient) {
    if (spawnQueue.length > 0) {
      spawnTimer -= dt;
      if (spawnTimer <= 0 && enemies.length < 7) {
        const nextDef = spawnQueue.shift();
        enemies.push(spawnEnemyInstance(nextDef));
        spawnTimer = nextDef.isBoss ? 2.4 : 1.75;
        updateWaveHUD();
      }
    }

    healSpawnTimer -= dt;
    if (healSpawnTimer <= 0) {
      if (canSpawnHealOrb()) spawnHealOrb();
      healSpawnTimer = 8.5;
    }

    if (p1.hp > 0) stepBounceEntity(p1, dt, 0.34);
    if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && p2.hp > 0) {
      p2.prevX = p2.x;
      p2.prevY = p2.y;
      p2.prevStickAngle = p2.stickAngle;
      p2PacketAge += dt;
      const ext = Math.min(0.11, p2PacketAge);
      const predX = Math.max(p2.r, Math.min(w - p2.r, (p2.tx ?? p2.x) + (p2.vx || 0) * ext));
      const predY = Math.max(p2.r, Math.min(h - p2.r, (p2.ty ?? p2.y) + (p2.vy || 0) * ext));
      const smooth = 1 - Math.exp(-18 * dt);
      p2.x = lerpVal(p2.x, predX, smooth);
      p2.y = lerpVal(p2.y, predY, smooth);
      if (p2.invuln > 0) p2.invuln = Math.max(0, p2.invuln - dt);
      if (p2.dashBoostTimer > 0) p2.dashBoostTimer = Math.max(0, p2.dashBoostTimer - dt);
    }

    for (let i = healOrbs.length - 1; i >= 0; i--) {
      const ho = healOrbs[i];
      ho.life -= dt;
      ho.pulse = (ho.pulse || 0) + dt * 5;
      let picked = false;
      const healers = [p1];
      if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch) healers.push(p2);
      healers.forEach((u, idx) => {
        const pad = idx === 1 ? LAG_HITBOX_PAD : 0;
        if (!picked && u.hp > 0 && Math.hypot(u.x - ho.x, u.y - ho.y) <= u.r + ho.r + pad) {
          if (healPlayerUnit(u, ho.heal || 15)) picked = true;
        }
      });
      if (picked || ho.life <= 0) healOrbs.splice(i, 1);
    }

    for (let i = enemies.length - 1; i >= 0; i--) {
      const en = enemies[i];
      updateEnemyAIAndAbility(en, dt);
      stepBounceEntity(en, dt, 0.28);

      for (let j = i - 1; j >= 0; j--) {
        resolveBallToBallCollision(en, enemies[j], false);
      }
      if (p1.hp > 0) {
        resolveBallToBallCollision(p1, en, false);
        resolveSwordCombat(p1, en, false);
      }
      if (enemies[i] && mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && p2.hp > 0) {
        resolveBallToBallCollision(p2, enemies[i], false);
        resolveSwordCombat(p2, enemies[i], true);
      }
    }

    for (let i = traps.length - 1; i >= 0; i--) {
      const tr = traps[i];
      tr.life -= dt;
      const targets = [p1];
      if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch) targets.push(p2);
      targets.forEach(u => {
        if (u.hp > 0 && Math.hypot(u.x - tr.x, u.y - tr.y) < u.r + tr.r) {
          u.rootTimer = Math.max(u.rootTimer, 0.85);
          damagePlayerUnit(u, tr.dmg * dt * 1.6, '🕸️');
        }
      });
      if (tr.life <= 0) traps.splice(i, 1);
    }

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.life -= dt;

      let destroyed = checkPlayerWeaponDestroysProjectile(p1, pr, false);
      if (!destroyed && mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && p2.hp > 0) {
        destroyed = checkPlayerWeaponDestroysProjectile(p2, pr, true);
      }

      let hit = false;
      if (!destroyed) {
        const targets = [p1];
        if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch) targets.push(p2);
        targets.forEach(u => {
          if (!hit && u.hp > 0 && Math.hypot(u.x - pr.x, u.y - pr.y) < u.r + pr.r) {
            damagePlayerUnit(u, pr.dmg, '✨');
            hit = true;
          }
        });
      }

      if (destroyed || hit || pr.life <= 0 || pr.x < 0 || pr.x > w || pr.y < 0 || pr.y > h) {
        projectiles.splice(i, 1);
      }
    }

    if (enemies.length === 0 && spawnQueue.length === 0 && waveRunning) {
      if (currentWave < TOTAL_WAVES) {
        loadWave(currentWave + 1);
      } else {
        finishWaveGame(true, '¡Superaste las 30 oleadas y los 10 jefes!');
      }
    }

    if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && mpState.conn && mpState.conn.open) {
      waveSyncTimer += dt;
      if (waveSyncTimer >= 0.08) {
        waveSyncTimer = 0;
        try { mpState.conn.send(serializeWaveSnapshot()); } catch (_) {}
      }
    }
  } else {
    if (p1.hp > 0) stepBounceEntity(p1, dt, 0.34);

    const snapAge = Math.min(0.12, (performance.now() - lastRemoteSyncAt) / 1000);
    const smooth = 1 - Math.exp(-22 * dt);

    if (p2.hp > 0 && typeof p2.tx === 'number' && typeof p2.ty === 'number') {
      const predX = Math.max(p2.r, Math.min(w - p2.r, p2.tx + (p2.vx || 0) * snapAge));
      const predY = Math.max(p2.r, Math.min(h - p2.r, p2.ty + (p2.vy || 0) * snapAge));
      p2.x = lerpVal(p2.x, predX, smooth);
      p2.y = lerpVal(p2.y, predY, smooth);
    }

    for (let i = enemies.length - 1; i >= 0; i--) {
      const en = enemies[i];
      en.animPhase = (en.animPhase || 0) + dt * 5;
      en.snapAge = Math.min(0.12, (en.snapAge || 0) + dt);
      if (typeof en.tx === 'number' && typeof en.ty === 'number') {
        const er = en.r || 12;
        const predX = Math.max(er, Math.min(w - er, en.tx + (en.vx || 0) * en.snapAge));
        const predY = Math.max(er, Math.min(h - er, en.ty + (en.vy || 0) * en.snapAge));
        en.x = lerpVal(en.x, predX, smooth);
        en.y = lerpVal(en.y, predY, smooth);
      } else {
        en.x += (en.vx || 0) * dt;
        en.y += (en.vy || 0) * dt;
      }
    }

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      pr.x += (pr.vx || 0) * dt;
      pr.y += (pr.vy || 0) * dt;
      pr.life -= dt;
      if (pr.life <= 0) projectiles.splice(i, 1);
    }

    healOrbs.forEach(ho => { ho.pulse = (ho.pulse || 0) + dt * 5; });

    const nowMs = performance.now();
    if (nowMs - lastSentP2InputAt >= 100 && mpState.conn && mpState.conn.open) {
      lastSentP2InputAt = nowMs;
      try {
        mpState.conn.send({
          type: 'wave_p2_input',
          nx: p1.x / w, ny: p1.y / h, nvx: p1.vx / w, nvy: p1.vy / h,
          stickAngle: p1.stickAngle, hp: p1.hp
        });
      } catch (_) {}
    }
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    particles[i].x += particles[i].vx * dt;
    particles[i].y += particles[i].vy * dt;
    particles[i].life -= dt;
    if (particles[i].life <= 0) particles.splice(i, 1);
  }
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    floatingTexts[i].y += floatingTexts[i].vy * dt;
    floatingTexts[i].life -= dt;
    if (floatingTexts[i].life <= 0) floatingTexts.splice(i, 1);
  }

  wctx.save();
  if (screenShake > 0) wctx.translate((Math.random() - 0.5) * screenShake, (Math.random() - 0.5) * screenShake);
  ensureBgCache();
  wctx.drawImage(bgCacheCanvas, -20, -20, w + 40, h + 40);

  drawWaveControlsUI();

  healOrbs.forEach(ho => drawHealOrb(ho));

  traps.forEach(tr => {
    wctx.save();
    wctx.strokeStyle = 'rgba(223, 230, 233, 0.75)';
    wctx.fillStyle = 'rgba(223, 230, 233, 0.14)';
    wctx.lineWidth = 2;
    wctx.beginPath(); wctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2); wctx.fill(); wctx.stroke();
    wctx.restore();
  });

  if (mpState.gameMode === 'wave_coop' && !mpState.rivalLeftMatch && p2.hp > 0) {
    drawBallWithStick(p2, mpState.rivalNickname || 'COMPAÑERO', false);
  }
  if (p1.hp > 0) {
    drawBallWithStick(p1, sessionState.playerNickname, false);
  }

  enemies.forEach(en => drawBallWithStick(en, en.name, true));

  projectiles.forEach(pr => {
    wctx.save();
    wctx.fillStyle = pr.color;
    wctx.beginPath(); wctx.arc(pr.x, pr.y, pr.r, 0, Math.PI * 2); wctx.fill();
    if (showHitboxes) {
      wctx.strokeStyle = '#ffdd59';
      wctx.lineWidth = 1.5;
      wctx.stroke();
    }
    wctx.restore();
  });

  particles.forEach(p => {
    wctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    wctx.fillStyle = p.color;
    wctx.beginPath(); wctx.arc(p.x, p.y, 3.8, 0, Math.PI * 2); wctx.fill();
  });
  wctx.globalAlpha = 1;

  floatingTexts.forEach(ft => {
    wctx.save();
    wctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.3);
    wctx.font = ft.big ? '900 18px sans-serif' : '800 14px sans-serif';
    wctx.textAlign = 'center';
    wctx.strokeStyle = '#000';
    wctx.lineWidth = 3.5;
    wctx.strokeText(ft.text, ft.x, ft.y);
    wctx.fillStyle = ft.color;
    wctx.fillText(ft.text, ft.x, ft.y);
    wctx.restore();
  });

  wctx.restore();
  animId = requestAnimationFrame(waveLoop);
}

export function initWaves() {
  registerWaveHooks({
    startWaveMode,
    isWaveRunning: () => waveRunning,
    onRemoteSkinReceived: (skinDataUrl) => {
      if (!skinDataUrl) return;
      p2Img.onload = () => {
        remoteSkinLoaded = true;
        if (p2) p2.img = p2Img;
        updateWaveHUD(true);
      };
      p2Img.src = skinDataUrl;
    },
    onRemoteWaveSync: (data) => {
      if (waveRunning) applyRemoteWaveSnapshot(data);
    },
    onRemoteP2Input: (data) => {
      if (!waveRunning || !mpState.isHost || !p2.x || mpState.rivalLeftMatch) return;
      const { width: w, height: h } = getWaveLogicalSize();
      const r = p2.r || 16;
      p2PacketAge = 0;
      p2.tx = Math.max(r, Math.min(w - r, data.nx * w));
      p2.ty = Math.max(r, Math.min(h - r, data.ny * h));
      p2.vx = (data.nvx || 0) * w;
      p2.vy = (data.nvy || 0) * h;
      p2.stickAngle = data.stickAngle;
      if (typeof data.hp === 'number') p2.hp = data.hp;
      updateWaveHUD();
      if (p1.hp <= 0 && p2.hp <= 0 && waveRunning) {
        finishWaveGame(false, `Ambos cayeron en la oleada ${currentWave}`);
      }
    },
    onRemoteP1Dash: (data) => {
      if (!waveRunning || !p2.x || mpState.rivalLeftMatch) return;
      applyDashImpulse(p2, data.angle, 1.45, 0.35);
    },
    onRemoteWaveFx: (data) => {
      if (!waveRunning || !data) return;
      const { width: w, height: h } = getWaveLogicalSize();
      const fxX = (data.nx || 0.5) * w;
      const fxY = (data.ny || 0.5) * h;
      const col = data.color || '#ffdd59';
      if (data.kind === 'hit_enemy') addSparks(fxX, fxY, col, data.big ? 9 : 5);
      else if (data.kind === 'hit_player') addSparks(fxX, fxY, '#ff4757', 7);
      else if (data.kind === 'heal') addSparks(fxX, fxY, '#ff4757', 7);
      else if (data.kind === 'block' || data.kind === 'clash') addSparks(fxX, fxY, '#ffdd59', 7);
      if (data.text) addFloat(fxX, fxY, data.text, col, !!data.big);
      if (data.shake) screenShake = Math.max(screenShake, data.shake);
    },
    onRemoteWaveRematchVote: () => {
      updateWaveRematchUI();
      if (mpState.myRematchVoted && mpState.rivalRematchVoted && !mpState.rivalLeftMatch) {
        startWaveMode(true);
      }
    },
    onWaveRivalLeft: () => {
      if (p2) p2.hp = 0;
      updateWaveHUD(true);
      updateWaveRematchUI();
      if (waveRunning) {
        showWaveBanner(`⚠️ ${mpState.rivalNickname || 'Tu compañero'} se desconectó — seguís jugando`, 2.4);
        if (p1.hp <= 0) {
          finishWaveGame(false, `Caíste en la oleada ${currentWave}`);
        }
      }
    }
  });

  const hitboxBtn = document.getElementById('wave-hitbox-btn');
  if (hitboxBtn) {
    hitboxBtn.onclick = () => {
      showHitboxes = !showHitboxes;
      hitboxBtn.classList.toggle('active', showHitboxes);
    };
  }

  window.addEventListener('keydown', (e) => {
    if (!waveRunning) return;
    if ((e.key === 'h' || e.key === 'H') && !e.repeat) {
      showHitboxes = !showHitboxes;
    }
    if (!mpState.pcControlsEnabled) return;
    if ((e.code === 'Space' || e.key === ' ') && !e.repeat) {
      e.preventDefault();
      if (hasMouseAim) aimP1ToMouse();
      triggerPlayerDash(p1.stickAngle);
    }
  });

  waveCanvas.addEventListener('touchstart', (e) => {
    if (!waveRunning) return;
    e.preventDefault();
    const { width } = getWaveLogicalSize();
    const halfW = width * 0.5;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.clientX < halfW && swipeTouchId === null) {
        swipeTouchId = t.identifier; swipeStart = { x: t.clientX, y: t.clientY }; swipeCurrent = { x: t.clientX, y: t.clientY };
      } else if (t.clientX >= halfW && joyTouchId === null) {
        joyTouchId = t.identifier; joyCenter = { x: t.clientX, y: t.clientY }; joyPos = { x: t.clientX, y: t.clientY }; joyActive = true;
      }
    }
  }, { passive: false });

  waveCanvas.addEventListener('touchmove', (e) => {
    if (!waveRunning) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === swipeTouchId) swipeCurrent = { x: t.clientX, y: t.clientY };
      else if (t.identifier === joyTouchId) {
        const dx = t.clientX - joyCenter.x; const dy = t.clientY - joyCenter.y; const d = Math.hypot(dx, dy);
        if (d > 4) p1.stickAngle = Math.atan2(dy, dx);
        joyPos = d > JOY_MAX_RADIUS
          ? { x: joyCenter.x + (dx / d) * JOY_MAX_RADIUS, y: joyCenter.y + (dy / d) * JOY_MAX_RADIUS }
          : { x: t.clientX, y: t.clientY };
      }
    }
  }, { passive: false });

  waveCanvas.addEventListener('touchend', (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === swipeTouchId) {
        const dist = Math.hypot(swipeCurrent.x - swipeStart.x, swipeCurrent.y - swipeStart.y);
        if (dist > 18) triggerPlayerDash(Math.atan2(swipeCurrent.y - swipeStart.y, swipeCurrent.x - swipeStart.x));
        swipeTouchId = null;
      } else if (t.identifier === joyTouchId) {
        joyTouchId = null; joyActive = false;
      }
    }
  });

  waveCanvas.addEventListener('mousemove', (e) => {
    const rect = waveCanvas.getBoundingClientRect();
    mouseAimPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    hasMouseAim = true;
    if (waveRunning) aimP1ToMouse();
  });

  waveRestartBtn.onclick = () => {
    if (mpState.gameMode === 'wave_coop') {
      if (mpState.rivalLeftMatch) {
        updateWaveRematchUI();
        return;
      }
      mpState.myRematchVoted = true;
      if (mpState.conn && mpState.conn.open) {
        try { mpState.conn.send({ type: 'wave_rematch_vote' }); } catch (_) {}
      }
      updateWaveRematchUI();
      if (mpState.myRematchVoted && mpState.rivalRematchVoted) {
        startWaveMode(true);
      }
      return;
    }
    startWaveMode(false);
  };

  const exitWaveToMenu = () => {
    waveRunning = false;
    if (animId) {
      cancelAnimationFrame(animId);
      animId = null;
    }
    openModeMenu(true);
  };
  document.getElementById('exit-wave-btn').onclick = exitWaveToMenu;
  waveMenuBtn.onclick = exitWaveToMenu;

  window.addEventListener('resize', () => {
    if (waveRunning) {
      resizeWaveCanvas();
      ensureBgCache();
    }
  });
}
