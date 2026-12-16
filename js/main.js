import { flushCloudSaveNow, initAuthListeners, registerSessionHooks } from './firebase.js';
import { getSavedBalls, initEditor, initSlotsForCurrentContext, saveCurrentSlot, setSavedBalls } from './editor.js';
import { initMultiplayerUI, openModeMenu } from './multiplayer.js';
import { initBattle, rivalImg } from './battle.js';
import { initWaves } from './waves.js';

registerSessionHooks({
  getSavedBalls,
  setSavedBalls: (balls) => setSavedBalls(balls, 0),
  onContextChanged: initSlotsForCurrentContext,
  onProfileReady: () => openModeMenu(false),
  onBeforeAccountSwitch: async () => {
    saveCurrentSlot(true);
    await flushCloudSaveNow();
  }
});

initEditor();
initMultiplayerUI(rivalImg, null);
initBattle();
initWaves();
initAuthListeners();
