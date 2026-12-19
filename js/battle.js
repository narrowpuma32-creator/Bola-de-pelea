import { sessionState } from './firebase.js';
import { drawCanvas, saveCurrentSlot } from './editor.js';
import { mpState, openModeMenu, registerBattleHooks } from './multiplayer.js';

const editorScreen = document.getElementById('editor-screen');
const battleScreen = document.getElementById('battle-screen');
const arenaCanvas = document.getElementById('arena-canvas');
const actx = arenaCanvas.getContext('2d');

export const rivalImg = new Image();
const playerImg = new Image();

let battleRunning = false;
let animFrameId = null;
let lastTime = 0;
let screenShake = 0;
let netSyncTimer = 0;
let weaponClashCooldown = 0;
let lastHudPHp = -1;
let lastHudRHp = -1;
let lastRemoteSeq = 0;
let localSeq = 0;
let remoteSnapshotAge = 0;

let player = {};
let rival = {};
let particles = [];
let floatingTexts = [];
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

function createAiSkin() {
  const off = document.createElement('canvas');
  off.width = 240; off.height = 240;
  const octx = off.getContext('2d');
  octx.fillStyle = '#1e272e'; octx.fillRect(0, 0, 240, 240);
  octx.fillStyle = '#ff4757';
  octx.beginPath(); octx.arc(85, 105, 22, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(155, 105, 22, 0, Math.PI * 2); octx.fill();
  octx.fillStyle = '#ffffff';
  octx.beginPath(); octx.arc(85, 105, 7, 0, Math.PI * 2); octx.fill();
  octx.beginPath(); octx.arc(155, 105, 7, 0, Math.PI * 2); octx.fill();
  octx.strokeStyle = '#ff6b81'; octx.lineWidth = 8;
  octx.beginPath(); octx.moveTo(75, 165); octx.lineTo(165, 155); octx.stroke();
  return off.toDataURL();
}

function updateBattleHUD(force = false) {
  if (!force && player.hp === lastHudPHp && rival.hp === lastHudRHp) return;
  lastHudPHp = player.hp;
  lastHudRHp = rival.hp;
  document.getElementById('player-hp-num').textContent = player.hp.toFixed(1);
  document.getElementById('player-hp-fill').style.width = `${(player.hp / player.maxHp) * 100}%`;
  document.getElementById('rival-hp-num').textContent = rival.hp.toFixed(1);
  document.getElementById('rival-hp-fill').style.width = `${(rival.hp / rival.maxHp) * 100}%`;
}

function updateRematchUI() {
  const rematchBtn = document.getElementById('rematch-btn');
  const statusEl = document.getElementById('rematch-status-text');

  if (mpState.gameMode !== 'mp') {
    rematchBtn.disabled = false;
    rematchBtn.classList.remove('voted');
    rematchBtn.textContent = '🔄 Revancha';
    statusEl.textContent = '';
    return;
  }

  if (mpState.rivalLeftMatch) {
    rematchBtn.disabled = true;
    rematchBtn.classList.remove('voted');
    rematchBtn.textContent = '🚫 Sin Revancha';
    statusEl.textContent = `${mpState.rivalNickname} salió de la partida.`;
    return;
  }

  const count = (mpState.myRematchVoted ? 1 : 0) + (mpState.rivalRematchVoted ? 1 : 0);
  rematchBtn.disabled = mpState.myRematchVoted;
  rematchBtn.classList.toggle('voted', mpState.myRematchVoted);
  rematchBtn.textContent = mpState.myRematchVoted ? `⏳ REVANCHA (${count}/2)` : `🔄 REVANCHA (${count}/2)`;

  if (mpState.myRematchVoted && !mpState.rivalRematchVoted) statusEl.textContent = `Esperando que ${mpState.rivalNickname} acepte la revancha...`;
  else if (!mpState.myRematchVoted && mpState.rivalRematchVoted) statusEl.textContent = `¡${mpState.rivalNickname} quiere revancha! Toca para aceptar.`;
  else statusEl.textContent = '';
}

function endBattle(playerWon, customText = null) {
  battleRunning = false;
  const overlay = document.getElementById('gameover-overlay');
  const txt = document.getElementById('gameover-text');
  const sub = document.getElementById('gameover-subtext');
  const winnerName = playerWon ? sessionState.playerNickname : mpState.rivalNickname;
  const loserName = playerWon ? mpState.rivalNickname : sessionState.playerNickname;

  txt.textContent = customText || (playerWon ? `🏆 ¡GANÓ ${winnerName}!` : `💀 GANÓ ${winnerName}`);
  txt.style.color = playerWon ? '#2ed573' : '#ff4757';
  sub.textContent = customText ? `${sessionState.playerNickname} se lleva la victoria` : `${winnerName} venció a ${loserName}`;
  updateRematchUI();
  overlay.style.display = 'flex';
}

function spawnFloatingText(x, y, text, color, isCrit) {
  if (floatingTexts.length > 22) floatingTexts.shift();
  floatingTexts.push({ x, y, vy: isCrit ? -75 : -52, text, color, isCrit, life: isCrit ? 0.95 : 0.7, maxLife: isCrit ? 0.95 : 0.7 });
}

function spawnSparks(x, y, color, count) {
  const actual = Math.min(count, Math.max(2, 56 - particles.length));
  for (let i = 0; i < actual; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 90 + Math.random() * 290;
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.25 + Math.random() * 0.22, maxLife: 0.47, color });
  }
}

function triggerDash(entity, angle) {
  const dashSpeed = Math.max(arenaCanvas.width, arenaCanvas.height) * 1.1;
  entity.vx = Math.cos(angle) * dashSpeed;
  entity.vy = Math.sin(angle) * dashSpeed;
  entity.dashCooldown = 3.0;
  entity.dashBoostTimer = 0.55;
  spawnSparks(entity.x, entity.y, entity.color, 16);
}

function aimPlayerTowardsMouse() {
  if (!battleRunning || !player || typeof player.x !== 'number') return;
  const dx = mouseAimPos.x - player.x;
  const dy = mouseAimPos.y - player.y;
  if (Math.hypot(dx, dy) > 2) player.stickAngle = Math.atan2(dy, dx);
}

function performPcSpaceDash() {
  if (!battleRunning || !player || player.dashCooldown > 0) return;
  if (hasMouseAim) aimPlayerTowardsMouse();
  const angle = player.stickAngle;
  triggerDash(player, angle);
  if (mpState.gameMode === 'mp' && !mpState.rivalLeftMatch && mpState.conn && mpState.conn.open) {
    try { mpState.conn.send({ type: 'dash', angle }); } catch (_) {}
  }
}

function sendPlayerState(forceKo = false) {
  if (mpState.gameMode !== 'mp' || mpState.rivalLeftMatch || !mpState.conn || !mpState.conn.open) return;
  const w = arenaCanvas.width || 1;
  const h = arenaCanvas.height || 1;
  localSeq += 1;
  try {
    mpState.conn.send({
      type: 'state',
      seq: localSeq,
      nx: player.x / w,
      ny: player.y / h,
      nvx: player.vx / w,
      nvy: player.vy / h,
      stickAngle: player.stickAngle,
      dashBoostTimer: player.dashBoostTimer,
      hp: player.hp
    });
    if (forceKo) mpState.conn.send({ type: 'ko_sync' });
  } catch (_) {}
}

export function startBattle(mode = mpState.gameMode) {
  mpState.gameMode = mode;
  mpState.myRematchVoted = false;
  mpState.rivalRematchVoted = false;
  mpState.rivalLeftMatch = false;
  lastHudPHp = -1;
  lastHudRHp = -1;
  lastRemoteSeq = 0;
  localSeq = 0;
  remoteSnapshotAge = 0;

  saveCurrentSlot(true);
  playerImg.src = drawCanvas.toDataURL();
  document.getElementById('player-label').textContent = sessionState.playerNickname;

  if (mpState.gameMode === 'ai') {
    rivalImg.src = createAiSkin();
    mpState.rivalNickname = 'IA RIVAL';
  }
  document.getElementById('rival-label').textContent = mpState.rivalNickname || 'JUGADOR ONLINE';

  document.getElementById('mode-menu-modal').style.display = 'none';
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
  const baseSpeed = Math.max(w, h) * 0.42;

  const pAngle = (Math.random() - 0.5) * 1.2;
  player = {
    x: w * 0.25, y: h * 0.5, prevX: w * 0.25, prevY: h * 0.5,
    vx: Math.cos(pAngle) * baseSpeed, vy: Math.sin(pAngle) * baseSpeed,
    r: radius, hp: 100.0, maxHp: 100.0, stickAngle: 0, prevStickAngle: 0, angularVel: 0,
    stickLen: stickLength, stickWidth: Math.max(9, radius * 0.3), dashCooldown: 0, dashBoostTimer: 0, invuln: 0,
    img: playerImg, color: '#2ed573'
  };

  if (!hasMouseAim) mouseAimPos = { x: w * 0.5, y: h * 0.5 };

  const rAngle = Math.PI + (Math.random() - 0.5) * 1.2;
  rival = {
    x: w * 0.75, y: h * 0.5, prevX: w * 0.75, prevY: h * 0.5,
    targetX: w * 0.75, targetY: h * 0.5, targetAngle: Math.PI,
    vx: Math.cos(rAngle) * baseSpeed, vy: Math.sin(rAngle) * baseSpeed, r: radius, hp: 100.0, maxHp: 100.0,
    stickAngle: Math.PI, prevStickAngle: Math.PI, angularVel: 0, stickLen: stickLength,
    stickWidth: Math.max(9, radius * 0.3), dashCooldown: 1.5, dashBoostTimer: 0, invuln: 0,
    img: rivalImg, color: '#ff4757'
  };

  particles = []; floatingTexts = []; weaponClashCooldown = 0; screenShake = 0; netSyncTimer = 0;
  swipeTouchId = null; joyTouchId = null; joyActive = false;

  updateBattleHUD(true);
  battleRunning = true;
  lastTime = performance.now();
  if (animFrameId) cancelAnimationFrame(animFrameId);
  animFrameId = requestAnimationFrame(battleLoop);
}

function applyDamageToBall(defender, finalDmg, isCrit, hitX, hitY, knockAngle, fromPlayerAttack) {
  if (defender.hp <= 0) return;
  defender.hp = Math.max(0, Math.round((defender.hp - finalDmg) * 10) / 10);
  defender.invuln = 0.42;
  screenShake = isCrit ? 13 : 6;

  const knockForce = Math.max(arenaCanvas.width, arenaCanvas.height) * (isCrit ? 0.85 : 0.62);
  defender.vx = Math.cos(knockAngle) * knockForce;
  defender.vy = Math.sin(knockAngle) * knockForce;

  spawnSparks(hitX, hitY, isCrit ? '#ffdd59' : '#ffa502', isCrit ? 28 : 16);
  const dmgLabel = isCrit ? `💥 -${finalDmg.toFixed(1)}!` : (defender === player ? `🤕 -${finalDmg.toFixed(1)}` : `-${finalDmg.toFixed(1)}`);
  const dmgColor = isCrit ? '#ffdd59' : (fromPlayerAttack ? '#ff6b81' : '#7bed9f');
  spawnFloatingText(defender.x, defender.y - defender.r - 12, dmgLabel, dmgColor, isCrit);
  updateBattleHUD();

  if (defender === rival && defender.hp <= 0) sendPlayerState(true);
  if (defender.hp <= 0) endBattle(defender === rival);
}

function getStickSegment(entity, angleOverride = null, posOverride = null) {
  const ang = angleOverride !== null ? angleOverride : entity.stickAngle;
  const bx = posOverride ? posOverride.x : entity.x;
  const by = posOverride ? posOverride.y : entity.y;
  return {
    x1: bx + Math.cos(ang) * (entity.r * 0.75),
    y1: by + Math.sin(ang) * (entity.r * 0.75),
    x2: bx + Math.cos(ang) * (entity.r + entity.stickLen),
    y2: by + Math.sin(ang) * (entity.r + entity.stickLen)
  };
}

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1; const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const cx = x1 + t * dx; const cy = y1 + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), x: cx, y: cy, t };
}

function segmentToSegmentCollision(s1, s2) {
  const d1 = (s2.x2 - s2.x1) * (s1.y1 - s2.y1) - (s2.y2 - s2.y1) * (s1.x1 - s2.x1);
  const d2 = (s2.x2 - s2.x1) * (s1.y2 - s2.y1) - (s2.y2 - s2.y1) * (s1.x2 - s2.x1);
  const d3 = (s1.x2 - s1.x1) * (s2.y1 - s1.y1) - (s1.y2 - s1.y1) * (s2.x1 - s1.x1);
  const d4 = (s1.x2 - s1.x1) * (s2.y2 - s1.y1) - (s1.y2 - s1.y1) * (s2.x2 - s1.x1);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const denom = (s1.x1 - s1.x2) * (s2.y1 - s2.y2) - (s1.y1 - s1.y2) * (s2.x1 - s2.x2);
    const t = denom !== 0 ? ((s1.x1 - s2.x1) * (s2.y1 - s2.y2) - (s1.y1 - s2.y1) * (s2.x1 - s2.x2)) / denom : 0.5;
    return { dist: 0, x: s1.x1 + t * (s1.x2 - s1.x1), y: s1.y1 + t * (s1.y2 - s1.y1) };
  }

  let best = closestPointOnSegment(s1.x1, s1.y1, s2.x1, s2.y1, s2.x2, s2.y2);
  let contact = { dist: best.dist, x: (s1.x1 + best.x) * 0.5, y: (s1.y1 + best.y) * 0.5 };
  for (let i = 1; i <= 5; i++) {
    const u = i / 5;
    const px = s1.x1 + (s1.x2 - s1.x1) * u;
    const py = s1.y1 + (s1.y2 - s1.y1) * u;
    const c = closestPointOnSegment(px, py, s2.x1, s2.y1, s2.x2, s2.y2);
    if (c.dist < contact.dist) contact = { dist: c.dist, x: (px + c.x) * 0.5, y: (py + c.y) * 0.5 };
  }
  return contact;
}

function updateAI(dt) {
  const dx = player.x - rival.x; const dy = player.y - rival.y;
  const dist = Math.hypot(dx, dy);
  const targetAngle = Math.atan2(dy, dx);
  let diff = targetAngle - rival.stickAngle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  rival.stickAngle += diff * Math.min(1, dt * 7.2);
  if (rival.dashCooldown <= 0) {
    triggerDash(rival, dist < rival.r * 3.0 ? targetAngle + (Math.random() > 0.5 ? 1.05 : -1.05) : targetAngle);
  }
}

function updateRemoteRivalSmooth(dt) {
  const w = arenaCanvas.width; const h = arenaCanvas.height;
  rival.prevX = rival.x;
  rival.prevY = rival.y;
  rival.prevStickAngle = rival.stickAngle;

  remoteSnapshotAge += dt;
  const extrapScale = Math.min(0.12, remoteSnapshotAge);
  const predX = Math.max(rival.r, Math.min(w - rival.r, rival.targetX + rival.vx * extrapScale));
  const predY = Math.max(rival.r, Math.min(h - rival.r, rival.targetY + rival.vy * extrapScale));

  const smooth = 1 - Math.exp(-16 * dt);
  rival.x += (predX - rival.x) * smooth;
  rival.y += (predY - rival.y) * smooth;

  let angDiff = rival.targetAngle - rival.stickAngle;
  while (angDiff > Math.PI) angDiff -= Math.PI * 2;
  while (angDiff < -Math.PI) angDiff += Math.PI * 2;
  rival.stickAngle += angDiff * (1 - Math.exp(-18 * dt));

  let stepDiff = rival.stickAngle - rival.prevStickAngle;
  while (stepDiff > Math.PI) stepDiff -= Math.PI * 2;
  while (stepDiff < -Math.PI) stepDiff += Math.PI * 2;
  rival.angularVel = Math.abs(stepDiff) / Math.max(0.001, dt);

  if (rival.dashBoostTimer > 0) rival.dashBoostTimer = Math.max(0, rival.dashBoostTimer - dt);
  if (rival.invuln > 0) rival.invuln = Math.max(0, rival.invuln - dt);
}

function updateBallPhysics(ball, dt) {
  const w = arenaCanvas.width; const h = arenaCanvas.height;
  const minSpeed = Math.max(w, h) * 0.40;
  const maxSpeed = Math.max(w, h) * 1.15;

  ball.prevX = ball.x;
  ball.prevY = ball.y;

  let angDiff = ball.stickAngle - ball.prevStickAngle;
  while (angDiff > Math.PI) angDiff -= Math.PI * 2;
  while (angDiff < -Math.PI) angDiff += Math.PI * 2;
  ball.angularVel = Math.abs(angDiff) / Math.max(0.001, dt);
  ball.prevStickAngle = ball.stickAngle;

  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  let speed = Math.hypot(ball.vx, ball.vy);
  if (speed > minSpeed) {
    speed = Math.max(minSpeed, speed - (maxSpeed * 0.95) * dt);
    const ang = Math.atan2(ball.vy, ball.vx);
    ball.vx = Math.cos(ang) * speed; ball.vy = Math.sin(ang) * speed;
  } else if (speed < minSpeed * 0.95) {
    const ang = speed > 0 ? Math.atan2(ball.vy, ball.vx) : Math.random() * Math.PI * 2;
    ball.vx = Math.cos(ang) * minSpeed; ball.vy = Math.sin(ang) * minSpeed;
  }

  if (ball.x - ball.r < 0) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); spawnSparks(ball.x - ball.r, ball.y, '#747d8c', 5); }
  else if (ball.x + ball.r > w) { ball.x = w - ball.r; ball.vx = -Math.abs(ball.vx); spawnSparks(ball.x + ball.r, ball.y, '#747d8c', 5); }
  if (ball.y - ball.r < 0) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); spawnSparks(ball.x, ball.y - ball.r, '#747d8c', 5); }
  else if (ball.y + ball.r > h) { ball.y = h - ball.r; ball.vy = -Math.abs(ball.vy); spawnSparks(ball.x, ball.y + ball.r, '#747d8c', 5); }

  if (ball.dashCooldown > 0) ball.dashCooldown = Math.max(0, ball.dashCooldown - dt);
  if (ball.dashBoostTimer > 0) ball.dashBoostTimer = Math.max(0, ball.dashBoostTimer - dt);
  if (ball.invuln > 0) ball.invuln = Math.max(0, ball.invuln - dt);
}

function resolveBallToBallCollision() {
  if (mpState.rivalLeftMatch) return;
  const dx = rival.x - player.x; const dy = rival.y - player.y;
  const dist = Math.hypot(dx, dy); const minDist = player.r + rival.r;
  if (dist < minDist && dist > 0) {
    const nx = dx / dist; const ny = dy / dist;
    const overlap = (minDist - dist) * 0.52;
    player.x -= nx * overlap; player.y -= ny * overlap;
    if (mpState.gameMode === 'ai') { rival.x += nx * overlap; rival.y += ny * overlap; }
    const velAlongNormal = (rival.vx - player.vx) * nx + (rival.vy - player.vy) * ny;
    if (velAlongNormal < 0) {
      const impulse = -(1 + 1.15) * velAlongNormal * 0.5;
      player.vx -= impulse * nx; player.vy -= impulse * ny;
      if (mpState.gameMode === 'ai') { rival.vx += impulse * nx; rival.vy += impulse * ny; }
      spawnSparks((player.x + rival.x) * 0.5, (player.y + rival.y) * 0.5, '#ffffff', 12);
    }
  }
}

function resolveStickToStickCollision() {
  if (mpState.rivalLeftMatch || weaponClashCooldown > 0) return;
  const res = segmentToSegmentCollision(getStickSegment(player), getStickSegment(rival));
  if (res.dist <= (player.stickWidth + rival.stickWidth) * 0.58) {
    weaponClashCooldown = 0.24;
    const pPower = Math.hypot(player.vx, player.vy) + player.angularVel * 90 + (player.dashBoostTimer > 0 ? 320 : 0);
    const rPower = Math.hypot(rival.vx, rival.vy) + rival.angularVel * 90 + (rival.dashBoostTimer > 0 ? 320 : 0);
    const total = Math.max(1, pPower + rPower);
    const pShare = Math.max(0.32, Math.min(0.68, pPower / total));
    const rShare = 1 - pShare;
    const baseForce = Math.max(arenaCanvas.width, arenaCanvas.height) * 0.64;

    let nx = rival.x - player.x; let ny = rival.y - player.y;
    const len = Math.hypot(nx, ny);
    if (len > 0.001) { nx /= len; ny /= len; }
    else { nx = Math.cos(player.stickAngle); ny = Math.sin(player.stickAngle); }

    player.vx = -nx * baseForce * (0.75 + rShare * 0.65);
    player.vy = -ny * baseForce * (0.75 + rShare * 0.65);
    player.stickAngle -= 0.32 + rShare * 0.25;
    player.prevStickAngle = player.stickAngle;

    if (mpState.gameMode === 'ai') {
      rival.vx = nx * baseForce * (0.75 + pShare * 0.65);
      rival.vy = ny * baseForce * (0.75 + pShare * 0.65);
      rival.stickAngle += 0.32 + pShare * 0.25;
      rival.prevStickAngle = rival.stickAngle;
    }

    const heavy = (pPower + rPower) > Math.max(arenaCanvas.width, arenaCanvas.height) * 1.45;
    screenShake = heavy ? 10 : 6;
    spawnSparks(res.x, res.y, heavy ? '#ffdd59' : '#00d2d3', heavy ? 28 : 18);
    spawnFloatingText(res.x, res.y - 12, heavy ? '⚡ CHOQUE PODEROSO!' : '⚔️ CLANK!', heavy ? '#ffdd59' : '#00d2d3', heavy);
  }
}

function checkStickHit(attacker, defender) {
  if (mpState.rivalLeftMatch || defender.invuln > 0 || defender.hp <= 0) return;
  const seg = getStickSegment(attacker);
  const segPrev = getStickSegment(attacker, attacker.prevStickAngle, { x: attacker.prevX ?? attacker.x, y: attacker.prevY ?? attacker.y });
  const hitCurr = closestPointOnSegment(defender.x, defender.y, seg.x1, seg.y1, seg.x2, seg.y2);
  const hitPrev = closestPointOnSegment(defender.x, defender.y, segPrev.x1, segPrev.y1, segPrev.x2, segPrev.y2);
  const hit = hitPrev.dist < hitCurr.dist ? hitPrev : hitCurr;

  if (hit.dist < defender.r + attacker.stickWidth * 0.5) {
    const speedFactor = Math.hypot(attacker.vx, attacker.vy) / Math.max(arenaCanvas.width, arenaCanvas.height);
    const spinBonus = Math.min(4.5, attacker.angularVel * 0.35);
    let rawDamage = 8.5 + (speedFactor * 6.5) + spinBonus + (Math.random() * 2.4);
    let critChance = 0.18 + (hit.t > 0.72 ? 0.35 : 0) + (attacker.dashBoostTimer > 0 ? 0.45 : 0);
    const isCrit = Math.random() < critChance;
    if (isCrit) rawDamage *= 1.65 + Math.random() * 0.35;
    const finalDmg = Math.round(rawDamage * 10) / 10;
    const knockAngle = Math.atan2(defender.y - attacker.y, defender.x - attacker.x);

    if (mpState.gameMode === 'mp' && attacker === player && defender === rival && mpState.conn && mpState.conn.open) {
      try {
        mpState.conn.send({
          type: 'hit_you', dmg: finalDmg, isCrit,
          hitXRatio: hit.x / arenaCanvas.width, hitYRatio: hit.y / arenaCanvas.height, knockAngle
        });
      } catch (_) {}
    }
    applyDamageToBall(defender, finalDmg, isCrit, hit.x, hit.y, knockAngle, attacker === player);
  }
}

function drawEntity(ball, labelName, disconnectedTag = false) {
  actx.save();
  actx.translate(ball.x, ball.y);
  actx.rotate(ball.stickAngle);
  const stickStart = ball.r * 0.7;
  const stickTotal = ball.r * 0.3 + ball.stickLen;
  if (ball.dashBoostTimer > 0) { actx.shadowColor = '#ffdd59'; actx.shadowBlur = 14; }
  actx.fillStyle = '#8e5a2b'; actx.strokeStyle = '#3d230d'; actx.lineWidth = 2.5;
  actx.beginPath(); actx.roundRect(stickStart, -ball.stickWidth / 2, stickTotal, ball.stickWidth, 5); actx.fill(); actx.stroke();
  actx.fillStyle = ball.dashBoostTimer > 0 ? '#ffdd59' : '#dfe4ea';
  actx.fillRect(stickStart + stickTotal - 12, -ball.stickWidth / 2, 12, ball.stickWidth);
  actx.restore();

  actx.save();
  if (disconnectedTag) actx.globalAlpha = 0.65;
  else if (ball.invuln > 0 && Math.floor(ball.invuln * 22) % 2 === 0) actx.globalAlpha = 0.45;
  actx.beginPath(); actx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2); actx.closePath(); actx.clip();
  actx.drawImage(ball.img, ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
  actx.restore();

  actx.beginPath(); actx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  actx.strokeStyle = disconnectedTag ? '#a4b0be' : ball.color; actx.lineWidth = 3.5; actx.stroke();

  if (labelName) {
    const shownLabel = disconnectedTag ? `${labelName} (Salió)` : labelName;
    actx.save(); actx.font = '800 12px sans-serif'; actx.textAlign = 'center';
    actx.strokeStyle = '#000000'; actx.lineWidth = 3; actx.strokeText(shownLabel, ball.x, ball.y - ball.r - 8);
    actx.fillStyle = disconnectedTag ? '#dfe4ea' : '#ffffff'; actx.fillText(shownLabel, ball.x, ball.y - ball.r - 8); actx.restore();
  }
}

function drawArenaUI() {
  const w = arenaCanvas.width; const h = arenaCanvas.height;
  actx.save(); actx.strokeStyle = 'rgba(255, 255, 255, 0.06)'; actx.setLineDash([8, 8]);
  actx.beginPath(); actx.moveTo(w * 0.5, 0); actx.lineTo(w * 0.5, h); actx.stroke(); actx.restore();

  if (mpState.pcControlsEnabled && hasMouseAim) {
    actx.save();
    actx.strokeStyle = player.dashCooldown <= 0 ? 'rgba(112, 161, 255, 0.55)' : 'rgba(255, 255, 255, 0.2)';
    actx.lineWidth = 2; actx.beginPath();
    actx.arc(mouseAimPos.x, mouseAimPos.y, 12, 0, Math.PI * 2);
    actx.moveTo(mouseAimPos.x - 18, mouseAimPos.y); actx.lineTo(mouseAimPos.x + 18, mouseAimPos.y);
    actx.moveTo(mouseAimPos.x, mouseAimPos.y - 18); actx.lineTo(mouseAimPos.x, mouseAimPos.y + 18);
    actx.stroke(); actx.restore();
  }

  if (swipeTouchId !== null) {
    actx.save(); actx.strokeStyle = player.dashCooldown <= 0 ? '#70a1ff' : 'rgba(255,255,255,0.25)'; actx.lineWidth = 4;
    actx.beginPath(); actx.moveTo(swipeStart.x, swipeStart.y); actx.lineTo(swipeCurrent.x, swipeCurrent.y); actx.stroke();
    actx.fillStyle = player.dashCooldown <= 0 ? '#70a1ff' : '#747d8c';
    actx.beginPath(); actx.arc(swipeCurrent.x, swipeCurrent.y, 10, 0, Math.PI * 2); actx.fill(); actx.restore();
  }

  if (!mpState.pcControlsEnabled) {
    const jBaseX = joyActive ? joyCenter.x : w - 75;
    const jBaseY = joyActive ? joyCenter.y : h - 75;
    const jKnobX = joyActive ? joyPos.x : jBaseX + Math.cos(player.stickAngle) * 20;
    const jKnobY = joyActive ? joyPos.y : jBaseY + Math.sin(player.stickAngle) * 20;
    actx.save();
    actx.beginPath(); actx.arc(jBaseX, jBaseY, JOY_MAX_RADIUS, 0, Math.PI * 2);
    actx.fillStyle = 'rgba(255, 255, 255, 0.08)'; actx.fill();
    actx.strokeStyle = 'rgba(255, 255, 255, 0.28)'; actx.lineWidth = 2; actx.stroke();
    actx.beginPath(); actx.arc(jKnobX, jKnobY, 20, 0, Math.PI * 2);
    actx.fillStyle = joyActive ? 'rgba(46, 213, 115, 0.8)' : 'rgba(255, 255, 255, 0.35)'; actx.fill();
    actx.restore();
  }
}

function battleLoop(now) {
  if (!battleRunning) return;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (weaponClashCooldown > 0) weaponClashCooldown = Math.max(0, weaponClashCooldown - dt);
  if (screenShake > 0) screenShake = Math.max(0, screenShake - dt * 35);
  if (mpState.pcControlsEnabled && hasMouseAim) aimPlayerTowardsMouse();

  const dashInd = document.getElementById('dash-indicator');
  if (player.dashCooldown <= 0) {
    dashInd.textContent = mpState.pcControlsEnabled ? '⚡ DASH LISTO (ESPACIO)' : '⚡ DASH LISTO (Desliza Izq.)';
    dashInd.style.color = '#70a1ff';
  } else {
    dashInd.textContent = `⏳ Dash en ${player.dashCooldown.toFixed(1)}s`;
    dashInd.style.color = '#a4b0be';
  }

  if (mpState.gameMode === 'ai') {
    updateAI(dt);
    updateBallPhysics(player, dt);
    updateBallPhysics(rival, dt);
  } else {
    updateBallPhysics(player, dt);
    if (!mpState.rivalLeftMatch) updateRemoteRivalSmooth(dt);
    netSyncTimer += dt;
    if (netSyncTimer >= 0.08 && mpState.conn && mpState.conn.open && !mpState.rivalLeftMatch) {
      netSyncTimer = 0;
      sendPlayerState(false);
    }
  }

  resolveBallToBallCollision();
  resolveStickToStickCollision();
  if (mpState.gameMode === 'ai') { checkStickHit(player, rival); checkStickHit(rival, player); }
  else checkStickHit(player, rival);

  for (let i = particles.length - 1; i >= 0; i--) {
    particles[i].x += particles[i].vx * dt; particles[i].y += particles[i].vy * dt; particles[i].life -= dt;
    if (particles[i].life <= 0) particles.splice(i, 1);
  }
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    floatingTexts[i].y += floatingTexts[i].vy * dt; floatingTexts[i].vy *= 0.94; floatingTexts[i].life -= dt;
    if (floatingTexts[i].life <= 0) floatingTexts.splice(i, 1);
  }

  actx.save();
  if (screenShake > 0) actx.translate((Math.random() - 0.5) * screenShake, (Math.random() - 0.5) * screenShake);
  actx.clearRect(-20, -20, arenaCanvas.width + 40, arenaCanvas.height + 40);

  actx.strokeStyle = '#181824'; actx.lineWidth = 1;
  for (let x = 0; x < arenaCanvas.width; x += 45) { actx.beginPath(); actx.moveTo(x, 0); actx.lineTo(x, arenaCanvas.height); actx.stroke(); }
  for (let y = 0; y < arenaCanvas.height; y += 45) { actx.beginPath(); actx.moveTo(0, y); actx.lineTo(arenaCanvas.width, y); actx.stroke(); }

  drawArenaUI();
  drawEntity(player, sessionState.playerNickname, false);
  drawEntity(rival, mpState.rivalNickname, !!mpState.rivalLeftMatch);

  particles.forEach(p => {
    actx.globalAlpha = Math.max(0, p.life / p.maxLife); actx.fillStyle = p.color;
    actx.beginPath(); actx.arc(p.x, p.y, 4, 0, Math.PI * 2); actx.fill();
  });
  actx.globalAlpha = 1;

  floatingTexts.forEach(ft => {
    actx.save(); actx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
    actx.font = ft.isCrit ? '900 22px sans-serif' : '800 16px sans-serif';
    actx.textAlign = 'center'; actx.strokeStyle = '#000000'; actx.lineWidth = 4; actx.strokeText(ft.text, ft.x, ft.y);
    actx.fillStyle = ft.color; actx.fillText(ft.text, ft.x, ft.y); actx.restore();
  });

  actx.restore();
  animFrameId = requestAnimationFrame(battleLoop);
}

export function initBattle() {
  registerBattleHooks({
    startBattle,
    isBattleRunning: () => battleRunning,
    endBattle,
    updateRematchUI,
    onRivalLeft: () => {
      if (rival) { rival.vx = 0; rival.vy = 0; }
      updateBattleHUD();
    },
    onRemoteState: (data) => {
      if (!rival || mpState.rivalLeftMatch || !arenaCanvas.width || !arenaCanvas.height) return;
      if (typeof data.seq === 'number') {
        if (data.seq <= lastRemoteSeq) return;
        lastRemoteSeq = data.seq;
      }
      remoteSnapshotAge = 0;
      rival.targetX = data.nx * arenaCanvas.width;
      rival.targetY = data.ny * arenaCanvas.height;
      rival.vx = data.nvx * arenaCanvas.width;
      rival.vy = data.nvy * arenaCanvas.height;
      rival.targetAngle = data.stickAngle;
      rival.dashBoostTimer = data.dashBoostTimer || 0;
      if (typeof data.hp === 'number') {
        rival.hp = Math.max(0, Math.min(rival.maxHp, data.hp));
        updateBattleHUD();
      }
    },
    onRemoteDash: (data) => {
      if (!rival || mpState.rivalLeftMatch || !arenaCanvas.width || !arenaCanvas.height) return;
      const dashSpeed = Math.max(arenaCanvas.width, arenaCanvas.height) * 1.1;
      rival.vx = Math.cos(data.angle) * dashSpeed;
      rival.vy = Math.sin(data.angle) * dashSpeed;
      rival.targetX = rival.x + rival.vx * 0.14;
      rival.targetY = rival.y + rival.vy * 0.14;
      rival.dashBoostTimer = 0.55;
      spawnSparks(rival.x, rival.y, rival.color, 16);
    },
    onRemoteHitYou: (data) => {
      if (!player || player.invuln > 0 || !battleRunning || mpState.rivalLeftMatch) return;
      applyDamageToBall(player, data.dmg, data.isCrit, data.hitXRatio * arenaCanvas.width, data.hitYRatio * arenaCanvas.height, data.knockAngle, true);
    },
    onRemoteKoSync: () => {
      if (battleRunning && !mpState.rivalLeftMatch) { rival.hp = 0; updateBattleHUD(); endBattle(true); }
    }
  });

  arenaCanvas.addEventListener('touchstart', (e) => {
    if (!battleRunning) return;
    e.preventDefault();
    const halfW = arenaCanvas.width * 0.5;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.clientX < halfW && swipeTouchId === null) {
        swipeTouchId = t.identifier; swipeStart = { x: t.clientX, y: t.clientY }; swipeCurrent = { x: t.clientX, y: t.clientY };
      } else if (t.clientX >= halfW && joyTouchId === null) {
        joyTouchId = t.identifier; joyCenter = { x: t.clientX, y: t.clientY }; joyPos = { x: t.clientX, y: t.clientY }; joyActive = true;
      }
    }
  }, { passive: false });

  arenaCanvas.addEventListener('touchmove', (e) => {
    if (!battleRunning) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === swipeTouchId) swipeCurrent = { x: t.clientX, y: t.clientY };
      else if (t.identifier === joyTouchId) {
        const dx = t.clientX - joyCenter.x; const dy = t.clientY - joyCenter.y; const dist = Math.hypot(dx, dy);
        if (dist > 4) player.stickAngle = Math.atan2(dy, dx);
        joyPos = dist > JOY_MAX_RADIUS
          ? { x: joyCenter.x + (dx / dist) * JOY_MAX_RADIUS, y: joyCenter.y + (dy / dist) * JOY_MAX_RADIUS }
          : { x: t.clientX, y: t.clientY };
      }
    }
  }, { passive: false });

  arenaCanvas.addEventListener('touchend', (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === swipeTouchId) {
        const dist = Math.hypot(swipeCurrent.x - swipeStart.x, swipeCurrent.y - swipeStart.y);
        if (dist > 18 && player.dashCooldown <= 0) {
          const angle = Math.atan2(swipeCurrent.y - swipeStart.y, swipeCurrent.x - swipeStart.x);
          triggerDash(player, angle);
          if (mpState.gameMode === 'mp' && !mpState.rivalLeftMatch && mpState.conn && mpState.conn.open) {
            try { mpState.conn.send({ type: 'dash', angle }); } catch (_) {}
          }
        }
        swipeTouchId = null;
      } else if (t.identifier === joyTouchId) {
        joyTouchId = null; joyActive = false;
      }
    }
  });

  arenaCanvas.addEventListener('mousemove', (e) => {
    const rect = arenaCanvas.getBoundingClientRect();
    mouseAimPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    hasMouseAim = true;
    if (battleRunning) aimPlayerTowardsMouse();
  });

  arenaCanvas.addEventListener('mousedown', (e) => {
    if (!battleRunning) return;
    const rect = arenaCanvas.getBoundingClientRect();
    mouseAimPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    hasMouseAim = true;
    aimPlayerTowardsMouse();
    if (!mpState.pcControlsEnabled && player.dashCooldown <= 0) {
      const angle = Math.atan2(mouseAimPos.y - player.y, mouseAimPos.x - player.x);
      triggerDash(player, angle);
      if (mpState.gameMode === 'mp' && !mpState.rivalLeftMatch && mpState.conn && mpState.conn.open) {
        try { mpState.conn.send({ type: 'dash', angle }); } catch (_) {}
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!mpState.pcControlsEnabled || !battleRunning) return;
    if ((e.code === 'Space' || e.key === ' ') && !e.repeat) {
      e.preventDefault();
      performPcSpaceDash();
    }
  });

  document.getElementById('rematch-btn').onclick = () => {
    if (mpState.gameMode === 'ai') { startBattle('ai'); return; }
    if (mpState.rivalLeftMatch || !mpState.conn || !mpState.conn.open || mpState.myRematchVoted) return;
    mpState.myRematchVoted = true;
    try { mpState.conn.send({ type: 'rematch_vote' }); } catch (_) {}
    if (mpState.rivalRematchVoted) startBattle('mp');
    else updateRematchUI();
  };

  const returnToMenu = () => {
    battleRunning = false;
    if (animFrameId) cancelAnimationFrame(animFrameId);
    openModeMenu(true);
  };
  document.getElementById('exit-battle-btn').onclick = returnToMenu;
  document.getElementById('menu-btn').onclick = returnToMenu;

  window.addEventListener('resize', () => {
    if (battleRunning) {
      arenaCanvas.width = battleScreen.clientWidth || window.innerWidth;
      arenaCanvas.height = battleScreen.clientHeight || window.innerHeight;
    }
  });
}
