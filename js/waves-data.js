export const TOTAL_WAVES = 30;

/**
 * 32 Enemigos distintos con rasgos visuales extra (orejas, sombreros, cuernos, picos)
 * y mecánicas variadas.
 */
export const ENEMY_CATALOG = [
  { id: 'goblin_harmless', name: 'Duende Torpe', role: 'harmless', trait: 'ears', hp: 24, rScale: 0.78, speedScale: 0.9, color: '#7bed9f', eye: '#1e272e', touchDmg: 0, ability: 'none' },
  { id: 'zombie_clumsy', name: 'Zombie Marrón', role: 'clumsy_sword', trait: 'horns_broken', hp: 40, rScale: 0.92, speedScale: 0.74, color: '#795548', eye: '#ffdd59', touchDmg: 0, swordDmg: 6.5, ability: 'clumsy_swing' },
  { id: 'mage_arcane', name: 'Mago Arcano', role: 'ranged', trait: 'hat_mage', hp: 36, rScale: 0.88, speedScale: 0.82, color: '#a55eea', eye: '#ffffff', touchDmg: 3.5, ability: 'fire_orb', orbColor: '#d6a2e8', orbDmg: 7.5 },
  { id: 'slime_bouncer', name: 'Slime Rebotón', role: 'contact', trait: 'crest', hp: 32, rScale: 0.9, speedScale: 0.92, color: '#26de81', eye: '#0f3822', touchDmg: 5.5, ability: 'bounce_surge' },
  { id: 'skeleton_poke', name: 'Esqueleto Lanza', role: 'poke_weapon', trait: 'horns', hp: 40, rScale: 0.88, speedScale: 0.86, color: '#f1f2f6', eye: '#ff4757', touchDmg: 0, swordDmg: 7.5, ability: 'jab_thrust' },
  { id: 'pyro_imp', name: 'Diablillo Ígneo', role: 'ranged', trait: 'horns', hp: 38, rScale: 0.82, speedScale: 0.98, color: '#ff6b6b', eye: '#ffe66d', touchDmg: 4.5, ability: 'fire_orb', orbColor: '#ff9f43', orbDmg: 8.0 },
  { id: 'frost_wisp', name: 'Fuego Helado', role: 'ranged', trait: 'spikes', hp: 40, rScale: 0.85, speedScale: 0.88, color: '#48dbfb', eye: '#ffffff', touchDmg: 3.5, ability: 'frost_orb', orbColor: '#00d2d3', orbDmg: 6.5 },
  { id: 'bomber_tick', name: 'Bomba Mecha', role: 'kamikaze', trait: 'spikes', hp: 26, rScale: 0.86, speedScale: 1.02, color: '#2f3542', eye: '#ff4757', touchDmg: 11, ability: 'explode_ring' },
  { id: 'mimic_chest', name: 'Cofre Mímico', role: 'contact', trait: 'crest', hp: 56, rScale: 1.02, speedScale: 0.72, color: '#e67e22', eye: '#ffdd59', touchDmg: 8.5, ability: 'bite_lunge' },
  { id: 'bat_dart', name: 'Murciélago', role: 'dasher', trait: 'ears_bat', hp: 30, rScale: 0.76, speedScale: 1.1, color: '#574b90', eye: '#ff5252', touchDmg: 5.5, ability: 'quick_dash' },
  { id: 'golem_pebble', name: 'Gólem Piedra', role: 'tank_contact', trait: 'spikes', hp: 74, rScale: 1.15, speedScale: 0.64, color: '#95a5a6', eye: '#f39c12', touchDmg: 9.5, ability: 'ground_shock' },
  { id: 'cultist_hex', name: 'Cultista Maldito', role: 'ranged', trait: 'hat_mage', hp: 42, rScale: 0.9, speedScale: 0.8, color: '#6c5ce7', eye: '#55efc4', touchDmg: 3.5, ability: 'twin_orb', orbColor: '#a29bfe', orbDmg: 6.0 },
  { id: 'viper_fang', name: 'Víbora Veneno', role: 'dasher', trait: 'crest', hp: 36, rScale: 0.82, speedScale: 1.05, color: '#20bf6b', eye: '#ffdd59', touchDmg: 7.0, ability: 'viper_dash' },
  { id: 'knight_rust', name: 'Caballero Óxido', role: 'poke_weapon', trait: 'crest', hp: 60, rScale: 0.98, speedScale: 0.76, color: '#b2bec3', eye: '#e17055', touchDmg: 5, swordDmg: 8.5, ability: 'spin_slash' },
  { id: 'shaman_pulse', name: 'Chamán Pulso', role: 'caster_aoe', trait: 'hat_mage', hp: 45, rScale: 0.92, speedScale: 0.78, color: '#00b894', eye: '#ffeaa7', touchDmg: 4.5, ability: 'nova_ring', orbColor: '#00cec9', orbDmg: 7.0 },
  { id: 'wraith_shadow', name: 'Espectro Sombrío', role: 'dasher', trait: 'ears_bat', hp: 42, rScale: 0.88, speedScale: 1.0, color: '#353b48', eye: '#dcdde1', touchDmg: 6.5, ability: 'phase_dash' },
  { id: 'orc_bruiser', name: 'Orco Golpeador', role: 'poke_weapon', hp: 66, rScale: 1.06, speedScale: 0.74, color: '#6ab04c', eye: '#ff4757', touchDmg: 6.5, swordDmg: 9.5, ability: 'heavy_cleave' },
  { id: 'spark_drone', name: 'Chispa Eléctrica', role: 'ranged', trait: 'spikes', hp: 34, rScale: 0.8, speedScale: 1.08, color: '#feca57', eye: '#1e272e', touchDmg: 5, ability: 'volt_orb', orbColor: '#ffdd59', orbDmg: 7.5 },
  { id: 'fungus_spore', name: 'Hongo Espora', role: 'caster_aoe', trait: 'hat_mage', hp: 44, rScale: 0.94, speedScale: 0.76, color: '#ff9ff3', eye: '#2d3436', touchDmg: 4.5, ability: 'spore_burst', orbColor: '#f368e0', orbDmg: 6.5 },
  { id: 'bandit_dagger', name: 'Bandido Daga', role: 'poke_weapon', trait: 'ears', hp: 40, rScale: 0.86, speedScale: 1.0, color: '#d63031', eye: '#ffffff', touchDmg: 3.5, swordDmg: 7.5, ability: 'quick_slash' },
  { id: 'cactus_thorns', name: 'Cactus Espinas', role: 'contact', trait: 'spikes', hp: 50, rScale: 0.96, speedScale: 0.8, color: '#009432', eye: '#ffdd59', touchDmg: 8.0, ability: 'thorn_nova', orbColor: '#badc58', orbDmg: 6.0 },
  { id: 'magma_blob', name: 'Blob de Magma', role: 'contact', trait: 'horns', hp: 54, rScale: 1.0, speedScale: 0.82, color: '#eb4d4b', eye: '#ffdd59', touchDmg: 9.0, ability: 'ember_shot', orbColor: '#ff7979', orbDmg: 7.5 },
  { id: 'phantom_archer', name: 'Arquero Fantasma', role: 'ranged', trait: 'ears', hp: 40, rScale: 0.88, speedScale: 0.9, color: '#c7ecee', eye: '#130f40', touchDmg: 3, ability: 'fast_arrow', orbColor: '#7ed6df', orbDmg: 8.0 },
  { id: 'troll_club', name: 'Trol Mazo', role: 'poke_weapon', trait: 'ears', hp: 72, rScale: 1.12, speedScale: 0.7, color: '#30336b', eye: '#ff6b81', touchDmg: 7.5, swordDmg: 10.0, ability: 'slam_dash' },
  { id: 'gremlin_jester', name: 'Duende Burlón', role: 'harmless', trait: 'hat_mage', hp: 30, rScale: 0.8, speedScale: 1.0, color: '#badc58', eye: '#6ab04c', touchDmg: 0, ability: 'none' },
  { id: 'void_eye', name: 'Ojo del Vacío', role: 'ranged', trait: 'spikes', hp: 48, rScale: 0.95, speedScale: 0.84, color: '#192a56', eye: '#e84118', touchDmg: 5.5, ability: 'void_orb', orbColor: '#9c88ff', orbDmg: 8.5 },
  { id: 'sand_scarab', name: 'Escarabajo Arena', role: 'dasher', trait: 'horns', hp: 48, rScale: 0.9, speedScale: 0.98, color: '#f0932b', eye: '#2c3e50', touchDmg: 7.0, ability: 'quick_dash' },
  { id: 'ice_golem_mini', name: 'Gólem Hielo', role: 'tank_contact', trait: 'spikes', hp: 68, rScale: 1.08, speedScale: 0.72, color: '#74b9ff', eye: '#ffffff', touchDmg: 8.5, ability: 'frost_orb', orbColor: '#81ecec', orbDmg: 7.0 },
  { id: 'blood_bat_king', name: 'Vampiro Ala', role: 'dasher', trait: 'ears_bat', hp: 52, rScale: 0.94, speedScale: 1.04, color: '#6d214f', eye: '#ff4757', touchDmg: 8.0, ability: 'quick_dash' },
  { id: 'clockwork_gear', name: 'Engranaje Locura', role: 'poke_weapon', trait: 'spikes', hp: 56, rScale: 0.96, speedScale: 0.92, color: '#f8a5c2', eye: '#303952', touchDmg: 6.0, swordDmg: 9.0, ability: 'spin_slash' },
  { id: 'storm_spirit', name: 'Espíritu Tormenta', role: 'caster_aoe', trait: 'crest', hp: 50, rScale: 0.92, speedScale: 0.94, color: '#54a0ff', eye: '#ffdd59', touchDmg: 6.0, ability: 'nova_ring', orbColor: '#48dbfb', orbDmg: 7.5 },
  { id: 'dread_hound', name: 'Sabueso Oscuro', role: 'dasher', trait: 'ears_bat', hp: 54, rScale: 0.95, speedScale: 1.08, color: '#222f3e', eye: '#ff4757', touchDmg: 8.0, ability: 'viper_dash' }
];

/**
 * 10 Jefes balanceados con rasgos visuales propios y cooldowns medidos.
 */
export const BOSS_CATALOG = [
  { id: 'boss_spider', name: '🕷️ Araña Tejeredora', trait: 'spider_legs', hp: 230, rScale: 1.48, speedScale: 0.8, color: '#2d3436', eye: '#ff4757', touchDmg: 8.5, swordDmg: 9.0, ability: 'spider_trap_swarm', trapCooldown: 5.4 },
  { id: 'boss_warlord', name: '⚔️ Señor del Hierro', trait: 'crown', hp: 270, rScale: 1.55, speedScale: 0.8, color: '#c0392b', eye: '#ffdd59', touchDmg: 9.5, swordDmg: 11.5, ability: 'blade_storm', trapCooldown: 3.4 },
  { id: 'boss_archmage', name: '🔮 Archimago Abisal', trait: 'hat_mage', hp: 290, rScale: 1.5, speedScale: 0.82, color: '#8e44ad', eye: '#00d2d3', touchDmg: 8.0, swordDmg: 9.0, ability: 'arcane_barrage', trapCooldown: 3.3 },
  { id: 'boss_titan_slime', name: '🟢 Coloso Gelatinoso', trait: 'crown', hp: 325, rScale: 1.62, speedScale: 0.74, color: '#27ae60', eye: '#ffffff', touchDmg: 10.5, swordDmg: 10.5, ability: 'slime_split_orbs', trapCooldown: 3.5 },
  { id: 'boss_pyro_dragon', name: '🔥 Dragón de Brasas', trait: 'horns', hp: 360, rScale: 1.58, speedScale: 0.86, color: '#e67e22', eye: '#fff200', touchDmg: 11.0, swordDmg: 12.0, ability: 'flame_ring', trapCooldown: 3.2 },
  { id: 'boss_frost_lich', name: '❄️ Lich Escarcha', trait: 'crown', hp: 390, rScale: 1.54, speedScale: 0.82, color: '#0984e3', eye: '#ffffff', touchDmg: 9.5, swordDmg: 11.0, ability: 'frost_barrage', trapCooldown: 3.3 },
  { id: 'boss_void_watcher', name: '👁️ Guardián del Vacío', trait: 'spikes', hp: 430, rScale: 1.58, speedScale: 0.85, color: '#130f40', eye: '#ff4757', touchDmg: 11.5, swordDmg: 12.5, ability: 'void_nova', trapCooldown: 3.2 },
  { id: 'boss_venom_queen', name: '🦂 Reina Venenosa', trait: 'spider_legs', hp: 465, rScale: 1.56, speedScale: 0.88, color: '#6ab04c', eye: '#ffdd59', touchDmg: 11.5, swordDmg: 12.0, ability: 'spider_trap_swarm', trapCooldown: 5.0 },
  { id: 'boss_storm_colossus', name: '⚡ Coloso de Tormenta', trait: 'crown', hp: 500, rScale: 1.64, speedScale: 0.88, color: '#2980b9', eye: '#ffdd59', touchDmg: 12.0, swordDmg: 13.0, ability: 'blade_storm', trapCooldown: 3.0 },
  { id: 'boss_overlord_ball', name: '👑 Rey Bola Suprema', trait: 'crown', hp: 560, rScale: 1.7, speedScale: 0.92, color: '#d63031', eye: '#ffdd59', touchDmg: 13.0, swordDmg: 14.5, ability: 'supreme_barrage', trapCooldown: 2.9 }
];

export function buildWavePlan(waveNumber) {
  const safeWave = Math.max(1, Math.min(TOTAL_WAVES, waveNumber));
  const count = 3 + Math.floor(safeWave * 0.95);
  const enemies = [];
  const startIdx = ((safeWave - 1) * 2) % ENEMY_CATALOG.length;

  for (let i = 0; i < count; i++) {
    const def = ENEMY_CATALOG[(startIdx + i * 3) % ENEMY_CATALOG.length];
    enemies.push({ ...def, isBoss: false });
  }

  if (safeWave % 3 === 0) {
    const bossIdx = Math.min(BOSS_CATALOG.length - 1, Math.floor(safeWave / 3) - 1);
    enemies.push({ ...BOSS_CATALOG[bossIdx], isBoss: true });
  }

  return enemies;
}
