import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls';
import { generateRooms } from './maze.js';
import { findNextStep, isPositionInRoom, getRandomHallwayPosition } from './pathfinding.js';

const canvas = document.getElementById('c');

// Scene, camera, and controls must exist before we configure the renderer
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);
// Make the scene fog much denser by default (closer near/far range)
scene.fog = new THREE.Fog(0xffffff, 0.1, 12);

// Camera and controls
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(0, 1.6, 0);
const controls = new PointerLockControls(camera, canvas);

// renderer and render mode state
let renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
// Enable shadows and configure shadow map for better quality
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// RNG state
let rng = Math.random;
let seedStr = "";
let seedInputActive = false;
const seedInputHidden = document.getElementById('seedInputHidden');

// NEW: Store current active seed for display
let currentActiveSeed = 0;

// render mode state: load from storage (default true)
const savedHd = localStorage.getItem('rooms_maze_hd');
let isHdMode = savedHd === null ? true : (savedHd === 'true');
// target frame delta (will be adjusted by render mode)
let targetDelta = 1 / 60;

// apply renderer settings based on current mode
function applyRenderMode() {
  // resolution: lower for performance, higher for HD
  const basePixelRatio = Math.min(2, window.devicePixelRatio);
  const scale = isHdMode ? 1.0 : 0.7;
  renderer.setPixelRatio(basePixelRatio * scale);
  renderer.setSize(innerWidth, innerHeight);

  // Precompile shaders for the current scene/camera to avoid first-look stutters
  renderer.compile(scene, camera);

  // fps lock: 25 for performance (authentic), ~60 for HD
  targetDelta = isHdMode ? 1 / 60 : 1 / 25;
}

// initialize renderer in performance mode
applyRenderMode();

// get pause overlay and win overlay elements
const pauseOverlay = document.getElementById('pauseOverlay');
const winOverlay = document.getElementById('winOverlay');
// NEW: Pause restart button
const pauseRestartBtn = document.getElementById('pauseRestartBtn');

// NEW: Info displays
const seedDisplayEl = document.getElementById('seedDisplay');
const difficultyDisplayEl = document.getElementById('difficultyDisplay');
const restartConfirmEl = document.getElementById('restartConfirm');
// Flashlight indicator DOM (shows ON/OFF state) and energy HUD
const flashlightIndicatorEl = document.getElementById('flashlightIndicator');
const flashlightStateEl = document.getElementById('flashlightState');
const flashEnergyEl = document.getElementById('flashEnergyDisplay');
const flashEnergyValueEl = document.getElementById('flashEnergyValue');
const flashEnergyMaxEl = document.getElementById('flashEnergyMax');

// inventory DOM elements
const inventoryEl = document.getElementById('inventory');
const useItemButtonEl = document.getElementById('useItemButton');
// exclude the use button from the general slot list so indexing remains 0-2
const invSlotEls = inventoryEl ? Array.from(inventoryEl.querySelectorAll('.inv-slot:not(#useItemButton)')) : [];
const invIconEls = inventoryEl ? Array.from(inventoryEl.querySelectorAll('.inv-icon')) : [];

// NEW: grab mobile controls DOM elements
const pauseButtonEl = document.getElementById('pauseButton');
const lookBehindButtonEl = document.getElementById('lookBehindButton');
const runToggleButtonEl = document.getElementById('runToggleButton'); // NEW
const baldicatorEl = document.getElementById('baldicator');
let baldicatorTimeout = null;
// Hide the baldicator permanently and disable in-code UI flashes.
// Use this flag to avoid changing every usage site; the element stays in DOM but is hidden.
const SHOW_BALDICATOR = false;
if (baldicatorEl) {
  baldicatorEl.style.display = 'none';
}
const joystickEl = document.getElementById('joystick');
const joystickBaseEl = document.getElementById('joystick-base');
const joystickStickEl = document.getElementById('joystick-stick');

// NEW: stamina DOM
const staminaBarEl = document.getElementById('staminaBar');
const maxStamina = 100;
let currentStamina = 100;

if (navigator.maxTouchPoints > 0) {
  if (pauseButtonEl) pauseButtonEl.style.display = 'block';
  if (lookBehindButtonEl) lookBehindButtonEl.style.display = 'flex';
  if (joystickEl) joystickEl.style.display = 'block';
}

// NEW: global game state flags
let darkModeApplied = false;
let darkModeSpeedBonus = 0;
let isPaused = false;
const pausedLook = new THREE.Euler();
let isGameOver = false;
let isGameWon = false;
let isMainMenu = true;
// NEW: input buffer to prevent interaction during load
let inputReady = false;
// NEW: debug mode
let debugNoCatch = false;
let sweepImmunityUntil = 0;

// NEW: Difficulty settings
const difficulties = ['easy', 'normal', 'hard', 'nightmare'];
const savedDiff = localStorage.getItem('rooms_maze_difficulty');
let currentDifficulty = (savedDiff && difficulties.includes(savedDiff)) ? savedDiff : 'normal';
const diffSettings = {
  easy: { color: '#00ff00', speedInc: 0.15, darkBonus: 0.9, spawnAt: 4, itemChance: 1.0, staminaNotebookFactor: 0.06, baseSpeedMult: 1.0, fog: 0xffffff, darkFog: 0x000000 },
  normal: { color: '#ffaa00', speedInc: 0.3, darkBonus: 1.0, spawnAt: 0, itemChance: 1.0, staminaNotebookFactor: 0.06, baseSpeedMult: 1.0, fog: 0xffffff, darkFog: 0x000000 },
  hard: { color: '#ff0000', speedInc: 0.4, darkBonus: 1.5, spawnAt: 0, itemChance: 0.6, staminaNotebookFactor: 0.03, baseSpeedMult: 1.0, fog: 0xffffff, darkFog: 0x000000 },
  nightmare: { color: '#8800ff', speedInc: 0.5, darkBonus: 1.5, spawnAt: 0, itemChance: 0.1, staminaNotebookFactor: 0.06, baseSpeedMult: 1.5, fog: 0x5500aa, darkFog: 0x1a0033 }
};

 // NEW: Look Behind State
let isLookingBehind = false;
const lookBehindBaseRotation = new THREE.Euler();

// NEW: Run toggle state (false = walk by default, true = run locked)
let runLock = false;

// NEW: helper to toggle pause state (shared by keyboard and button)
function togglePause() {
  isPaused = !isPaused;
  if (isPaused) {
    pausedLook.copy(camera.rotation);
  } else {
    lastFrameTime = performance.now() * 0.001;
  }
  if (pauseOverlay) {
    pauseOverlay.style.display = isPaused ? 'flex' : 'none';
    // Reset restart button state when opening/closing pause menu
    if (pauseRestartBtn) {
      pauseRestartBtn.textContent = 'restart';
      pauseRestartBtn.style.color = '#fff';
      pauseRestartBtn.style.borderColor = '#fff';
      pauseRestartConfirmed = false;
      if (pauseRestartTimeout) clearTimeout(pauseRestartTimeout);
    }
  }
}

// NEW: Pause restart button logic
let pauseRestartConfirmed = false;
let pauseRestartTimeout = null;

if (pauseRestartBtn) {
  pauseRestartBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pauseRestartConfirmed) {
      pauseRestartConfirmed = true;
      pauseRestartBtn.textContent = 'are you sure?';
      pauseRestartBtn.style.color = '#ff0000';
      pauseRestartBtn.style.borderColor = '#ff0000';
      
      if (pauseRestartTimeout) clearTimeout(pauseRestartTimeout);
      pauseRestartTimeout = setTimeout(() => {
        pauseRestartConfirmed = false;
        pauseRestartBtn.textContent = 'restart';
        pauseRestartBtn.style.color = '#fff';
        pauseRestartBtn.style.borderColor = '#fff';
      }, 5000);
    } else {
      // Confirmed
      if (pauseRestartTimeout) clearTimeout(pauseRestartTimeout);
      goToMainMenu();
    }
  });
}

// NEW: hook up pause button (if present)
if (pauseButtonEl) {
  pauseButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isGameOver || isGameWon) return;
    togglePause();
  });
}

if (useItemButtonEl) {
  const handleUse = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isGameOver || isGameWon) return;
    useHeldItem();
  };
  useItemButtonEl.addEventListener('touchstart', handleUse, { passive: false });
  useItemButtonEl.addEventListener('mousedown', handleUse);
}

 // NEW: Look Behind Button Logic
if (lookBehindButtonEl) {
  lookBehindButtonEl.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (isGameOver || isGameWon) return;
    if (!isLookingBehind) {
      lookBehindBaseRotation.copy(camera.rotation);
      isLookingBehind = true;
    }
  }, { passive: false });

  lookBehindButtonEl.addEventListener('touchend', (e) => {
    e.preventDefault();
    isLookingBehind = false;
  }, { passive: false });
}

// NEW: Run Toggle Button Logic (toggles runLock which forces sprint behavior)
if (runToggleButtonEl) {
  // show button on touch devices
  if (navigator.maxTouchPoints > 0) runToggleButtonEl.style.display = 'block';

  const setRunButtonState = () => {
    if (runLock) runToggleButtonEl.classList.add('active');
    else runToggleButtonEl.classList.remove('active');
  };

  runToggleButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isGameOver || isGameWon) return;
    runLock = !runLock;
    setRunButtonState();
  });

  // touch-friendly toggling
  runToggleButtonEl.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (isGameOver || isGameWon) return;
    runLock = !runLock;
    setRunButtonState();
  }, { passive: false });
}

// NEW: mobile joystick logic (Updated for multi-touch support)
if (joystickEl && joystickBaseEl && joystickStickEl) {
  let joystickActive = false;
  let joystickTouchId = null; // NEW: track specific finger
  let originX = 0;
  let originY = 0;
  const maxRadius = 50; // px
  const deadZone = 10; // px

  function resetJoystick() {
    joystickActive = false;
    joystickTouchId = null;
    joystickStickEl.style.transform = 'translate(-50%, -50%)';
    move.fwd = false;
    move.back = false;
    move.left = false;
    move.right = false;
    move.sprint = false;
  }

  function updateFromDelta(dx, dy) {
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < deadZone) {
      move.fwd = move.back = move.left = move.right = false;
      move.sprint = false;
      joystickStickEl.style.transform = 'translate(-50%, -50%)';
      return;
    }
    const clampedDist = Math.min(dist, maxRadius);
    const nx = dx / (dist || 1);
    const ny = dy / (dist || 1);
    const stickX = nx * clampedDist;
    const stickY = ny * clampedDist;
    joystickStickEl.style.transform = `translate(calc(-50% + ${stickX}px), calc(-50% + ${stickY}px))`;

    // Invert Y so dragging up is forward
    move.fwd  = ny < -0.3;
    move.back = ny >  0.3;
    move.left = nx < -0.3;
    move.right= nx >  0.3;

    // Do NOT auto-sprint from joystick movement; sprint only happens when the run button (runLock)
    // or keyboard Shift is used. Respect runLock so the run toggle forces sprint while moving.
    move.sprint = runLock;
  }

  joystickEl.addEventListener('touchstart', (e) => {
    if (isGameOver || isGameWon || joystickActive) return;
    const t = e.changedTouches[0];
    joystickTouchId = t.identifier;
    joystickActive = true;
    const rect = joystickBaseEl.getBoundingClientRect();
    originX = rect.left + rect.width / 2;
    originY = rect.top + rect.height / 2;
    const dx = t.clientX - originX;
    const dy = t.clientY - originY;
    updateFromDelta(dx, dy);
    // e.preventDefault(); // Don't prevent default blindly to allow multi-touch flow elsewhere if needed, but here it's fine
  }, { passive: false });

  joystickEl.addEventListener('touchmove', (e) => {
    if (!joystickActive || isGameOver || isGameWon) return;
    
    // Find our specific finger
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joystickTouchId) {
        const t = e.changedTouches[i];
        const dx = t.clientX - originX;
        const dy = t.clientY - originY;
        updateFromDelta(dx, dy);
        break;
      }
    }
    e.preventDefault();
  }, { passive: false });

  joystickEl.addEventListener('touchend', (e) => {
    if (!joystickActive) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joystickTouchId) {
        resetJoystick();
        break;
      }
    }
    e.preventDefault();
  }, { passive: false });

  joystickEl.addEventListener('touchcancel', (e) => {
    if (!joystickActive) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joystickTouchId) {
        resetJoystick();
        break;
      }
    }
    e.preventDefault();
  }, { passive: false });
}

 // NEW: Swipe to look on mobile
let lookTouchId = null;
let lookLastX = 0;
let lookLastY = 0;
const lookSpeed = 0.005;

// Camera smoothing & sensitivity: flashlight will use the immediate camera direction,
// while the visible camera rotation is smoothed/delayed to produce the "flashlight first" effect.
const CAMERA_SMOOTHING = 0.12;    // how fast the visible camera follows the real rotation (0..1, higher = snappier)
let CAMERA_SENSITIVITY = 1.6;    // multiplies rotational deltas (increase for higher sensitivity)

// initialize smoothed rotation storage
if (!camera.userData._smoothed) {
  camera.userData._smoothed = {
    x: camera.rotation.x,
    y: camera.rotation.y,
    z: camera.rotation.z
  };
}

canvas.addEventListener('touchstart', (e) => {
  if (isGameOver || isGameWon || isPaused) return;
  const t = e.changedTouches[0];
  lookTouchId = t.identifier;
  lookLastX = t.clientX;
  lookLastY = t.clientY;
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  if (isGameOver || isGameWon || isPaused || isLookingBehind) return;
  e.preventDefault();
  
  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (t.identifier === lookTouchId) {
      const dx = t.clientX - lookLastX;
      const dy = t.clientY - lookLastY;
      // Update Y tracking even if unused for look, to keep state consistent
      lookLastX = t.clientX;
      lookLastY = t.clientY;

      // Only horizontal look (yaw) allowed on mobile swipe
      camera.rotation.y -= dx * lookSpeed;
      
      break;
    }
  }
}, { passive: false });

canvas.addEventListener('touchend', (e) => {
  for (let i = 0; i < e.changedTouches.length; i++) {
    if (e.changedTouches[i].identifier === lookTouchId) {
      lookTouchId = null;
      break;
    }
  }
}, { passive: false });



// simple movement
const move = {fwd:false, back:false, left:false, right:false, sprint:false};
document.addEventListener('keydown', e=> {
  if (isMainMenu && seedInputActive) return;

  // toggle pause with P
  if (e.code === 'KeyP') {
    togglePause();
    return;
  }
  
  // NEW: R key restart logic
  if (e.code === 'KeyR') {
    if (isMainMenu || isGameOver || isGameWon) return; // Prevent restart if not playing normally
    handleRestartRequest();
    return;
  }

  // NEW: Space to look behind
  if (e.code === 'Space') {
    if (!isLookingBehind) {
      lookBehindBaseRotation.copy(camera.rotation);
      isLookingBehind = true;
    }
  }

  // NEW: F key toggles flashlight (blocked if energy depleted)
  if (e.code === 'KeyF') {
    if (!flashlight) return;
    // If no energy, force off and prevent toggle-on
    if (flashEnergy <= 0) {
      flashlight.visible = false;
      if (flashlightIndicatorEl) {
        flashlightIndicatorEl.style.display = 'block';
        flashlightIndicatorEl.classList.add('off');
        if (flashlightStateEl) flashlightStateEl.textContent = 'OFF';
        setTimeout(() => { if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none'; }, 1800);
      }
      return;
    }

    // toggle as usual
    flashlight.visible = !flashlight.visible;
    if (flashlightIndicatorEl) {
      flashlightIndicatorEl.style.display = 'block';
      if (flashlight.visible) {
        flashlightIndicatorEl.classList.remove('off');
        if (flashlightStateEl) flashlightStateEl.textContent = 'ON';
      } else {
        flashlightIndicatorEl.classList.add('off');
        if (flashlightStateEl) flashlightStateEl.textContent = 'OFF';
      }
      // auto-hide indicator after 2.5s to avoid HUD clutter
      setTimeout(() => {
        if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none';
      }, 2500);
    }
    return;
  }

  // NEW: ignore movement/input when game over
  if (isGameOver || isGameWon) return;

  // inventory slot selection with keys 1-3
  if (e.code === 'Digit1') {
    selectInventorySlot(0);
    return;
  }
  if (e.code === 'Digit2') {
    selectInventorySlot(1);
    return;
  }
  if (e.code === 'Digit3') {
    selectInventorySlot(2);
    return;
  }

  if (e.code === 'KeyW') move.fwd = true;
  if (e.code === 'KeyS') move.back = true;
  if (e.code === 'KeyA') move.left = true;
  if (e.code === 'KeyD') move.right = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') move.sprint = true;
});
document.addEventListener('keyup', e=> {
  if (e.code === 'KeyW') move.fwd = false;
  if (e.code === 'KeyS') move.back = false;
  if (e.code === 'KeyA') move.left = false;
  if (e.code === 'KeyD') move.right = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') move.sprint = false;
  // NEW: Release space to stop looking behind
  if (e.code === 'Space') isLookingBehind = false;
});

const clock = new THREE.Clock();

// build maze
const TILE = 3; // each grid cell is 3 units, making cells physically larger
const GW = 60, GH = 60;
let grid = [], rooms = [], doors = [], blockedDoorEdges = [];
const blockedPathSet = new Set();

function initGame() {
  // Setup RNG
  let seedVal;
  if (seedStr === "" || isNaN(parseInt(seedStr, 10))) {
    seedVal = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  } else {
    seedVal = parseInt(seedStr, 10);
  }
  currentActiveSeed = seedVal; // Store for display

  // Mulberry32
  rng = function() {
    let t = seedVal += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }

  // Clear existing
  floorGroup.clear();
  roofGroup.clear();
  wallGroup.clear();
  doorGroup.clear();
  itemGroup.clear();
  exitGroup.clear();
  notebookGroup.clear();
  colliders.length = 0;
  doorStates.length = 0;
  itemStates.length = 0;
  notebookStates.length = 0;
  exitStates.length = 0;
  activeSplashes.length = 0;
  splashGroup.clear();
  blockedPathSet.clear();

  // Reset Enemy Mesh (fix for persisting enemy position on restart)
  if (enemyMesh) {
    scene.remove(enemyMesh);
    enemyMesh = null;
  }

  // Reset Game State
  darkModeApplied = false;
  isJumpScare = false;
  hasResetOnCatch = false;
  
  // Reset AI State
  chaserAI.state = AI_STATES.ROAMING;
  chaserAI.heardDoorPos = null;
  chaserAI.investigatingRoomIndex = null;
  chaserAI.isInvestigating = false;
  chaserAI.lastSeenPlayerPos = null;
  chaserAI.roamingTarget = null;
  chaserAI.roamingTimer = 0;

  // Reset Enemy Physics State
  enemyState.pushTime = 0;
  enemyState.pushDir = null;
  enemyState.pushAttachedSplash = null;
  enemyState.lastPathUpdate = 0;
  enemyState.targetGridX = 0;
  enemyState.targetGridY = 0;

  // NEW: Reset Sweep
  sweepAI.active = false;
  sweepAI.state = 'IDLE';
  sweepAI.pushing = false;
  sweepAI.nextSweepTime = 0;

  // Generate Maze
  const result = generateRooms(GW, GH, undefined, 600, 12, rng);
  grid = result.grid;
  rooms = result.rooms;
  doors = result.doors;
  blockedDoorEdges = result.blockedDoorEdges || [];

  // Setup Sweep Base
  if (result.specialRoom) {
    sweepAI.baseGridX = result.specialRoom.x;
    sweepAI.baseGridY = result.specialRoom.y;
    spawnSweep();
  } else {
    // Cleanup if exists from prior game but not used in this one
    if (sweepMesh) {
      scene.remove(sweepMesh);
      sweepMesh = null;
    }
  }

  // Pre-calculate blocked paths where walls exist between connected grid cells
  for (const b of blockedDoorEdges) {
    let nx = b.x, ny = b.y;
    if (b.dir === 'N') ny -= 1;
    else if (b.dir === 'S') ny += 1;
    else if (b.dir === 'E') nx += 1;
    else if (b.dir === 'W') nx -= 1;
    // Store blocked edge bidirectionally: "x,y|nx,ny"
    blockedPathSet.add(`${b.x},${b.y}|${nx},${ny}`);
    blockedPathSet.add(`${nx},${ny}|${b.x},${b.y}`);
  }

  // Create floor tiles and roof
  for(let y=0;y<GH;y++){
    for(let x=0;x<GW;x++){
      if (grid[y][x]){
        const floor = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE), floorMat);
        floor.rotation.x = -Math.PI/2;
        floor.position.set((x - GW/2 + 0.5)*TILE, 0, (y - GH/2 + 0.5)*TILE);
        floor.receiveShadow = true;
        // store base rotation for shake effect
        floor.userData.baseRotation = floor.rotation.clone();
        floorGroup.add(floor);

        const roof = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE), roofMat);
        roof.rotation.x = Math.PI/2;
        // place roof exactly on top of walls (slightly above to avoid z-fighting)
        roof.position.set((x - GW/2 + 0.5)*TILE, wallHeight - 0.02, (y - GH/2 + 0.5)*TILE);
        // store base rotation for shake effect
        roof.userData.baseRotation = roof.rotation.clone();
        roofGroup.add(roof);
      }
    }
  }

  // Build walls
  // Build a quick lookup for door edges so we can skip walls where a door exists
  const doorEdgeSet = new Set();
  if (Array.isArray(doors)) {
    for (const d of doors) {
      doorEdgeSet.add(`${d.x},${d.y},${d.dir}`);
    }
  }

  // NEW: track hallway cells that already have posters to enforce spacing
  const posterCells = [];

  for(let y=0;y<GH;y++){
    for(let x=0;x<GW;x++){
      if (!grid[y][x]) continue;
      const cx = (x - GW/2 + 0.5)*TILE;
      const cz = (y - GH/2 + 0.5)*TILE;
      // check four neighbors; if neighbor is empty -> wall
      const neighbors = [
        {dx:0,dy:-1,dir:'N'},
        {dx:1,dy:0,dir:'E'},
        {dx:0,dy:1,dir:'S'},
        {dx:-1,dy:0,dir:'W'}
      ];
      for(const n of neighbors){
        const nx = x + n.dx, ny = y + n.dy;
        const needWall = (nx < 0 || nx >= GW || ny < 0 || ny >= GH) || !grid[ny][nx];
        if (!needWall) continue;

        // skip this wall if it corresponds to a door edge
        if (doorEdgeSet.has(`${x},${y},${n.dir}`)) continue;

        // Wall as a single plane facing into the room/corridor
        const geom = new THREE.PlaneGeometry(
          TILE,          // full tile width
          wallHeight     // uniform wall height
        );

        // NEW: 1-in-12 chance to turn hallway walls into posters (random poster texture),
        // but only if no other poster is within a 3-cell radius.
        let wallMaterial = wallMat;
        const isHallwayTile = !roomAtGrid(x, y);
        if (isHallwayTile && posterMats.length && rng() < 0.1) {
          let tooClose = false;
          for (const p of posterCells) {
            const dx = p.x - x;
            const dy = p.y - y;
            if (dx*dx + dy*dy <= 9) { // 3-cell radius
              tooClose = true;
              break;
            }
          }
          if (!tooClose) {
            // Check neighbors within 7-cell radius to avoid same poster texture
            const usedIndices = new Set();
            for (const p of posterCells) {
              const dx = p.x - x;
              const dy = p.y - y;
              if (dx*dx + dy*dy <= 49) { // 7^2 = 49
                if (p.matIndex !== undefined) usedIndices.add(p.matIndex);
              }
            }

            // If all variants are used nearby (unlikely), fallback to all indices
            if (usedIndices.size === posterMats.length) {
              usedIndices.clear();
              for (let i = 0; i < posterMats.length; i++) usedIndices.add(i);
            }

            const chosenIdx = Array.from(usedIndices)[Math.floor(rng() * usedIndices.size)];
            wallMaterial = posterMats[chosenIdx];
            posterCells.push({ x, y, matIndex: chosenIdx });
          }
        }

        const mesh = new THREE.Mesh(geom, wallMaterial);
        mesh.position.set(
          cx + (n.dx * TILE)/2,
          wallHeight/2,
          cz + (n.dy * TILE)/2
        );

        // Collect potential vent candidate spots on any room interior wall (we'll place vents later to enforce global rules)
        try {
          const interiorRoom = roomAtGrid(x, y);
          const doorEdgeKey = `${x},${y},${n.dir}`;
          // Only consider walls that face a room interior and are not a door edge
          if (interiorRoom && !doorEdgeSet.has(doorEdgeKey)) {
            // create a candidate entry (we do NOT place a mesh here)
            if (!window._ventCandidates) window._ventCandidates = [];
            const inset = -0.12;
            const candidatePos = new THREE.Vector3(
              cx + (n.dx * TILE)/2 + (n.dx * inset),
              wallHeight/2,
              cz + (n.dy * TILE)/2 + (n.dy * inset)
            );
            window._ventCandidates.push({
              roomIndex: rooms.findIndex(r => r === interiorRoom),
              x, y, dir: n.dir,
              pos: candidatePos.clone()
            });
          }
        } catch (e) {
          // defensive: ignore vent candidate errors
        }

        // Orient plane so its front side faces the interior tile (this cell)
        if (n.dir === 'N') {
          // neighbor is north, interior is south => normal +Z
          mesh.rotation.y = 0;
        } else if (n.dir === 'S') {
          // neighbor is south, interior is north => normal -Z
          mesh.rotation.y = Math.PI;
        } else if (n.dir === 'E') {
          // neighbor is east, interior is west => normal -X
          mesh.rotation.y = -Math.PI / 2;
        } else if (n.dir === 'W') {
          // neighbor is west, interior is east => normal +X
          mesh.rotation.y = Math.PI / 2;
        }

        wallGroup.add(mesh);
        colliders.push(mesh);
      }
    }
  }

  // Add solid walls for non-door candidate edges
  if (Array.isArray(blockedDoorEdges)) {
    for (const b of blockedDoorEdges) {
      const x = b.x;
      const y = b.y;
      const dir = b.dir;

      const cx = (x - GW/2 + 0.5)*TILE;
      const cz = (y - GH/2 + 0.5)*TILE;

      const geom = new THREE.PlaneGeometry(TILE, wallHeight);

      // For blocked door edges we keep the standard wall material (room-side walls)
      const mesh = new THREE.Mesh(geom, wallMat);

      let dx = 0, dz = 0, rotY = 0;
      if (dir === 'N') {
        dz = -TILE/2;
        rotY = 0;
      } else if (dir === 'S') {
        dz = TILE/2;
        rotY = Math.PI;
      } else if (dir === 'W') {
        dx = -TILE/2;
        rotY = Math.PI/2;
      } else if (dir === 'E') {
        dx = TILE/2;
        rotY = -Math.PI/2;
      }

      mesh.position.set(cx + dx, wallHeight/2, cz + dz);
      mesh.rotation.y = rotY;

      wallGroup.add(mesh);
      colliders.push(mesh);
    }
  }

  // After building walls, place exactly 3 vents per map from collected candidates,
  // with a distribution either (2 safe rooms + 1 non-safe) OR (1 safe + 2 non-safe).
  // We use the gathered candidate positions stored in window._ventCandidates.
  (function placeVentsFromCandidates() {
    const candidates = (window._ventCandidates || []).slice();
    // early exit if no candidates
    if (!candidates.length) {
      // still ensure ventList is empty and ventGroup cleared
      while (ventGroup.children.length) ventGroup.remove(ventGroup.children[0]);
    } else {
      // Group candidates by room index
      const byRoom = new Map();
      for (const c of candidates) {
        if (!byRoom.has(c.roomIndex)) byRoom.set(c.roomIndex, []);
        byRoom.get(c.roomIndex).push(c);
      }

      // categorize room indices into safe/non-safe sets
      const safeRoomIndices = [];
      const nonSafeRoomIndices = [];
      for (let i = 0; i < rooms.length; i++) {
        if (rooms[i].safe) safeRoomIndices.push(i);
        else nonSafeRoomIndices.push(i);
      }

      // Decide distribution randomly: true => 2 safe + 1 non-safe, false => 1 safe + 2 non-safe
      const preferTwoSafe = (rng() < 0.5);

      // Build target counts with fallbacks to available rooms
      let targetSafe = preferTwoSafe ? 2 : 1;
      let targetNonSafe = 3 - targetSafe;

      if (safeRoomIndices.length < targetSafe) {
        // not enough safe rooms; shift counts
        const shortage = targetSafe - safeRoomIndices.length;
        targetSafe -= shortage;
        targetNonSafe += shortage;
      }
      if (nonSafeRoomIndices.length < targetNonSafe) {
        const shortage = targetNonSafe - nonSafeRoomIndices.length;
        targetNonSafe -= shortage;
        targetSafe += shortage;
      }

      // Helper to pick a vent candidate from a room index
      function pickCandidateFromRoom(ridx) {
        const list = byRoom.get(ridx) || [];
        if (!list.length) return null;
        return list[Math.floor(rng() * list.length)];
      }

      // Select rooms for vents without duplicate room picks where possible
      const chosenVentRecords = [];

      // pick safe-room vents
      const shuffledSafe = safeRoomIndices.slice().sort(() => rng() - 0.5);
      for (let i = 0; i < shuffledSafe.length && chosenVentRecords.length < targetSafe; i++) {
        const ridx = shuffledSafe[i];
        const cand = pickCandidateFromRoom(ridx);
        if (cand) chosenVentRecords.push(cand);
      }

      // pick non-safe-room vents
      const shuffledNonSafe = nonSafeRoomIndices.slice().sort(() => rng() - 0.5);
      for (let i = 0; i < shuffledNonSafe.length && chosenVentRecords.length < (targetSafe + targetNonSafe); i++) {
        const ridx = shuffledNonSafe[i];
        const cand = pickCandidateFromRoom(ridx);
        if (cand) chosenVentRecords.push(cand);
      }

      // If we still have fewer than 3 vents (due to lack of candidates in chosen rooms),
      // fill remaining slots by picking any remaining candidates regardless of room duplication.
      const remainingCandidates = candidates.slice();
      while (chosenVentRecords.length < 3 && remainingCandidates.length) {
        const idx = Math.floor(rng() * remainingCandidates.length);
        chosenVentRecords.push(remainingCandidates.splice(idx, 1)[0]);
      }

      // Limit to exactly 3 vents
      const finalVents = chosenVentRecords.slice(0, 3);

      // Clear any existing vent meshes and ventList
      while (ventGroup.children.length) ventGroup.remove(ventGroup.children[0]);
      ventList.length = 0;

      // Create vent meshes from final selections
      for (const v of finalVents) {
        const ventW = TILE * 0.6;
        const ventH = wallHeight * 0.35;
        const ventGeom = new THREE.PlaneGeometry(ventW, ventH);
        const ventMesh = new THREE.Mesh(ventGeom, ventMat);

        ventMesh.position.copy(v.pos);
        // orient vent based on direction so it faces into the room
        if (v.dir === 'N') ventMesh.rotation.y = 0;
        else if (v.dir === 'S') ventMesh.rotation.y = Math.PI;
        else if (v.dir === 'E') ventMesh.rotation.y = -Math.PI / 2;
        else if (v.dir === 'W') ventMesh.rotation.y = Math.PI / 2;

        ventGroup.add(ventMesh);
        ventList.push({
          x: v.x,
          y: v.y,
          dir: v.dir,
          pos: ventMesh.position.clone(),
          roomIndex: v.roomIndex
        });
      }
    }
    // cleanup temp candidate store
    window._ventCandidates = [];
  })();

  for (const wall of wallGroup.children) {
    // store base rotation for shake effect
    wall.userData.baseRotation = wall.rotation.clone();
    // allow walls to receive and cast shadows for realistic lighting
    if (wall.material) {
      wall.castShadow = true;
      wall.receiveShadow = true;
    }
  }

  // colliderBoxes update in separate step but here we can't easily access the const colliderBoxes
  // so we'll just rebuild them after
  
  // Create doors
  if (Array.isArray(doors)) {
    for (const d of doors) {
      const x = d.x;
      const y = d.y;
      const dir = d.dir;

      const cx = (x - GW/2 + 0.5)*TILE;
      const cz = (y - GH/2 + 0.5)*TILE;

      const geom = new THREE.PlaneGeometry(TILE, wallHeight);

      // group with separate front (room-facing) and back (corridor-facing) planes
      const group = new THREE.Group();

      // Choose door textures: use safe-room door textures if this door belongs to a safe room
      // We clone materials per-door so we can animate emissive (green flicker) per safe door.
      let frontMatTemplate = doorClosedMat;
      let backMatTemplate = doorClosedMat;
      let frontOpenedTemplate = doorOpenedMat;
      let backOpenedTemplate = doorOpenedBackMat;

      if (typeof d.room === 'number' && d.room >= 0 && rooms[d.room] && rooms[d.room].safe) {
        frontMatTemplate = safeDoorClosedMat;
        backMatTemplate = safeDoorClosedBackMat;
        frontOpenedTemplate = safeDoorOpenedMat;
        backOpenedTemplate = safeDoorOpenedBackMat;
      }

      // clone to create unique materials for this door so we can animate emissive per-door
      const frontMat = frontMatTemplate.clone();
      const backMat = backMatTemplate.clone();
      const frontOpenedMat = frontOpenedTemplate.clone();
      const backOpenedMat = backOpenedTemplate.clone();

      // Ensure emissive is initially off; for safe doors we'll animate it later
      // Keep material emissive off by default; use a small world-space light for safe-door flashing instead of tinting textures.
      frontMat.emissive = new THREE.Color(0x000000);
      frontMat.emissiveIntensity = 0;
      backMat.emissive = new THREE.Color(0x000000);
      backMat.emissiveIntensity = 0;
      frontOpenedMat.emissive = new THREE.Color(0x000000);
      frontOpenedMat.emissiveIntensity = 0;
      backOpenedMat.emissive = new THREE.Color(0x000000);
      backOpenedMat.emissiveIntensity = 0;

      // Instead of adding costly PointLight objects per safe door (which were laggy on some devices),
      // mark the door as a safe-door and set up emissive color placeholders on the cloned materials.
      // We'll animate material.emissiveIntensity later with cheap math (no scene lights).
      let safeLight = null;
      let safeInnerLight = null;
      if ((typeof d.room === 'number' && d.room >= 0 && rooms[d.room] && rooms[d.room].safe) || (d.room === -1 && false)) {
        // mark door as safe (no emissive/flashing)
        frontMat.userData = frontMat.userData || {};
        backMat.userData = backMat.userData || {};
      }

      const front = new THREE.Mesh(geom, frontMat);
      const back = new THREE.Mesh(geom, backMat);
      // doors should cast and receive shadows so they occlude flashlight beam
      front.castShadow = true;
      front.receiveShadow = true;
      back.castShadow = true;
      back.receiveShadow = true;

      let dx = 0, dz = 0, rotY = 0;
      if (dir === 'N') {
        dz = -TILE/2;
        rotY = 0;
      } else if (dir === 'S') {
        dz = TILE/2;
        rotY = Math.PI;
      } else if (dir === 'W') {
        dx = -TILE/2;
        rotY = Math.PI/2;
      } else if (dir === 'E') {
        dx = TILE/2;
        rotY = -Math.PI/2;
      }

      group.position.set(cx + dx, wallHeight/2, cz + dz);
      group.rotation.y = rotY;

      // front faces the room, back faces the corridor
      front.position.set(0, 0, 0);
      front.rotation.set(0, 0, 0);

      back.position.set(0, 0, 0);
      back.rotation.y = Math.PI;

      group.add(front);
      group.add(back);

      doorGroup.add(group);

      // store base rotation for shake effect
      group.userData.baseRotation = group.rotation.clone();

      const box = new THREE.Box3().setFromObject(group);
      // expand box for consistent collision thickness
      box.expandByScalar(0.15);

      // store original closed/opened material references on the state so open/close restores correctly
      doorStates.push({
        group,
        front,
        back,
        box,
        openUntil: 0,
        isOpen: false,
        roomIndex: d.room,
        // keep copies for restoration and to allow per-door control
        _frontClosedMat: frontMat,
        _backClosedMat: backMat,
        _frontOpenedMat: frontOpenedMat,
        _backOpenedMat: backOpenedMat,
        // mark safe flag and attach the world-space lights (if any)
        _isSafeDoor: (typeof d.room === 'number' && d.room >= 0 && rooms[d.room] && rooms[d.room].safe) || (d.room === -1 && false),
        _safeLight: safeLight,
        _safeInnerLight: safeInnerLight
      });
    }
  }

  // Notebooks
  for (const r of rooms) {
    const cx = (r.x + r.w/2 - GW/2) * TILE;
    const cz = (r.y + r.h/2 - GH/2) * TILE;
    const geom = new THREE.PlaneGeometry(1.2, 1.2);
    const mesh = new THREE.Mesh(geom, notebookMat);
    mesh.position.set(cx, wallHeight / 2, cz);
    // billboard the notebook to always face the camera initially
    mesh.rotation.y = 0;
    notebookGroup.add(mesh);
    notebookStates.push({
      mesh,
      collected: false,
      baseY: wallHeight / 2
    });
  }
  
  // Re-calc collider boxes
  colliderBoxes.length = 0;
  for(const c of colliders) {
    const box = new THREE.Box3().setFromObject(c);
    box.expandByScalar(0.3);
    colliderBoxes.push(box);
  }
  
  // Spawn Player - ensure player spawns inside a safe room when possible
  if (rooms.length){
    // try to find rooms flagged safe
    const safeRooms = rooms.filter(r => r.safe);
    let sx = 0, sz = 0;

    if (safeRooms.length) {
      // pick a random safe room and spawn at its center
      const chosen = safeRooms[Math.floor(rng() * safeRooms.length)];
      const centerGX = chosen.x + chosen.w / 2 - GW / 2;
      const centerGY = chosen.y + chosen.h / 2 - GH / 2;
      sx = centerGX * TILE;
      sz = centerGY * TILE;
    } else {
      // fallback: place in a hallway tile (original behavior)
      const hallwayTiles = [];
      for (let y = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++) {
          if (!grid[y][x]) continue;
          if (roomAtGrid(x, y)) continue;
          hallwayTiles.push({ x, y });
        }
      }
      if (hallwayTiles.length) {
        const choice = hallwayTiles[Math.floor(rng() * hallwayTiles.length)];
        sx = (choice.x - GW/2 + 0.5) * TILE;
        sz = (choice.y - GH/2 + 0.5) * TILE;
      } else {
        // ultimate fallback to largest room center
        let best = rooms[0];
        let bestArea = best.w * best.h;
        for (let i = 1; i < rooms.length; i++) {
          const a = rooms[i].w * rooms[i].h;
          if (a > bestArea) { best = rooms[i]; bestArea = a; }
        }
        let gx, gz;
        if (bestArea > 2) {
          gx = best.x + best.w/2;
          gz = best.y + best.h/2;
        } else {
          gx = GW/2;
          gz = GH/2;
        }
        sx = (gx - GW/2) * TILE;
        sz = (gz - GH/2) * TILE;
      }
    }
    controls.getObject().position.set(sx, 1.6, sz);
  }

  // Spawn Enemy
  const settings = diffSettings[currentDifficulty];
  
  // Reset scene environment -> start bright white environment; flashlight stays off until 2 notebooks collected
  scene.background = new THREE.Color(0xffffff);
  // Start with heavier fog so visibility is reduced from the beginning
  if (scene.fog) {
    scene.fog.near = 0.1;
    scene.fog.far = 12;
  }

  // keep fog white at start
  scene.fog.color.setHex(0xffffff);

  // restore ambient & directional lighting for bright start (flashlight still available but initially off)
  if (ambientLight) ambientLight.intensity = 1.4;
  if (dir) dir.intensity = 3.0;

  // NOTE: Baldi and Principal will spawn later when the player collects 2 notebooks.
  
  totalRooms = rooms.length;
  notebooksCollected = 0;
  exitsCollected = 0;
  updateNotebookCounter();
  if (notebookCounterEl) notebookCounterEl.style.display = 'block';

  spawnRoomItems();
  spawnHallwayItems();
  spawnExits();
  
  // Update Info UI
  updateInfoDisplays();

  // Create a world-space spotlight to act as the player's flashlight (not parented to the camera).
  if (!flashlight) {
    // SpotLight acts as a realistic flashlight cone focused on the ground (narrower, limited range).
    // Use a tighter cone angle, lower penumbra and limited distance so the beam illuminates the floor but not the ceiling.
    // create a spotlight configured as a handheld flashlight that casts real-time shadows
    // Create spotlight configured as a realistic, brighter handheld flashlight:
    // - stronger intensity, longer distance, tighter cone and slightly lower penumbra for a crisp hotspot
    // - higher shadow resolution for crisper shadows from the beam
    flashlight = new THREE.SpotLight(0xffffff, 12.0, 240, Math.PI / 6, 0.12, 2.2);
    // enable shadows for realistic blocking
    flashlight.castShadow = true;
    // shadow map resolution: increase for crisper, more realistic shadow edges (may cost a bit more GPU)
    flashlight.shadow.mapSize.width = 4096;
    flashlight.shadow.mapSize.height = 4096;
    // configure shadow camera so shadows project to the floor nicely
    flashlight.shadow.camera.near = 0.12;
    flashlight.shadow.camera.far = 200;
    flashlight.shadow.bias = -0.00045;

    // beam characteristics tuned for a believable handheld torch:
    // tighter cone (smaller angle) for a focused hotspot and slightly lower penumbra for sharper falloff
    flashlight.penumbra = 0.12;
    flashlight.angle = Math.PI / 14;
    // modestly stronger decay so intensity falls off naturally with distance
    flashlight.decay = 2.2;

    // Create a separate target object in the scene so the spotlight points at a world position.
    flashlightTarget = new THREE.Object3D();
    scene.add(flashlightTarget);

    // Add the spotlight to the scene (we'll update its world position and target each frame)
    scene.add(flashlight);
    flashlight.target = flashlightTarget;
  }

  // Ensure flashlight is OFF whenever a new game starts (we start bright white environment; flashlight will auto-enable later)
  if (flashlight) {
    flashlight.visible = false;
    // reset battery energy to full on new game
    flashEnergy = FLASH_MAX_ENERGY;
    flashEnergyLastTick = clock.getElapsedTime();

    // Update energy HUD values
    if (flashEnergyEl && flashEnergyValueEl && flashEnergyMaxEl) {
      flashEnergyValueEl.textContent = Math.max(0, Math.floor(flashEnergy));
      flashEnergyMaxEl.textContent = FLASH_MAX_ENERGY;
      // show HUD briefly at start
      flashEnergyEl.style.display = 'block';
      if (flashEnergyEl._hideTimeout) clearTimeout(flashEnergyEl._hideTimeout);
      flashEnergyEl._hideTimeout = setTimeout(() => { flashEnergyEl.style.display = 'none'; }, 1800);
    }

    // Ensure indicator reflects initial OFF state briefly
    if (flashlightIndicatorEl) {
      flashlightIndicatorEl.style.display = 'block';
      flashlightIndicatorEl.classList.add('off');
      if (flashlightStateEl) flashlightStateEl.textContent = 'OFF';
      // hide after a short time
      setTimeout(() => {
        if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none';
      }, 1500);
    }
  }
  // Start the Basic.mp3 loop as the initial game music
  try {
    basicSound.currentTime = 0;
    basicSound.play().catch(()=>{});
  } catch (e) {}

  // Schedule Principal whistle 60 seconds after the game starts.
  // Play only if the principal exists and the player is within audible distance,
  // and do not whistle if Baldi is currently chasing the player.
  try {
    if (principalWhistleTimeout) clearTimeout(principalWhistleTimeout);

    const WHISTLE_DELAY_MS = 60000; // 60s
    const WHISTLE_MAX_CELLS = 14; // audible radius in tiles
    principalWhistleTimeout = setTimeout(() => {
      try {
        // Defensive checks: must have principal and player present
        if (!principalMesh || !controls || !controls.getObject) return;

        // If Baldi exists and is actively chasing (FOUND or ANGRY), do not whistle
        if (enemyMesh && (chaserAI.state === AI_STATES.FOUND || chaserAI.state === AI_STATES.ANGRY)) {
          return;
        }

        const playerPos = controls.getObject().position;
        const dist = principalMesh.position.distanceTo(playerPos);
        const maxDist = WHISTLE_MAX_CELLS * TILE;

        // Only play if within audible range; compute volume falloff by distance
        if (dist <= maxDist) {
          let vol = 1 - Math.min(1, dist / maxDist);
          // keep a small floor so very-close whistles are noticeable
          vol = Math.max(0.12, vol);
          principalWhistleSound.currentTime = 0;
          principalWhistleSound.volume = vol;
          principalWhistleSound.play().catch(()=>{});
        }
      } catch (err) {
        // ignore playback errors
      }
    }, WHISTLE_DELAY_MS);
  } catch (e) {
    // defensive: ignore scheduling errors
  }

  // Ensure Purple Chocolate
  (function ensurePurpleChocolatePresence() {
    if (itemStates.some(it => it.type === 'purple_chocolate')) return;
    if (itemStates.length > 0) {
      const idx = Math.floor(rng() * itemStates.length);
      const it = itemStates[idx];
      it.type = 'purple_chocolate';
      it.mesh.userData.type = 'purple_chocolate';
      it.mesh.material = purpleChocolateMat;
      return;
    }
    if (!rooms.length) return;
    const r = rooms[Math.floor(rng() * rooms.length)];
    const cx = (r.x + r.w / 2 - GW / 2) * TILE;
    const cz = (r.y + r.h / 2 - GH / 2) * TILE;

    const size = 0.8;
    const geom = new THREE.PlaneGeometry(size, size);
    const mesh = new THREE.Mesh(geom, purpleChocolateMat);
    const baseY = wallHeight / 2;
    mesh.position.set(cx + 0.4, baseY, cz + 0.4);
    mesh.userData.type = 'purple_chocolate';
    itemGroup.add(mesh);
    itemStates.push({ mesh, type: 'purple_chocolate', roomIndex: null, baseY });
  })();
}

function spawnEnemy() {
  if (!rooms.length || enemyMesh) return;

  // Prefer spawning in a non-safe room. If none available (degenerate case), fall back to any room.
  let candidateRooms = rooms.map((r, idx) => ({ r, idx })).filter(o => !o.r.safe);
  if (candidateRooms.length === 0) {
    candidateRooms = rooms.map((r, idx) => ({ r, idx }));
  }

  const choice = candidateRooms[Math.floor(rng() * candidateRooms.length)];
  const r = choice.r;
  const cx = (r.x + r.w / 2 - GW / 2) * TILE;
  const cz = (r.y + r.h / 2 - GH / 2) * TILE;

  const enemyHeight = wallHeight * 0.75;
  const enemyWidth = enemyHeight * 0.3;

  if (!enemyMesh) {
    const geom = new THREE.PlaneGeometry(enemyWidth, enemyHeight);
    enemyMesh = new THREE.Mesh(geom, enemyMat);
    // let enemy billboard cast a subtle shadow so it blocks flashlight naturally
    enemyMesh.castShadow = true;
    enemyMesh.receiveShadow = false;
    scene.add(enemyMesh);
  }
  
  enemyMesh.position.set(cx, enemyHeight / 2, cz);
  enemyState.gridX = Math.floor(r.x + r.w / 2);
  enemyState.gridY = Math.floor(r.y + r.h / 2);

  // Always give Baldi an initial navigation target/tracker immediately when he spawns.
  // If the player exists, prefer the player's current grid pos; otherwise pick a roaming target.
  const playerObj = controls.getObject();
  if (playerObj) {
    const pgx = Math.floor((playerObj.position.x / TILE) + GW/2);
    const pgy = Math.floor((playerObj.position.z / TILE) + GH/2);

    // If the player is currently inside a safe room, do NOT target them directly:
    // instead force Baldi into roaming so the chase won't start instantly.
    const playerRoom = rooms.find(r => pgx >= r.x && pgx < r.x + r.w && pgy >= r.y && pgy < r.y + r.h);
    if (playerRoom && playerRoom.safe) {
      // ensure AI is in roaming state and give a distant roaming target
      chaserAI.state = AI_STATES.ROAMING;
      chaserAI.heardDoorPos = null;
      chaserAI.investigatingRoomIndex = null;
      chaserAI.isInvestigating = false;
      chaserAI.roamingTarget = pickRoamingTarget(enemyMesh.position, 12) || pickRoamingTarget(enemyMesh.position, 6);
      enemyMesh.userData.targetPos = chaserAI.roamingTarget ? chaserAI.roamingTarget.clone() : enemyMesh.position.clone();
      enemyState.targetGridX = Math.floor(enemyMesh.userData.targetPos.x / TILE + GW/2);
      enemyState.targetGridY = Math.floor(enemyMesh.userData.targetPos.z / TILE + GH/2);
    } else {
      // store a world-space target so AI has something to visually track to from spawn
      enemyMesh.userData.targetPos = new THREE.Vector3(
        (pgx - GW/2 + 0.5) * TILE,
        enemyMesh.position.y,
        (pgy - GH/2 + 0.5) * TILE
      );
      // also seed enemyState target grid so pathing logic is ready immediately
      enemyState.targetGridX = pgx;
      enemyState.targetGridY = pgy;
    }
  } else {
    // fallback: assign a roaming target immediately
    const t = pickRoamingTarget(enemyMesh.position, 8);
    if (t) {
      enemyMesh.userData.targetPos = t.clone();
      enemyState.targetGridX = Math.floor(t.x / TILE + GW/2);
      enemyState.targetGridY = Math.floor(t.z / TILE + GH/2);
    } else {
      enemyMesh.userData.targetPos = enemyMesh.position.clone();
      enemyState.targetGridX = enemyState.gridX;
      enemyState.targetGridY = enemyState.gridY;
    }
  }

  // Ensure AI roaming state has a target so Baldi's movement is deterministic from spawn
  if (!chaserAI.roamingTarget) {
    chaserAI.roamingTarget = pickRoamingTarget(enemyMesh.position, 8);
    chaserAI.roamingTimer = clock.getElapsedTime();
  }
}

// NEW: Spawn Sweep
function spawnSweep() {
  if (!sweepMesh) {
    // Square, height of wall
    const size = wallHeight;
    const geom = new THREE.PlaneGeometry(size, size);
    sweepMesh = new THREE.Mesh(geom, sweepMat);
    scene.add(sweepMesh);
  }
  
  const wx = (sweepAI.baseGridX - GW/2 + 0.5) * TILE;
  const wz = (sweepAI.baseGridY - GH/2 + 0.5) * TILE;
  
  sweepMesh.position.set(wx, wallHeight/2, wz);
  sweepAI.active = true;
  sweepAI.state = 'IDLE';
  sweepAI.nextSweepTime = clock.getElapsedTime() + 120; // 2 minutes from now
  console.log("Sweep spawned. Next sweep at:", sweepAI.nextSweepTime);
}

function startSweepRun() {
  if (!sweepMesh) return;
  console.log("Sweep starting run!");
  sweepAI.state = 'ROAMING';
  sweepAI.sweepDuration = 0;
  sweepAI.cooldownTimer = 0;
  sweepAI.lastCheck = clock.getElapsedTime();
  
  // Pick initial target (far away to ensure roaming)
  const t = pickRoamingTarget(sweepMesh ? sweepMesh.position : null, 30);
  if (t) {
    sweepAI.targetGridX = Math.floor(t.x / TILE + GW/2);
    sweepAI.targetGridY = Math.floor(t.z / TILE + GH/2);
  }
}

let totalRooms = 0;
let notebooksCollected = 0;
// NEW: exit tracking
let exitsCollected = 0;
const exitsNeeded = 4;
const notebookCounterEl = document.getElementById('notebookCounter');

function updateNotebookCounter() {
  if (darkModeApplied) {
    notebookCounterEl.textContent = `${exitsCollected}/${exitsNeeded} exits`;
  } else {
    notebookCounterEl.textContent = `${notebooksCollected}/${totalRooms} notebooks`;
  }
}

function updateInfoDisplays() {
  if (seedDisplayEl) {
    seedDisplayEl.textContent = `current seed: ${currentActiveSeed}`;
    seedDisplayEl.style.display = isInfoDisplayEnabled ? 'block' : 'none';
  }
  if (difficultyDisplayEl) {
    difficultyDisplayEl.textContent = `difficulty: ${currentDifficulty}`;
    difficultyDisplayEl.style.color = diffSettings[currentDifficulty].color;
    difficultyDisplayEl.style.display = isInfoDisplayEnabled ? 'block' : 'none';
  }
}

// PAPER NOTE: show a paper UI after the first notebook is collected
const paperNoteEl = document.getElementById('paperNote');
const paperCloseBtn = document.getElementById('paperCloseBtn');

// RUN overlay element used when Baldi sees the player
const runOverlayEl = document.getElementById('runOverlay');

function showPaperNote() {
  if (!paperNoteEl) return;
  paperNoteEl.style.display = 'block';
  paperNoteEl.setAttribute('aria-hidden', 'false');
  // Pause briefly input when showing (prevent accidental immediate interactions)
  inputReady = false;
  setTimeout(() => { inputReady = true; }, 300);
}
function hidePaperNote() {
  if (!paperNoteEl) return;
  paperNoteEl.style.display = 'none';
  paperNoteEl.setAttribute('aria-hidden', 'true');
}
if (paperCloseBtn) {
  paperCloseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hidePaperNote();
  });
}

// when enough notebooks are collected, darken the whole scene and change fog
function checkNotebookCompletion() {
  if (darkModeApplied) return;

  const settings = diffSettings[currentDifficulty];
  // Delayed spawn for easy mode
  if (settings.spawnAt > 0 && notebooksCollected === settings.spawnAt && !enemyMesh) {
    spawnEnemy();
    // make sure he spawns far away from player if possible
    // (re-randomize if too close is handled by standard RNG usually, but this is simple enough)
  }

  // trigger when 12 or more notebooks have been collected
  if (notebooksCollected >= 12) {
    // When 12+ notebooks are collected we already had existing dark-mode logic,
    // but we also listen for earlier triggers (2-notebook spawn) elsewhere.
    darkModeApplied = true;
    darkModeSpeedBonus = settings.darkBonus;

    // NEW: switch chaser to ANGRY mode permanently
    chaserAI.state = AI_STATES.ANGRY;

    // spawnExits(); // moved to init so they exist in normal mode too
    updateNotebookCounter();

    // make the scene fully dark and much foggier
    scene.background = new THREE.Color(0x000000);
    if (scene.fog) {
      scene.fog.color.setHex(settings.darkFog);
      // much denser black fog in dark mode
      scene.fog.near = 0.1;
      scene.fog.far = 6;
    }

    // make lights almost completely dark
    setTimeout(() => {
      dir.intensity = 0.05;
      if (typeof ambientLight !== 'undefined' && ambientLight) {
        ambientLight.intensity = 0.03;
      }
    }, 0);

    // play wind howling sound
    try {
      windHowlSound.currentTime = 0;
      windHowlSound.play();
    } catch (e) {
      // ignore autoplay errors
    }
  }

  // NEW: trigger spawning of Baldi & Principal and fade the environment to black when the player collects exactly 2 notebooks
  if (!darkModeApplied && notebooksCollected === 2) {
    // stop initial Basic.mp3 loop immediately
    try { if (basicSound) { basicSound.pause(); basicSound.currentTime = 0; } } catch (e){}

    // spawn enemy (Baldi) and Principal now that 2 notebooks collected
    try { spawnEnemy(); } catch (e) {}
    try { spawnPrincipal(); } catch (e) {}

    // Fade environment from white to black over time rather than instant switch.
    (function fadeEnvironmentToDark(durationSec = 1.6) {
      const startTime = clock.getElapsedTime();
      const startBg = scene.background.clone();
      const endBg = new THREE.Color(0x000000);
      const startFogNear = scene.fog ? scene.fog.near : 0.1;
      const startFogFar = scene.fog ? scene.fog.far : 12;
      const endFogNear = 0.1;
      const endFogFar = 6;

      const startDirIntensity = dir ? dir.intensity : 1.0;
      const startAmbient = (typeof ambientLight !== 'undefined' && ambientLight) ? ambientLight.intensity : 1.0;
      const endDir = 0.05;
      const endAmbient = 0.03;

      function step() {
        const now = clock.getElapsedTime();
        const t = Math.min(1, (now - startTime) / durationSec);

        // LERP background color
        scene.background = startBg.clone().lerp(endBg, t);

        // LERP fog color and ranges
        if (scene.fog) {
          scene.fog.color = startBg.clone().lerp(endBg, t);
          scene.fog.near = startFogNear + (endFogNear - startFogNear) * t;
          scene.fog.far = startFogFar + (endFogFar - startFogFar) * t;
        }

        // Smoothly dim main lights
        try {
          if (dir) dir.intensity = startDirIntensity + (endDir - startDirIntensity) * t;
          if (typeof ambientLight !== 'undefined' && ambientLight) ambientLight.intensity = startAmbient + (endAmbient - startAmbient) * t;
        } catch (e) {}

        if (t < 1) {
          requestAnimationFrame(() => step());
        } else {
          // At end of fade, ensure final states applied and enable flashlight
          try {
            if (dir) dir.intensity = endDir;
            if (typeof ambientLight !== 'undefined' && ambientLight) ambientLight.intensity = endAmbient;
            if (scene.fog) {
              scene.fog.color.setHex(0x000000);
              scene.fog.near = endFogNear;
              scene.fog.far = endFogFar;
            }
          } catch (e) {}

          if (flashlight) {
            flashlight.visible = true;
            if (flashlightIndicatorEl) {
              flashlightIndicatorEl.style.display = 'block';
              flashlightIndicatorEl.classList.remove('off');
              if (flashlightStateEl) flashlightStateEl.textContent = 'ON';
              setTimeout(() => { if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none'; }, 1500);
            }
          }
        }
      }
      // start the fade loop
      step();
    })();
  }
}

updateNotebookCounter();

 // NEW: global audio setup
 // Create WebAudio context and a convolver reverb with generated impulse response.
 // We'll route key HTMLAudio elements through the convolver with a wet/dry mix.
 const AudioCtx = window.AudioContext || window.webkitAudioContext;
 const audioCtx = AudioCtx ? new AudioCtx() : null;

 // helper: generate impulse response buffer (simple exponential decay)
 function createImpulseResponse(ctx, duration = 2.0, decay = 2.0, reverse = false) {
   const sampleRate = ctx.sampleRate;
   const length = Math.floor(sampleRate * duration);
   const impulse = ctx.createBuffer(2, length, sampleRate);
   for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
     const channelData = impulse.getChannelData(channel);
     for (let i = 0; i < length; i++) {
       const n = reverse ? length - i : i;
       channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - n / length, decay);
     }
   }
   return impulse;
 }

 // Create convolver and wet/dry gain nodes if AudioContext is available
 let convolver = null;
 let wetGain = null;
 let dryGain = null;
 let reverbEnabled = true; // default enabled; you can toggle in code
 if (audioCtx) {
   convolver = audioCtx.createConvolver();
   convolver.buffer = createImpulseResponse(audioCtx, 2.2, 3.0, false);

   wetGain = audioCtx.createGain();
   dryGain = audioCtx.createGain();
   // default mix: 30% wet, 70% dry
   wetGain.gain.value = 0.30;
   dryGain.gain.value = 0.70;

   // connect convolver chain to destination
   convolver.connect(wetGain);
   wetGain.connect(audioCtx.destination);
   dryGain.connect(audioCtx.destination);
 }

 // helper to hook an HTMLAudioElement into the reverb chain
 function routeAudioElementWithReverb(htmlAudio, applyReverb = true) {
   if (!audioCtx || !htmlAudio) return null;
   try {
     // If element already has a source node, return it
     if (htmlAudio._webaudio_source) return htmlAudio._webaudio_source;
     const src = audioCtx.createMediaElementSource(htmlAudio);
     // Connect dry path
     src.connect(dryGain);
     // Connect wet path through convolver if enabled for this element
     if (applyReverb && convolver && reverbEnabled) {
       src.connect(convolver);
     }
     // store reference for later cleanup
     htmlAudio._webaudio_source = src;
     return src;
   } catch (e) {
     // Some browsers block cross-origin or already-connected exceptions; ignore gracefully
     return null;
   }
 }

 // toggle reverb mix at runtime
 function setReverbMix(wetFraction) {
   if (!wetGain || !dryGain) return;
   wetFraction = Math.max(0, Math.min(1, wetFraction));
   wetGain.gain.value = wetFraction;
   dryGain.gain.value = 1.0 - wetFraction;
 }

 // convenience to enable audio context on first user gesture
 function ensureAudioContextStarted() {
   if (!audioCtx) return;
   if (audioCtx.state === 'suspended') {
     audioCtx.resume?.().catch(()=>{});
   }
 }

 // background hum, quiet loop
 const humSound = new Audio('./room-with-buzz-incandescent-light-bulb-23892.mp3');
 humSound.loop = true;
 humSound.volume = 0.18;
 humSound.preload = 'auto';

 // simple initial loop music: Basic.mp3 (starts in-game and loops)
 let basicSound = new Audio('./Basic.mp3');
 basicSound.loop = true;
 basicSound.volume = 0.9;
 basicSound.preload = 'auto';

 // route hum and basic through reverb
 if (audioCtx) {
   // ensure context unlocked on first user gesture
   window.addEventListener('click', ensureAudioContextStarted, { once: true, passive: true });
   routeAudioElementWithReverb(humSound, true);
   routeAudioElementWithReverb(basicSound, true);
 }

 // NEW: play button, fullscreen toggle and mode toggle logic
const mainMenuEl = document.getElementById('mainMenu');
const playButtonEl = document.getElementById('playButton');
const fullscreenToggleEl = document.getElementById('fullscreenToggle');
const modeToggleButtonEl = document.getElementById('modeToggleButton');
const loudnessToggleButtonEl = document.getElementById('loudnessToggleButton');
const showInfoToggleButtonEl = document.getElementById('showInfoToggleButton');
const seedUI = document.getElementById('seedUI');
const difficultyUI = document.getElementById('difficultyUI');

// helper to update fullscreen toggle visibility & appearance
function setMenuFullscreenState(visible) {
  try {
    if (visible) {
      // show button while in menu
      if (fullscreenToggleEl) fullscreenToggleEl.style.display = 'block';
      // attempt to enter fullscreen immediately when menu is shown
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen().catch(() => { /* ignore if blocked */ });
      }
    } else {
      if (fullscreenToggleEl) fullscreenToggleEl.style.display = 'none';
    }
  } catch (e) {
    // ignore
  }
}

// toggle fullscreen when button pressed
if (fullscreenToggleEl) {
  fullscreenToggleEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  });
}

if (difficultyUI) {
  // Init UI from loaded difficulty
  difficultyUI.textContent = `difficulty: ${currentDifficulty}`;
  difficultyUI.style.color = diffSettings[currentDifficulty].color;

  difficultyUI.addEventListener('click', (e) => {
    e.stopPropagation();
    const idx = difficulties.indexOf(currentDifficulty);
    const next = difficulties[(idx + 1) % difficulties.length];
    currentDifficulty = next;
    localStorage.setItem('rooms_maze_difficulty', currentDifficulty);
    const settings = diffSettings[next];
    difficultyUI.textContent = `difficulty: ${next}`;
    difficultyUI.style.color = settings.color;
  });
}

if (seedUI) {
  seedUI.addEventListener('click', (e) => {
    e.stopPropagation();
    seedInputActive = !seedInputActive;
    if (seedInputActive) {
      seedUI.style.color = '#ffff00'; // highlight yellow when typing
      seedUI.style.textShadow = '2px 2px 0 #000';
      seedUI.textContent = "seed: " + seedStr + "_";
      if (seedInputHidden) {
        seedInputHidden.value = seedStr;
        seedInputHidden.focus();
      }
    } else {
      seedUI.style.color = '#000';
      seedUI.style.textShadow = 'none';
      seedUI.textContent = "seed: " + seedStr;
      if (seedInputHidden) seedInputHidden.blur();
    }
  });
}

if (seedInputHidden) {
  seedInputHidden.addEventListener('input', () => {
    if (seedInputActive) {
      // sanitize input to digits and minus
      const val = seedInputHidden.value.replace(/[^0-9-]/g, '');
      if (val !== seedInputHidden.value) seedInputHidden.value = val;
      
      seedStr = val;
      if (seedUI) seedUI.textContent = "seed: " + seedStr + "_";
    }
  });
  // Handle blur? 
  // For now let's rely on explicit toggle to keep the UI state consistent with the 'Active' flag
}

const savedLoudness = localStorage.getItem('rooms_maze_loudness');
let isLoudnessEnabled = savedLoudness === null ? true : (savedLoudness === 'true');

const savedInfo = localStorage.getItem('rooms_maze_info');
let isInfoDisplayEnabled = savedInfo === 'true';

// info display toggle logic
if (showInfoToggleButtonEl) {
  showInfoToggleButtonEl.textContent = isInfoDisplayEnabled ? 'disable info display' : 'enable info display';
  showInfoToggleButtonEl.style.color = '#000000';

  showInfoToggleButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();
    isInfoDisplayEnabled = !isInfoDisplayEnabled;
    localStorage.setItem('rooms_maze_info', isInfoDisplayEnabled);
    showInfoToggleButtonEl.textContent = isInfoDisplayEnabled ? 'disable info display' : 'enable info display';
  });
}

// loudness toggle logic
if (loudnessToggleButtonEl) {
  loudnessToggleButtonEl.textContent = isLoudnessEnabled ? 'disable loudness' : 'enable loudness';

  loudnessToggleButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();
    isLoudnessEnabled = !isLoudnessEnabled;
    localStorage.setItem('rooms_maze_loudness', isLoudnessEnabled);
    loudnessToggleButtonEl.textContent = isLoudnessEnabled ? 'disable loudness' : 'enable loudness';
  });
}

// ensure initial label matches current render mode
if (modeToggleButtonEl) {
  modeToggleButtonEl.textContent = isHdMode ? 'switch to authentic' : 'switch to hd';

  modeToggleButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();
    // toggle render mode flag
    isHdMode = !isHdMode;
    localStorage.setItem('rooms_maze_hd', isHdMode);
    // reconfigure renderer with new settings
    applyRenderMode();
    // update button label to reflect new mode
    modeToggleButtonEl.textContent = isHdMode ? 'switch to authentic' : 'switch to hd';
  });
}

// ensure fullscreen is requested automatically when menu is active at startup
// and show the toggle button while in the menu
if (mainMenuEl) {
  setMenuFullscreenState(true);
}

// --- Fullscreen-first prompt logic ---
// The prompt must be tapped to enable Play; it requests fullscreen and instructs mobile users to rotate.
// If the user exits fullscreen via the top-right exit icon, the prompt reappears.
const fullscreenPromptEl = document.getElementById('fullscreenPrompt');
if (fullscreenPromptEl) {
  // Initially make Play disabled until prompt acknowledged
  if (playButtonEl) playButtonEl.classList.add('disabled');

  fullscreenPromptEl.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    try {
      // Try to enter fullscreen
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch (e) {
      // ignore errors
    } finally {
      // Hide prompt and enable Play
      fullscreenPromptEl.classList.add('hidden');
      if (playButtonEl) playButtonEl.classList.remove('disabled');
      // Apply rotation/renderer adjustments if needed
      applyFullscreenCanvasRotation();
    }
  });

  // If the user toggles fullscreen via the small top-right button, handle re-showing prompt on exit
  document.addEventListener('fullscreenchange', () => {
    const inFs = !!document.fullscreenElement;
    // when entering fullscreen by any means, hide prompt and enable Play
    if (inFs) {
      fullscreenPromptEl.classList.add('hidden');
      if (playButtonEl) playButtonEl.classList.remove('disabled');
    } else {
      // when exiting fullscreen while menu is open, re-show prompt and disable Play
      if (isMainMenu) {
        fullscreenPromptEl.classList.remove('hidden');
        if (playButtonEl) playButtonEl.classList.add('disabled');
      }
    }
    // adjust canvas rotation/size after change
    applyFullscreenCanvasRotation();
  });

  // Also ensure clicking the existing fullscreenToggle mirrors prompt behavior (it toggles fullscreen)
  if (fullscreenToggleEl) {
    fullscreenToggleEl.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen();
        }
      } catch (e) {
        // ignore
      }
    });
  }
}

/* fullscreen button removed - fullscreen will be requested automatically on Play */
function applyFullscreenCanvasRotation() {
  // If the screen is portrait while in fullscreen, rotate the canvas to keep landscape layout.
  const inFullscreen = !!document.fullscreenElement;
  if (!inFullscreen) {
    document.body.classList.remove('landscape-rotated');
    // ensure renderer matches window
    applyRenderMode();
    return;
  }

  // prefer screen orientation hints where available
  const sw = window.screen.width || window.innerWidth;
  const sh = window.screen.height || window.innerHeight;

  if (sh > sw) {
    // portrait fullscreen: rotate canvas 90deg for landscape presentation
    document.body.classList.add('landscape-rotated');
    // set renderer size according to swapped dims
    renderer.setSize(sh, sw);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio) * (isHdMode ? 1.0 : 0.7));
  } else {
    document.body.classList.remove('landscape-rotated');
    renderer.setSize(sw, sh);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio) * (isHdMode ? 1.0 : 0.7));
  }
}

// respond to fullscreen changes and orientation/resize while fullscreen
document.addEventListener('fullscreenchange', () => {
  applyFullscreenCanvasRotation();
});

window.addEventListener('orientationchange', () => {
  // small timeout to allow browser to apply orientation
  setTimeout(() => {
    applyFullscreenCanvasRotation();
  }, 200);
});

window.addEventListener('resize', () => {
  // keep renderer size consistent when not in fullscreen or after rotation adjustments
  if (!document.fullscreenElement) {
    applyRenderMode();
  } else {
    applyFullscreenCanvasRotation();
  }
});

/* ----- Multiplayer wiring using WebsimSocket ----- */
// Note: WebsimSocket is expected to be available globally in the environment.
let wsRoom = null;
let isHost = false;
let lobbyCode = null;
const multiplayerButtonEl = document.getElementById('multiplayerButton');
const lobbyAreaEl = document.getElementById('lobbyArea');
const createLobbyBtn = document.getElementById('createLobbyBtn');
const joinLobbyBtn = document.getElementById('joinLobbyBtn');
const joinCodeInput = document.getElementById('joinCodeInput');
const lobbyCodeDisplay = document.getElementById('lobbyCodeDisplay');
const lobbyStatusEl = document.getElementById('lobbyStatus');
const lobbyStartBtn = document.getElementById('lobbyStartBtn');

function genLobbyCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}
async function ensureRoom() {
  if (wsRoom) return wsRoom;
  try {
    wsRoom = new WebsimSocket();
    await wsRoom.initialize();
    // subscribe to incoming messages
    wsRoom.onmessage = (ev) => {
      const data = ev.data;
      if (!data || !data.type) return;
      switch (data.type) {
        case 'lobby:created':
          // handled locally by host only
          break;
        case 'lobby:join_request':
          // host receives join requests -> mark joined
          if (isHost && data.code === lobbyCode) {
            lobbyStatusEl.textContent = `player joined: ${data.username || data.clientId}`;
            lobbyStartBtn.style.display = 'inline-block';
          }
          break;
        case 'lobby:start':
          // all clients start game when lobby start is broadcast
          // hide menu and begin game
          if (!isMainMenu) return;
          if (mainMenuEl) mainMenuEl.style.display = 'none';
          setMenuFullscreenState(false);
          initGame();
          if (minimap) minimap.style.display = 'block';
          if (inventoryEl) inventoryEl.style.display = 'flex';
          isMainMenu = false;
          inputReady = false;
          setTimeout(() => { inputReady = true; }, 400);
          lastFrameTime = performance.now() * 0.001;
          break;
        default:
          break;
      }
    };
    return wsRoom;
  } catch (e) {
    console.error("WebsimSocket init error:", e);
    return null;
  }
}

if (multiplayerButtonEl) {
  multiplayerButtonEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (lobbyAreaEl.style.display === 'none' || !lobbyAreaEl.style.display) {
      lobbyAreaEl.style.display = 'flex';
    } else {
      lobbyAreaEl.style.display = 'none';
    }
  });
}

if (createLobbyBtn) {
  createLobbyBtn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const room = await ensureRoom();
    if (!room) {
      lobbyStatusEl.textContent = 'multiplayer unavailable';
      return;
    }
    isHost = true;
    lobbyCode = genLobbyCode();
    try {
      room.updateRoomState({ lobbyCode });
    } catch (e) {
      // best-effort
    }
    lobbyCodeDisplay.textContent = `code: ${lobbyCode}`;
    lobbyStatusEl.textContent = 'lobby created — waiting...';
    lobbyStartBtn.style.display = 'none';
    // inform others (presence message)
    room.send({ type: 'lobby:created', code: lobbyCode });
  });
}

if (joinLobbyBtn) {
  joinLobbyBtn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const code = (joinCodeInput.value || '').trim();
    if (!code) {
      lobbyStatusEl.textContent = 'enter a code';
      return;
    }
    const room = await ensureRoom();
    if (!room) {
      lobbyStatusEl.textContent = 'multiplayer unavailable';
      return;
    }
    isHost = false;
    lobbyCode = code;
    // broadcast join request — host should see this and enable start
    room.send({ type: 'lobby:join_request', code: lobbyCode });
    lobbyCodeDisplay.textContent = `code: ${lobbyCode}`;
    lobbyStatusEl.textContent = 'requested to join — waiting';
    // listen briefly for host start (handled via onmessage in ensureRoom)
  });
}

if (lobbyStartBtn) {
  lobbyStartBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!wsRoom || !isHost || !lobbyCode) return;
    // host broadcasts start
    wsRoom.send({ type: 'lobby:start', code: lobbyCode });
    // start locally as host as well
    if (mainMenuEl) mainMenuEl.style.display = 'none';
    setMenuFullscreenState(false);
    initGame();
    if (minimap) minimap.style.display = 'block';
    if (inventoryEl) inventoryEl.style.display = 'flex';
    isMainMenu = false;
    inputReady = false;
    setTimeout(() => { inputReady = true; }, 400);
    lastFrameTime = performance.now() * 0.001;
  });
}

/* ----- End multiplayer wiring ----- */

if (playButtonEl) {
  playButtonEl.addEventListener('click', (e) => {
    e.stopPropagation();

    // Hide the menu button and stop showing the menu fullscreen control
    if (mainMenuEl) mainMenuEl.style.display = 'none';
    setMenuFullscreenState(false);

    initGame();
    
    // Show HUD
    if (minimap) minimap.style.display = 'block';
    if (inventoryEl) inventoryEl.style.display = 'flex';

    isMainMenu = false;
    inputReady = false;
    // Buffer input to prevent instant interaction
    setTimeout(() => { inputReady = true; }, 400);

    // reset frame time to prevent jump when game actually starts moving
    lastFrameTime = performance.now() * 0.001;
  });
}

 // buzzer on catch (replaced with scream)
 const catchBuzzerSound = new Audio('./GAHHH.wav');
 catchBuzzerSound.preload = 'auto';
 catchBuzzerSound.volume = 1.0;

 // route through reverb (lightly)
 if (audioCtx) routeAudioElementWithReverb(catchBuzzerSound, true);

 // chase music, looped; volume controlled by distance
 const chaseMusic = new Audio('./ItReallyGetsBalder.wav');
 chaseMusic.loop = true;
 chaseMusic.preload = 'auto';

 // Baldi scream: played in loop only while Baldi is actively chasing the player
 const baldiScreamSound = new Audio('./Baldi scream (Fixed).mp3');
 baldiScreamSound.loop = true;
 baldiScreamSound.preload = 'auto';
 baldiScreamSound.volume = 1.0;

 // route audio through reverb if available (lightly)
 if (audioCtx) {
   routeAudioElementWithReverb(chaseMusic, true);
   routeAudioElementWithReverb(baldiScreamSound, true);
 } else {
   // ensure chaseMusic is still routed when no audioCtx
   // (no-op)
 }

 // NEW: wind howling ambience for dark mode
 const windHowlSound = new Audio('./wind_howling_02-78263.mp3');
 windHowlSound.loop = true;
 windHowlSound.preload = 'auto';
 windHowlSound.volume = 0.85;

 if (audioCtx) routeAudioElementWithReverb(windHowlSound, true);

 // Principal whistle (plays once 60s after a game starts; audible everywhere — no distance attenuation)
 const principalWhistleSound = new Audio('./Principal whistling.mp3');
 principalWhistleSound.loop = false;
 principalWhistleSound.preload = 'auto';
 principalWhistleSound.volume = 1.0; // loud and global
 // route through reverb lightly if audioCtx exists, but keep it full-volume (no distance attenuation)
 if (audioCtx) routeAudioElementWithReverb(principalWhistleSound, true);

 // handle scheduled whistle timeout so it can be cleared on restart/menu
 let principalWhistleTimeout = null;

 // start hum and lock pointer on first game click (not on main menu)
let humStarted = false;
canvas.addEventListener('click', () => {
  if (isMainMenu) return; // no pointer lock or hum while in main menu

  controls.lock();

  if (!humStarted) {
    humStarted = true;
    try {
      humSound.currentTime = 0;
      humSound.play();
    } catch (e) {
      // ignore autoplay errors
    }
  }
});

 // load notebook pickup sound
const notebookPickupSound = new Audio('./paper-rustle-81855.mp3');
notebookPickupSound.preload = 'auto';

// walkie-talkie beep sound
const walkieTalkieBeepSound = new Audio('./beep-329314.mp3');
walkieTalkieBeepSound.preload = 'auto';
walkieTalkieBeepSound.volume = 0.9;

// purple chocolate crunch sound
const purpleChocolateSound = new Audio('./plastic-crunch-83779.mp3');
purpleChocolateSound.preload = 'auto';
purpleChocolateSound.volume = 0.9;

// sound that plays after the jumpscare during blackout
const postJumpscareSound = new Audio('./bbbbb.wav');
postJumpscareSound.preload = 'auto';
postJumpscareSound.volume = 1.0;

// full-screen blackout overlay for post-jumpscare
const blackoutOverlay = document.createElement('div');
Object.assign(blackoutOverlay.style, {
  position: 'fixed',
  inset: '0',
  background: '#000',
  zIndex: '40',
  display: 'none'
});
document.body.appendChild(blackoutOverlay);

 // load door sounds
 const doorOpenSound = new Audio('./door-opening-397990.mp3');
 doorOpenSound.preload = 'auto';

 const doorCloseSound = new Audio('./close-door-382723.mp3');
 doorCloseSound.preload = 'auto';

 // route door sounds through reverb for spatial feel (but keep them fairly dry)
 if (audioCtx) {
   routeAudioElementWithReverb(doorOpenSound, true);
   routeAudioElementWithReverb(doorCloseSound, true);
 }

// helper to play a door sound with volume based on distance to player
function playDoorSoundForDoor(audio, doorGroup) {
  try {
    const listenerPos = camera.position;
    const doorPos = new THREE.Vector3();
    doorGroup.getWorldPosition(doorPos);
    const distance = listenerPos.distanceTo(doorPos);

    const maxHearDistance = TILE * 10; // beyond this, sound is nearly inaudible
    const vol = Math.max(0, Math.min(1, 1 - distance / maxHearDistance));

    if (vol <= 0) return;

    audio.currentTime = 0;
    audio.volume = vol;
    audio.play();
  } catch (e) {
    // ignore playback errors
  }
}

 // NEW: soda open sound for blue soda usage
 const sodaOpenSound = new Audio('./soda-can-open-183214.mp3');
 sodaOpenSound.preload = 'auto';
 sodaOpenSound.volume = 0.85;

 if (audioCtx) routeAudioElementWithReverb(sodaOpenSound, false); // keep mostly dry

 // NEW: spray sound for wd40
 const spraySound = new Audio('./spray-bottle-36050.mp3');
 spraySound.preload = 'auto';
 spraySound.volume = 1.0;

 if (audioCtx) routeAudioElementWithReverb(spraySound, false);

 // NEW: Sweep sound
 const sweepSound = new Audio('./35f37130-9444-4e22-bbe3-982795157c9a.wav');
 sweepSound.preload = 'auto';
 sweepSound.loop = true;
 sweepSound.volume = 1.0;

 if (audioCtx) routeAudioElementWithReverb(sweepSound, true);

// colors / materials
const textureLoader = new THREE.TextureLoader();
const wallTex = textureLoader.load('./2025_12_09_0ys_Kleki.png');
wallTex.magFilter = THREE.NearestFilter;
wallTex.minFilter = THREE.NearestFilter;
wallTex.wrapS = THREE.RepeatWrapping;
wallTex.wrapT = THREE.RepeatWrapping;
wallTex.generateMipmaps = false;

const floorTex = textureLoader.load('./2025_12_09_0yv_Kleki.png');
floorTex.magFilter = THREE.NearestFilter;
floorTex.minFilter = THREE.NearestFilter;
floorTex.wrapS = THREE.RepeatWrapping;
floorTex.wrapT = THREE.RepeatWrapping;
floorTex.generateMipmaps = false;

const roofTex = textureLoader.load('./roofff.png');
roofTex.magFilter = THREE.NearestFilter;
roofTex.minFilter = THREE.NearestFilter;
roofTex.wrapS = THREE.RepeatWrapping;
roofTex.wrapT = THREE.RepeatWrapping;
roofTex.generateMipmaps = false;

const notebookTex = textureLoader.load('./2025_12_09_0z4_Kleki (6).png');
notebookTex.magFilter = THREE.NearestFilter;
notebookTex.minFilter = THREE.NearestFilter;
notebookTex.wrapS = THREE.ClampToEdgeWrapping;
notebookTex.wrapT = THREE.ClampToEdgeWrapping;
notebookTex.generateMipmaps = false;

  // enemy billboard texture (replaced with retouched asset)
 const enemyTex = textureLoader.load('./Itgetsretouched(fix).png');
 enemyTex.magFilter = THREE.NearestFilter;
 enemyTex.minFilter = THREE.NearestFilter;
 enemyTex.wrapS = THREE.ClampToEdgeWrapping;
 enemyTex.wrapT = THREE.ClampToEdgeWrapping;
 enemyTex.generateMipmaps = false;

// Principal texture (visual only)
const principalTex = textureLoader.load('./Principal.webp');
principalTex.magFilter = THREE.NearestFilter;
principalTex.minFilter = THREE.NearestFilter;
principalTex.wrapS = THREE.ClampToEdgeWrapping;
principalTex.wrapT = THREE.ClampToEdgeWrapping;
principalTex.generateMipmaps = false;

// door textures
const doorTex = textureLoader.load('./door.png');
doorTex.magFilter = THREE.NearestFilter;
doorTex.minFilter = THREE.NearestFilter;
doorTex.wrapS = THREE.ClampToEdgeWrapping;
doorTex.wrapT = THREE.ClampToEdgeWrapping;
doorTex.generateMipmaps = false;

const doorOpenedTex = textureLoader.load('./door_opened.png');
doorOpenedTex.magFilter = THREE.NearestFilter;
doorOpenedTex.minFilter = THREE.NearestFilter;
doorOpenedTex.wrapS = THREE.ClampToEdgeWrapping;
doorOpenedTex.wrapT = THREE.ClampToEdgeWrapping;
doorOpenedTex.generateMipmaps = false;

// Safe-room door textures (special doors that Baldi cannot open/hear through)
const safeDoorClosedTex = textureLoader.load('./Safedoorclose.jpg');
safeDoorClosedTex.magFilter = THREE.NearestFilter;
safeDoorClosedTex.minFilter = THREE.NearestFilter;
safeDoorClosedTex.wrapS = THREE.ClampToEdgeWrapping;
safeDoorClosedTex.wrapT = THREE.ClampToEdgeWrapping;
safeDoorClosedTex.generateMipmaps = false;

const safeDoorOpenedTex = textureLoader.load('./Safedooropen.png');
safeDoorOpenedTex.magFilter = THREE.NearestFilter;
safeDoorOpenedTex.minFilter = THREE.NearestFilter;
safeDoorOpenedTex.wrapS = THREE.ClampToEdgeWrapping;
safeDoorOpenedTex.wrapT = THREE.ClampToEdgeWrapping;
safeDoorOpenedTex.generateMipmaps = false;

// materials for safe-room doors (front/back variants)
const safeDoorClosedMat = new THREE.MeshStandardMaterial({
  map: safeDoorClosedTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});
const safeDoorOpenedMat = new THREE.MeshStandardMaterial({
  map: safeDoorOpenedTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});

const safeDoorClosedBackTex = safeDoorClosedTex.clone();
safeDoorClosedBackTex.repeat.x = -1;
safeDoorClosedBackTex.offset.x = 1;
const safeDoorOpenedBackTex = safeDoorOpenedTex.clone();
safeDoorOpenedBackTex.repeat.x = -1;
safeDoorOpenedBackTex.offset.x = 1;

const safeDoorClosedBackMat = new THREE.MeshStandardMaterial({
  map: safeDoorClosedBackTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});
const safeDoorOpenedBackMat = new THREE.MeshStandardMaterial({
  map: safeDoorOpenedBackTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});

// NEW: poster textures for hallway walls
const posterTex1 = textureLoader.load('./poster1.png');
posterTex1.magFilter = THREE.NearestFilter;
posterTex1.minFilter = THREE.NearestFilter;
posterTex1.wrapS = THREE.ClampToEdgeWrapping;
posterTex1.wrapT = THREE.ClampToEdgeWrapping;
posterTex1.generateMipmaps = false;

const posterTex2 = textureLoader.load('./poster2.png');
posterTex2.magFilter = THREE.NearestFilter;
posterTex2.minFilter = THREE.NearestFilter;
posterTex2.wrapS = THREE.ClampToEdgeWrapping;
posterTex2.wrapT = THREE.ClampToEdgeWrapping;
posterTex2.generateMipmaps = false;

const posterTex3 = textureLoader.load('./poster3.png');
posterTex3.magFilter = THREE.NearestFilter;
posterTex3.minFilter = THREE.NearestFilter;
posterTex3.wrapS = THREE.ClampToEdgeWrapping;
posterTex3.wrapT = THREE.ClampToEdgeWrapping;
posterTex3.generateMipmaps = false;

const posterTex4 = textureLoader.load('./poster4.png');
posterTex4.magFilter = THREE.NearestFilter;
posterTex4.minFilter = THREE.NearestFilter;
posterTex4.wrapS = THREE.ClampToEdgeWrapping;
posterTex4.wrapT = THREE.ClampToEdgeWrapping;
posterTex4.generateMipmaps = false;

const posterTex5 = textureLoader.load('./poster5.png');
posterTex5.magFilter = THREE.NearestFilter;
posterTex5.minFilter = THREE.NearestFilter;
posterTex5.wrapS = THREE.ClampToEdgeWrapping;
posterTex5.wrapT = THREE.ClampToEdgeWrapping;
posterTex5.generateMipmaps = false;

// NEW: poster 6 texture
const posterTex6 = textureLoader.load('./poster6.png');
posterTex6.magFilter = THREE.NearestFilter;
posterTex6.minFilter = THREE.NearestFilter;
posterTex6.wrapS = THREE.ClampToEdgeWrapping;
posterTex6.wrapT = THREE.ClampToEdgeWrapping;
posterTex6.generateMipmaps = false;

// NEW: poster 7 texture
const posterTex7 = textureLoader.load('./poster7.png');
posterTex7.magFilter = THREE.NearestFilter;
posterTex7.minFilter = THREE.NearestFilter;
posterTex7.wrapS = THREE.ClampToEdgeWrapping;
posterTex7.wrapT = THREE.ClampToEdgeWrapping;
posterTex7.generateMipmaps = false;

// NEW: poster 8 texture
const posterTex8 = textureLoader.load('./poster8.png');
posterTex8.magFilter = THREE.NearestFilter;
posterTex8.minFilter = THREE.NearestFilter;
posterTex8.wrapS = THREE.ClampToEdgeWrapping;
posterTex8.wrapT = THREE.ClampToEdgeWrapping;
posterTex8.generateMipmaps = false;

// NEW: poster 9 texture
const posterTex9 = textureLoader.load('./poster9.png');
posterTex9.magFilter = THREE.NearestFilter;
posterTex9.minFilter = THREE.NearestFilter;
posterTex9.wrapS = THREE.ClampToEdgeWrapping;
posterTex9.wrapT = THREE.ClampToEdgeWrapping;
posterTex9.generateMipmaps = false;

// VENT texture for safe-room vents
const ventTex = textureLoader.load('./Vent.jpg');
ventTex.magFilter = THREE.NearestFilter;
ventTex.minFilter = THREE.NearestFilter;
ventTex.wrapS = THREE.ClampToEdgeWrapping;
ventTex.wrapT = THREE.ClampToEdgeWrapping;
ventTex.generateMipmaps = false;

const oldBootsTex = textureLoader.load('./boots.png');
oldBootsTex.magFilter = THREE.NearestFilter;
oldBootsTex.minFilter = THREE.NearestFilter;
oldBootsTex.wrapS = THREE.ClampToEdgeWrapping;
oldBootsTex.wrapT = THREE.ClampToEdgeWrapping;
oldBootsTex.generateMipmaps = false;

 // NEW: Battery texture & icon (world and HUD)
const batteryTex = textureLoader.load('./Item-Battery.png');
batteryTex.magFilter = THREE.NearestFilter;
batteryTex.minFilter = THREE.NearestFilter;
batteryTex.wrapS = THREE.ClampToEdgeWrapping;
batteryTex.wrapT = THREE.ClampToEdgeWrapping;
batteryTex.generateMipmaps = false;

const batteryIconSrc = './Item-Battery.png';
const batteryIcon = new Image();
batteryIcon.src = batteryIconSrc;

// NEW: Sweep texture
const sweepTex = textureLoader.load('./2025_12_14_0sd_Kleki (1).png');
sweepTex.magFilter = THREE.NearestFilter;
sweepTex.minFilter = THREE.NearestFilter;
sweepTex.wrapS = THREE.ClampToEdgeWrapping;
sweepTex.wrapT = THREE.ClampToEdgeWrapping;
sweepTex.generateMipmaps = false;

// NEW: array of poster materials used for random hallway wall posters
const posterMats = [
  new THREE.MeshStandardMaterial({
    map: posterTex1,
    transparent: true,
    side: THREE.DoubleSide
  }),
  new THREE.MeshStandardMaterial({
    map: posterTex2,
    transparent: true,
    side: THREE.DoubleSide
  }),
  new THREE.MeshStandardMaterial({
    map: posterTex3,
    transparent: true,
    side: THREE.DoubleSide
  }),
  new THREE.MeshStandardMaterial({
    map: posterTex4,
    transparent: true,
    side: THREE.DoubleSide
  }),
  new THREE.MeshStandardMaterial({
    map: posterTex5,
    transparent: true,
    side: THREE.DoubleSide
  }),
  // NEW: material for poster 6
  new THREE.MeshStandardMaterial({
    map: posterTex6,
    transparent: true,
    side: THREE.DoubleSide
  }),
  // NEW: material for poster 7
  new THREE.MeshStandardMaterial({
    map: posterTex7,
    transparent: true,
    side: THREE.DoubleSide
  }),
  // NEW: material for poster 8
  new THREE.MeshStandardMaterial({
    map: posterTex8,
    transparent: true,
    side: THREE.DoubleSide
  }),
  // NEW: material for poster 9
  new THREE.MeshStandardMaterial({
    map: posterTex9,
    transparent: true,
    side: THREE.DoubleSide
  })
];

// VENT material and group: vents are placed on safe-room walls and used for teleporting between safe-room vents.
const ventMat = new THREE.MeshStandardMaterial({
  map: ventTex,
  transparent: false,
  side: THREE.DoubleSide,
  color: 0xffffff
});
const ventGroup = new THREE.Group();
scene.add(ventGroup);
// list of vent records: { x, y, dir, pos: Vector3, roomIndex }
const ventList = [];

// NEW: item and splash textures
const blueSodaTex = textureLoader.load('./dither_it_2025_12_10_0is_Kleki.png');
blueSodaTex.magFilter = THREE.NearestFilter;
blueSodaTex.minFilter = THREE.NearestFilter;
blueSodaTex.wrapS = THREE.ClampToEdgeWrapping;
blueSodaTex.wrapT = THREE.ClampToEdgeWrapping;
blueSodaTex.generateMipmaps = false;

const purpleChocolateTex = textureLoader.load('./2025_12_10_0kd_Kleki.png');
purpleChocolateTex.magFilter = THREE.NearestFilter;
purpleChocolateTex.minFilter = THREE.NearestFilter;
purpleChocolateTex.wrapS = THREE.ClampToEdgeWrapping;
purpleChocolateTex.wrapT = THREE.ClampToEdgeWrapping;
purpleChocolateTex.generateMipmaps = false;

// Preload DOM icon for purple chocolate
const purpleChocolateIconSrc = './2025_12_10_0kd_Kleki.png';
const purpleChocolateIcon = new Image();
purpleChocolateIcon.src = purpleChocolateIconSrc;

const walkieTalkieTex = textureLoader.load('./dither_it_2025_12_10_0lk_Kleki.png');
walkieTalkieTex.magFilter = THREE.NearestFilter;
walkieTalkieTex.minFilter = THREE.NearestFilter;
walkieTalkieTex.wrapS = THREE.ClampToEdgeWrapping;
walkieTalkieTex.wrapT = THREE.ClampToEdgeWrapping;
walkieTalkieTex.generateMipmaps = false;

const walkieTalkieIconSrc = './dither_it_2025_12_10_0lk_Kleki.png';
const walkieTalkieIcon = new Image();
walkieTalkieIcon.src = walkieTalkieIconSrc;

const wd40Tex = textureLoader.load('./fineButImGonnaUseApaintnetplugin.png');
wd40Tex.magFilter = THREE.NearestFilter;
wd40Tex.minFilter = THREE.NearestFilter;
wd40Tex.wrapS = THREE.ClampToEdgeWrapping;
wd40Tex.wrapT = THREE.ClampToEdgeWrapping;
wd40Tex.generateMipmaps = false;

const oldBootsIconSrc = './boots.png';
const oldBootsIcon = new Image();
oldBootsIcon.src = oldBootsIconSrc;

const sparkleTex = textureLoader.load('./Sparkle.webp');
sparkleTex.magFilter = THREE.NearestFilter;
sparkleTex.minFilter = THREE.NearestFilter;
sparkleTex.generateMipmaps = false;

const wd40IconSrc = './fineButImGonnaUseApaintnetplugin.png';
const wd40Icon = new Image();
wd40Icon.src = wd40IconSrc;

const splashTex = textureLoader.load('./2025_12_10_0iv_Kleki (1).png');
splashTex.magFilter = THREE.NearestFilter;
splashTex.minFilter = THREE.NearestFilter;
splashTex.wrapS = THREE.ClampToEdgeWrapping;
splashTex.wrapT = THREE.ClampToEdgeWrapping;
splashTex.generateMipmaps = false;

 // NEW: exit textures
const exitTex = textureLoader.load('./exitt.png');           // open/default EXIT sign
exitTex.magFilter = THREE.NearestFilter;
exitTex.minFilter = THREE.NearestFilter;

const exitUsedTex = textureLoader.load('./wuhohhh (1).png'); // closed/used: smiley card
exitUsedTex.magFilter = THREE.NearestFilter;
exitUsedTex.minFilter = THREE.NearestFilter;

 // Preload DOM icon images for items so inventory icons appear instantly
const blueSodaIconSrc = './dither_it_2025_12_10_0is_Kleki.png';
const blueSodaIcon = new Image();
blueSodaIcon.src = blueSodaIconSrc;

const floorMat = new THREE.MeshStandardMaterial({
  map: floorTex,
  color: 0xffffff
}); // textured floor
const roofMat = new THREE.MeshStandardMaterial({
  map: roofTex,
  side: THREE.DoubleSide
});
const wallMat = new THREE.MeshStandardMaterial({
  map: wallTex,
  color: 0xffffff,
  side: THREE.DoubleSide
}); // textured walls, double-sided
const doorClosedMat = new THREE.MeshStandardMaterial({
  map: doorTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});
const doorOpenedMat = new THREE.MeshStandardMaterial({
  map: doorOpenedTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});

// ensure wall and door colors are white so their textures appear the same brightness
wallMat.color.set(0xffffff);
doorClosedMat.color.set(0xffffff);
doorOpenedMat.color.set(0xffffff);

// create flipped maps for the corridor-facing (back) side of the doors
const doorTexBack = doorTex.clone();
doorTexBack.repeat.x = -1;
doorTexBack.offset.x = 1;

const doorOpenedTexBack = doorOpenedTex.clone();
doorOpenedTexBack.repeat.x = -1;
doorOpenedTexBack.offset.x = 1;

const doorClosedBackMat = new THREE.MeshStandardMaterial({
  map: doorTexBack,
  transparent: true,
  side: THREE.FrontSide
});
const doorOpenedBackMat = new THREE.MeshStandardMaterial({
  map: doorOpenedTexBack,
  transparent: true,
  side: THREE.FrontSide
});

// tint doors to match wall color
doorClosedMat.color.copy(wallMat.color);
doorOpenedMat.color.copy(wallMat.color);
doorClosedBackMat.color.copy(wallMat.color);
doorOpenedBackMat.color.copy(wallMat.color);

const notebookMat = new THREE.MeshStandardMaterial({
  map: notebookTex,
  transparent: true,
  side: THREE.DoubleSide
});

const enemyMat = new THREE.MeshStandardMaterial({
  map: enemyTex,
  transparent: true,
  side: THREE.DoubleSide
});

// NEW: item and splash materials
const blueSodaMat = new THREE.MeshStandardMaterial({
  map: blueSodaTex,
  transparent: true,
  side: THREE.DoubleSide
});

const purpleChocolateMat = new THREE.MeshStandardMaterial({
  map: purpleChocolateTex,
  transparent: true,
  side: THREE.DoubleSide
});

const walkieTalkieMat = new THREE.MeshStandardMaterial({
  map: walkieTalkieTex,
  transparent: true,
  side: THREE.DoubleSide
});

const wd40Mat = new THREE.MeshStandardMaterial({
  map: wd40Tex,
  transparent: true,
  side: THREE.DoubleSide
});

const oldBootsMat = new THREE.MeshStandardMaterial({
  map: oldBootsTex,
  transparent: true,
  side: THREE.DoubleSide
});

// NEW: battery material (world item)
const batteryMat = new THREE.MeshStandardMaterial({
  map: batteryTex,
  transparent: true,
  side: THREE.DoubleSide
});

const sparkleMat = new THREE.MeshBasicMaterial({
  map: sparkleTex,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending
});

const splashMat = new THREE.MeshStandardMaterial({
  map: splashTex,
  transparent: true,
  side: THREE.DoubleSide
});

const exitMat = new THREE.MeshStandardMaterial({
  map: exitTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});
const exitUsedMat = new THREE.MeshStandardMaterial({
  map: exitUsedTex,
  transparent: true,
  side: THREE.FrontSide,
  color: 0xffffff
});

const sweepMat = new THREE.MeshStandardMaterial({
  map: sweepTex,
  transparent: true,
  side: THREE.DoubleSide
});

const ambientLight = new THREE.AmbientLight(0xffffff, 1.4);
scene.add(ambientLight);
const dir = new THREE.DirectionalLight(0xffffff, 3.0);
dir.position.set(6,10,4);
scene.add(dir);

// FLASHLIGHT (created once and attached to the camera later in initGame)
// declared here so it is visible to all functions
let flashlight = null;
let flashlightTarget = null;

 // Flashlight energy (battery) system - increased capacity so it doesn't deplete too fast
 const FLASH_MAX_ENERGY = 24; // starts with 24 battery units
 let flashEnergy = FLASH_MAX_ENERGY;
 let flashEnergyLastTick = 0; // game-time (clock) when last decrement occurred (seconds)

 // A parent for collision objects
const colliders = [];

// shared wall/roof height
const wallHeight = 2.6;

// Create floor tiles and roof
const floorGroup = new THREE.Group();
const roofGroup = new THREE.Group();
scene.add(floorGroup);
scene.add(roofGroup);

// colliders update
const wallGroup = new THREE.Group();
const wallThickness = 0.12;

scene.add(wallGroup);

// Precompute static bounding boxes for all colliders (walls don't move)
const colliderBoxes = [];

// Create door meshes from detected door edges
const doorGroup = new THREE.Group();
scene.add(doorGroup);

const doorStates = []; // { group, front, back, box, openUntil, isOpen }

let enemyMesh = null;
let sweepMesh = null; // NEW: Sweep mesh
let speedBoostUntil = 0;
let showEnemyOnMinimapUntil = 0;

// NEW: exit states
const exitGroup = new THREE.Group();
scene.add(exitGroup);
const exitStates = []; // { mesh, collected }

function spawnExits() {
  // Find all hallway wall spots
  const candidates = [];
  
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      // Must be a floor tile
      if (!grid[y][x]) continue;
      // Must NOT be a room tile (strictly hallway)
      if (roomAtGrid(x, y)) continue;

      // Check 4 neighbors for empty space (walls)
      // North
      if (y - 1 < 0 || !grid[y-1][x]) {
        candidates.push({ x, y, dir: 'N' });
      }
      // South
      if (y + 1 >= GH || !grid[y+1][x]) {
        candidates.push({ x, y, dir: 'S' });
      }
      // West
      if (x - 1 < 0 || !grid[y][x-1]) {
        candidates.push({ x, y, dir: 'W' });
      }
      // East
      if (x + 1 >= GW || !grid[y][x+1]) {
        candidates.push({ x, y, dir: 'E' });
      }
    }
  }

  // Shuffle candidates
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  // Pick 4
  const chosen = candidates.slice(0, 4);

  chosen.forEach(c => {
    // Calculate wall position
    const cx = (c.x - GW/2 + 0.5) * TILE;
    const cz = (c.y - GH/2 + 0.5) * TILE;

    let wx = cx, wz = cz;
    let ry = 0;

    if (c.dir === 'N') {
      wz -= TILE/2;
      ry = 0;
    } else if (c.dir === 'S') {
      wz += TILE/2;
      ry = Math.PI;
    } else if (c.dir === 'W') {
      wx -= TILE/2;
      ry = Math.PI/2;
    } else if (c.dir === 'E') {
      wx += TILE/2;
      ry = -Math.PI/2;
    }

    // Try to find existing wall to replace
    const epsilon = 0.1;
    const wallToRemove = wallGroup.children.find(w => 
      Math.abs(w.position.x - wx) < epsilon &&
      Math.abs(w.position.z - wz) < epsilon
    );

    if (wallToRemove) {
      wallGroup.remove(wallToRemove);
      // We keep the collider box since the exit acts as a solid wall at the same location
    }

    // Create wall-sized exit
    const geom = new THREE.PlaneGeometry(TILE, wallHeight);
    const mesh = new THREE.Mesh(geom, exitMat);
    
    mesh.position.set(wx, wallHeight / 2, wz);
    mesh.rotation.y = ry;
    
    exitGroup.add(mesh);
    exitStates.push({ mesh, collected: false });
  });
}

 // NEW: AI state machine for chaser
const AI_STATES = {
  ROAMING: 'roaming',
  HEARD: 'heard',
  FOUND: 'found',
  ANGRY: 'angry'
};

// PRINCIPAL: a non-lethal roaming NPC that chases only if it sees a sprinting player.
// Principal state and mesh
let principalMesh = null;
const principalMat = new THREE.MeshStandardMaterial({
  map: principalTex,
  transparent: true,
  side: THREE.DoubleSide
});
// principalState now tracks an office index and supports an IN_OFFICE state.
// state values: 'IN_OFFICE', 'ROAMING', 'CHASING'
const principalState = {
  active: false,
  gridX: 0,
  gridY: 0,
  targetGridX: 0,
  targetGridY: 0,
  lastPathUpdate: 0,
  roamingTarget: null,
  state: 'IN_OFFICE', // start in office by default until explicitly released
  chaseUntil: 0,
  officeIndex: null,       // index of the room that is Principal's Office
  officeExpiresAt: 0       // timestamp when principal leaves office
};

// spawn principal somewhere in a random non-safe room (if possible) or hallway
function spawnPrincipal() {
  if (principalMesh) {
    // reposition if existing
    scene.remove(principalMesh);
    principalMesh = null;
  }

  // choose a candidate room that is NOT safe as the Principal's Office
  const nonSafeRooms = rooms.filter(r => !r.safe);
  let gx = Math.floor(GW/2);
  let gy = Math.floor(GH/2);
  let chosenOfficeIndex = null;

  if (nonSafeRooms.length) {
    // Prefer to pick a non-safe room that is not the same room Baldi occupies (if Baldi exists).
    let candidates = nonSafeRooms.slice();
    if (enemyMesh) {
      const enemyGX = Math.floor(enemyMesh.position.x / TILE + GW/2);
      const enemyGY = Math.floor(enemyMesh.position.z / TILE + GH/2);
      const enemyRoomIndex = rooms.findIndex(r => enemyGX >= r.x && enemyGX < r.x + r.w && enemyGY >= r.y && enemyGY < r.y + r.h);
      if (enemyRoomIndex >= 0) {
        candidates = candidates.filter(rr => rooms.indexOf(rr) !== enemyRoomIndex);
        // If filtering removed all candidates, fallback to full nonSafeRooms
        if (candidates.length === 0) candidates = nonSafeRooms.slice();
      }
    }
    const r = candidates[Math.floor(rng() * candidates.length)];
    gx = Math.floor(r.x + r.w/2);
    gy = Math.floor(r.y + r.h/2);
    chosenOfficeIndex = rooms.indexOf(r);
  } else {
    // pick hallway tile
    const pos = getRandomHallwayPosition(grid, rooms, GW, GH, TILE, rng);
    if (pos) {
      gx = Math.floor(pos.x / TILE + GW/2);
      gy = Math.floor(pos.z / TILE + GH/2);
    }
  }

  const x = (gx - GW/2 + 0.5) * TILE;
  const z = (gy - GH/2 + 0.5) * TILE;
  const size = wallHeight * 0.9;
  const geom = new THREE.PlaneGeometry(size * 0.6, size);
  principalMesh = new THREE.Mesh(geom, principalMat);
  principalMesh.position.set(x, size / 2, z);
  scene.add(principalMesh);

  principalState.gridX = gx;
  principalState.gridY = gy;
  principalState.active = true;

  // set the office index so we can show it on the map and teleport the player there if caught
  principalState.officeIndex = (chosenOfficeIndex !== null) ? chosenOfficeIndex : null;

  // Start inside the office for 5 seconds before beginning to patrol
  const now = clock.getElapsedTime();
  principalState.state = 'IN_OFFICE';
  principalState.officeExpiresAt = now + 5.0;
  principalState.roamingTarget = pickRoamingTarget(principalMesh.position, 6);
  principalState.lastPathUpdate = now;
}

/**
 * Notify the principal that the player used a vent. If the principal can see the player
 * at the moment of vent entry/exit, immediately send the player to detention.
 *
 * Called from tryUseVent() before and after teleport so the Principal will catch
 * the player if he had visual line-of-sight either when entering or when appearing.
 */
function principalNotifyVentUsage() {
  try {
    if (!principalMesh || !principalState || !principalState.active) return;
    // If principal can see the player right now, trigger detention behavior.
    if (principalCanSeePlayer()) {
      // Use the existing catch/teleport routine to send player to detention.
      principalCatchPlayer();
    }
  } catch (e) {
    // defensive: do not let vent use crash the game
    console.error("principalNotifyVentUsage error:", e);
  }
}
  
// Helper: principal can see player (reuse chaser vision test but do not consider hearing)
function principalCanSeePlayer() {
  if (!principalMesh) return false;
  const playerPos = controls.getObject().position;
  const enemyPos = principalMesh.position;

  const dx = enemyPos.x - playerPos.x;
  const dz = enemyPos.z - playerPos.z;
  const dist = Math.sqrt(dx * dx + dz * dz);
  if (dist > 14) return false; // slightly shorter sight

  const dir = new THREE.Vector3(dx, 0, dz);
  if (dist > 0.001) dir.normalize();
  else dir.set(0, 0, -1);

  const ray = new THREE.Raycaster(enemyPos, dir, 0, Math.max(0, dist - 0.2));
  const obstacles = [...colliders];
  for (const d of doorStates) {
    if (!d.isOpen) obstacles.push(d.group);
  }
  const hits = ray.intersectObjects(obstacles, true);
  if (hits.length > 0) return false;
  return true;
}

// When principal catches the player: teleport player to a random NON-safe room and trap them for 10s
let principalTrap = {
  active: false,
  roomIndex: null,
  expiresAt: 0
};

function principalCatchPlayer() {
  if (!rooms.length) return;

  // If we have an assigned Principal's Office, teleport the player there; otherwise fallback to a random non-safe room
  let targetRoomIndex = null;
  if (principalState.officeIndex !== null && rooms[principalState.officeIndex]) {
    targetRoomIndex = principalState.officeIndex;
  } else {
    const candidates = rooms.map((r, i)=>({r,i})).filter(o => !o.r.safe);
    if (!candidates.length) return;
    const pick = candidates[Math.floor(rng() * candidates.length)];
    targetRoomIndex = pick.i;
  }

  const r = rooms[targetRoomIndex];
  const centerGX = r.x + r.w / 2;
  const centerGY = r.y + r.h / 2;
  const cx = (centerGX - GW/2) * TILE;
  const cz = (centerGY - GH/2) * TILE;

  // teleport player to center of that room (Principal's Office preferred)
  controls.getObject().position.set(cx, 1.6, cz);

  // mark trap
  principalTrap.active = true;
  principalTrap.roomIndex = targetRoomIndex;
  principalTrap.expiresAt = clock.getElapsedTime() + 10.0;

  // show top red countdown UI
  const tEl = document.getElementById('principalTimer');
  const tTxt = document.getElementById('principalTimerText');
  if (tEl && tTxt) {
    tTxt.textContent = Math.ceil(principalTrap.expiresAt - clock.getElapsedTime()).toString();
    tEl.style.display = 'block';
  }

  // force principal to stop chasing briefly and return to roaming (or office)
  principalState.state = 'ROAMING';
  principalState.roamingTarget = pickRoamingTarget(principalMesh.position, 6);
}

// principal minimap marker drawing: show gray indicator, implemented in drawMinimap()

const chaserAI = {
  state: AI_STATES.ROAMING,
  heardDoorPos: null,
  investigatingRoomIndex: null,
  isInvestigating: false,
  lastSeenPlayerPos: null,
  roamingTarget: null,
  roamingTimer: 0
};

// NEW: Sweep AI state
const sweepAI = {
  active: false,
  baseGridX: 0,
  baseGridY: 0,
  targetGridX: 0,
  targetGridY: 0,
  state: 'IDLE', // 'IDLE', 'ROAMING', 'RETURNING'
  cooldownTimer: 0, 
  sweepDuration: 0,
  lastPathUpdate: 0,
  lastCheck: 0
};

// NEW: Enemy physical state (grid pos, push physics)
const enemyState = {
  gridX: 0,
  gridY: 0,
  targetGridX: 0,
  targetGridY: 0,
  lastPathUpdate: 0,
  pushTime: 0,
  pushDir: null,
  pushSpeed: 0,
  pushAttachedSplash: null
};

// NEW: Jumpscare state flags
let isJumpScare = false;
let hasResetOnCatch = false;
let jumpShakeStartTime = 0;



// Notebooks in room centers
const notebookGroup = new THREE.Group();
scene.add(notebookGroup);

const notebookStates = []; // { mesh, collected }

/* helper to know if a tile belongs to a room (for hallway spawn and AI logic) */
function roomAtGrid(i, j) {
  return isPositionInRoom(i, j, rooms);
}

// NEW: inventory state (3 slots)
const inventory = [null, null, null];
let selectedInvIndex = 0;

// helper: update inventory HUD visuals
function refreshInventoryHUD() {
  for (let i = 0; i < invSlotEls.length; i++) {
    const slotEl = invSlotEls[i];
    const iconEl = invIconEls[i];
    const item = inventory[i];
    if (item) {
      if (item.type === 'blue_soda') {
        if (iconEl.src !== blueSodaIconSrc && !iconEl.src.endsWith(blueSodaIconSrc)) {
          iconEl.src = blueSodaIconSrc;
        }
        iconEl.style.display = 'block';
      } else if (item.type === 'purple_chocolate') {
        if (iconEl.src !== purpleChocolateIconSrc && !iconEl.src.endsWith(purpleChocolateIconSrc)) {
          iconEl.src = purpleChocolateIconSrc;
        }
        iconEl.style.display = 'block';
      } else if (item.type === 'walkie_talkie') {
        if (iconEl.src !== walkieTalkieIconSrc && !iconEl.src.endsWith(walkieTalkieIconSrc)) {
          iconEl.src = walkieTalkieIconSrc;
        }
        iconEl.style.display = 'block';
      } else if (item.type === 'wd40') {
        if (iconEl.src !== wd40IconSrc && !iconEl.src.endsWith(wd40IconSrc)) {
          iconEl.src = wd40IconSrc;
        }
        iconEl.style.display = 'block';
      } else if (item.type === 'old_boots') {
        if (iconEl.src !== oldBootsIconSrc && !iconEl.src.endsWith(oldBootsIconSrc)) {
          iconEl.src = oldBootsIconSrc;
        }
        iconEl.style.display = 'block';
      } else if (item.type === 'battery') {
        if (iconEl.src !== batteryIconSrc && !iconEl.src.endsWith(batteryIconSrc)) {
          iconEl.src = batteryIconSrc;
        }
        iconEl.style.display = 'block';
      } else {
        iconEl.src = '';
        iconEl.style.display = 'none';
      }
    } else {
      iconEl.src = '';
      iconEl.style.display = 'none';
    }
    if (i === selectedInvIndex) {
      slotEl.classList.add('selected');
    } else {
      slotEl.classList.remove('selected');
    }
  }

  // update use button visibility
  if (useItemButtonEl) {
    const isMobile = navigator.maxTouchPoints > 0;
    const hasItem = inventory[selectedInvIndex] !== null;
    if (isMobile && hasItem) {
      useItemButtonEl.style.display = 'flex';
    } else {
      useItemButtonEl.style.display = 'none';
    }
  }
}

// helper: select slot programmatically
function selectInventorySlot(index) {
  if (index < 0 || index >= inventory.length) return;
  selectedInvIndex = index;
  refreshInventoryHUD();
}

// allow clicking HUD slots to select
if (invSlotEls.length) {
  invSlotEls.forEach((slotEl, idx) => {
    slotEl.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      if (isGameOver) return;
      selectInventorySlot(idx);
    });
  });
}

// NEW: scroll wheel to change selected inventory slot (wraps around)
window.addEventListener('wheel', (e) => {
  if (isGameOver) return;
  if (!inventory.length) return;

  if (e.deltaY < 0) {
    // scroll up: move one slot left
    const nextIndex = (selectedInvIndex - 1 + inventory.length) % inventory.length;
    selectInventorySlot(nextIndex);
  } else if (e.deltaY > 0) {
    // scroll down: move one slot right
    const nextIndex = (selectedInvIndex + 1) % inventory.length;
    selectInventorySlot(nextIndex);
  }
}, { passive: true });

// NEW: world item group and states
const itemGroup = new THREE.Group();
scene.add(itemGroup);
const itemStates = []; // { mesh, type, roomIndex }

// NEW: active silent areas (WD40 effect)
const activeSilentAreas = []; // { x, z, radius, expiresAt, group }

// NEW: splash projectiles
const splashGroup = new THREE.Group();
scene.add(splashGroup);
const activeSplashes = []; // { mesh, dir, speed, life }

// NEW: Debug Markers
const debugGroup = new THREE.Group();
scene.add(debugGroup);

function updateDebugVisuals() {
  // Clear old markers
  while(debugGroup.children.length > 0){ 
    debugGroup.remove(debugGroup.children[0]); 
  }

  if (!debugNoCatch) return;

  // Chaser Marker (Green)
  if (enemyMesh) {
    const geom = new THREE.SphereGeometry(0.5, 8, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0x00ff00, wireframe: true, depthTest: false });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(enemyMesh.position);
    mesh.position.y = wallHeight + 1; // float above
    debugGroup.add(mesh);
    
    // Line down
    const points = [new THREE.Vector3(0, -10, 0), new THREE.Vector3(0, 0, 0)];
    const lineGeom = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(lineGeom, mat);
    mesh.add(line);
  }

  // Sweep Marker (Black)
  if (sweepMesh) {
    const geom = new THREE.SphereGeometry(0.5, 8, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true, depthTest: false });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(sweepMesh.position);
    mesh.position.y = wallHeight + 1;
    debugGroup.add(mesh);

    const points = [new THREE.Vector3(0, -10, 0), new THREE.Vector3(0, 0, 0)];
    const lineGeom = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(lineGeom, mat);
    mesh.add(line);
  }
}

// keep a reference enemyHeight for later camera alignment on catch
const ENEMY_HEIGHT = wallHeight * 0.75;

 // Simple collision: check future camera position against colliders bounding boxes
function collides(pos){
  const pad = 0.18;
  const box = new THREE.Box3(
    new THREE.Vector3(pos.x - pad, pos.y - 0.3, pos.z - pad),
    new THREE.Vector3(pos.x + pad, pos.y + 0.3, pos.z + pad)
  );
  for(const cb of colliderBoxes){
    if (cb.intersectsBox(box)) return true;
  }
  // also collide with closed doors (doors with an active bounding box)
  for (const d of doorStates) {
    if (!d.box) continue;
    if (d.box.intersectsBox(box)) return true;
  }
  return false;
}

 // Enemy collision: slightly slimmer bounds so it can fit through doorways
function enemyCollides(pos){
  const pad = 0.06; // reduced padding to prevent sticking on door frames
  const box = new THREE.Box3(
    new THREE.Vector3(pos.x - pad, 0.0, pos.z - pad),
    new THREE.Vector3(pos.x + pad, wallHeight, pos.z + pad)
  );
  // collide with static wall colliders
  for (const cb of colliderBoxes) {
    if (cb.intersectsBox(box)) return true;
  }
  // also collide with any closed doors (those with an active bounding box)
  for (const d of doorStates) {
    if (!d.box) continue;
    if (d.box.intersectsBox(box)) return true;
  }
  return false;
}

// enemy auto-opens doors it bumps into
function enemyOpenNearbyDoors() {
  if (!enemyMesh || !doorStates.length) return;
  const enemyPos = enemyMesh.position;

  const openRadius = TILE * 0.75;
  const openRadiusSq = openRadius * openRadius;

  for (const d of doorStates) {
    if (d.isOpen) continue;
    const doorPos = new THREE.Vector3();
    d.group.getWorldPosition(doorPos);
    const dx = doorPos.x - enemyPos.x;
    const dz = doorPos.z - enemyPos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq <= openRadiusSq) {
      openDoorState(d, true);
    }
  }
}

// create minimap canvas and helper
const minimap = document.getElementById('minimap');
const mmCtx = minimap.getContext('2d');
const mmW = minimap.width;
const mmH = minimap.height;
function drawMinimap(){
  // clear
  mmCtx.clearRect(0,0,mmW,mmH);
  // scale to grid
  const px = Math.floor(mmW / GW);
  const py = Math.floor(mmH / GH);
  const s = Math.max(1, Math.min(px, py));
  // background
  mmCtx.fillStyle = '#070707';
  mmCtx.fillRect(0,0,mmW,mmH);

  // draw floor/corridor tiles
  for(let y=0;y<GH;y++){
    for(let x=0;x<GW;x++){
      if (grid[y][x]){
        mmCtx.fillStyle = '#2b2b2b'; // floor
        mmCtx.fillRect(x*s, y*s, s, s);
      }
    }
  }

  // Draw exits
  for (const es of exitStates) {
    const gx = Math.floor((es.mesh.position.x / TILE) + GW/2);
    const gy = Math.floor((es.mesh.position.z / TILE) + GH/2);
    // Green if active (uncollected), Red if used (collected)
    mmCtx.fillStyle = es.collected ? '#ff0000' : '#00ff00';
    mmCtx.fillRect(gx*s, gy*s, s, s);
  }

  // get player grid coordinates once
  const p = controls.getObject().position;
  const gx = Math.floor((p.x / TILE) + GW/2);
  const gy = Math.floor((p.z / TILE) + GH/2);

  // determine which room (if any) the player is currently in
  let currentRoom = null;
  for (const r of rooms) {
    if (gx >= r.x && gx < r.x + r.w && gy >= r.y && gy < r.y + r.h) {
      currentRoom = r;
      break;
    }
  }

  // draw rooms, highlighting the current room; safe rooms are tinted cyan; Principal's Office (if assigned) is gray
  for(const r of rooms){
    const ri = rooms.indexOf(r);
    if (currentRoom && r === currentRoom) {
      mmCtx.fillStyle = '#00aa00';
    } else if (principalState && principalState.officeIndex !== null && ri === principalState.officeIndex) {
      // Principal's Office tinted darker gray on the minimap
      mmCtx.fillStyle = '#444444';
    } else if (r.safe) {
      // safe rooms shown in a distinct cyan so players can see safety locations
      mmCtx.fillStyle = '#00ccff';
    } else {
      mmCtx.fillStyle = '#b0b0b0';
    }
    mmCtx.fillRect(r.x * s, r.y * s, r.w * s, r.h * s);
  }

  // draw player as a small circle (about 2x2 pixels)
  mmCtx.fillStyle = '#00ff80';
  const playerCx = gx * s + s / 2;
  const playerCy = gy * s + s / 2;
  mmCtx.beginPath();
  mmCtx.arc(playerCx, playerCy, 5, 0, Math.PI * 2);
  mmCtx.fill();

  // always show enemy on minimap if present
  if (enemyMesh) {
    const ex = Math.floor((enemyMesh.position.x / TILE) + GW/2);
    const ey = Math.floor((enemyMesh.position.z / TILE) + GH/2);
    mmCtx.fillStyle = '#ff0000';
    const enemyCx = ex * s + s / 2;
    const enemyCy = ey * s + s / 2;
    mmCtx.beginPath();
    mmCtx.arc(enemyCx, enemyCy, 5, 0, Math.PI * 2);
    mmCtx.fill();
  }

  // principal minimap marker (drawn as a gray circle like Baldi's marker)
  if (principalMesh) {
    const px = Math.floor((principalMesh.position.x / TILE) + GW/2);
    const py = Math.floor((principalMesh.position.z / TILE) + GH/2);
    // Use gray and draw a filled circle for consistency with other circular markers
    mmCtx.fillStyle = '#888888';
    const principalCx = px * s + s / 2;
    const principalCy = py * s + s / 2;
    const sizePx = Math.max(4, Math.floor(s * 0.45)); // scale with minimap cell size
    mmCtx.beginPath();
    mmCtx.arc(principalCx, principalCy, Math.max(3, Math.floor(sizePx / 2)), 0, Math.PI * 2);
    mmCtx.fill();
  }
}

 // Resize
window.addEventListener('resize', ()=> {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth/innerHeight;
  camera.updateProjectionMatrix();
});

// Raycaster for clicking doors, notebooks, and items
const raycaster = new THREE.Raycaster();
const mouseCenter = new THREE.Vector2(0, 0);
const INTERACT_REACH = TILE * 2;

function triggerWin() {
  if (isGameWon) return;
  isGameWon = true;
  isGameOver = true; // stops updates

  // stop all audio immediately on win
  stopAllSounds();
  
  // Disable controls
  controls.unlock();
  controls.enabled = false;

  // Show win overlay
  if (winOverlay) {
    winOverlay.style.display = 'flex';
  }
  
  // Hide UI
  if (notebookCounterEl) notebookCounterEl.style.display = 'none';
  if (seedDisplayEl) seedDisplayEl.style.display = 'none';
  if (difficultyDisplayEl) difficultyDisplayEl.style.display = 'none';
  if (inventoryEl) inventoryEl.style.display = 'none';
  if (minimap) minimap.style.display = 'none';
  const wm = document.getElementById('watermark');
  if (wm) wm.style.display = 'none';
}

function tryInteractExit() {
  if (!darkModeApplied) return;
  if (!exitStates.length) return;

  raycaster.setFromCamera(mouseCenter, camera);
  const meshes = exitStates.map(e => e.mesh);
  const hits = raycaster.intersectObjects(meshes, false);

  if (!hits.length) return;
  const hit = hits[0];
  if (hit.distance > INTERACT_REACH) return;

  const es = exitStates.find(e => e.mesh === hit.object);
  if (!es || es.collected) return;

  // Collect exit
  es.collected = true;
  es.mesh.material = exitUsedMat; // Switch texture
  
  exitsCollected++;
  updateNotebookCounter();
  
  // Win condition check
  if (exitsCollected >= exitsNeeded) {
    triggerWin();
  }
}

/* VENT USAGE
   Player can interact with vents (raycast from camera center). If a vent is selected and the player is within INTERACT_REACH,
   teleport the player to a random vent that belongs to a different safe room. Returns true if teleported, false otherwise.
*/
function tryUseVent() {
  if (!ventList.length) return false;
  raycaster.setFromCamera(mouseCenter, camera);
  const ventsMeshes = ventGroup.children;
  if (!ventsMeshes.length) return false;
  const hits = raycaster.intersectObjects(ventsMeshes, false);
  if (!hits.length) return false;
  const hit = hits[0];
  if (hit.distance > INTERACT_REACH) return false;

  // find corresponding vent record by matching world position (approx)
  const hitPos = hit.object.position;
  let srcIdx = ventList.findIndex(v => Math.abs(v.pos.x - hitPos.x) < 0.01 && Math.abs(v.pos.z - hitPos.z) < 0.01);
  if (srcIdx === -1) return false;

  const srcVent = ventList[srcIdx];

  // choose a random vent in a different room index (only safe rooms vents should be present)
  const otherVents = ventList.filter((v, i) => i !== srcIdx && v.roomIndex !== srcVent.roomIndex);
  if (!otherVents.length) return false;

  const dest = otherVents[Math.floor(rng() * otherVents.length)];

  // If Principal can see you at the moment you try to ENTER the vent, send to detention immediately
  try {
    principalNotifyVentUsage();
  } catch (e) {
    // ignore errors in notification but continue vent behaviour
  }

  // Teleport player to destination vent position but slightly inside the room center so player isn't stuck inside wall
  const offsetBack = 0.9; // move a bit away from the wall into the room
  let dx = 0, dz = 0;
  if (dest.dir === 'N') dz = 1;
  else if (dest.dir === 'S') dz = -1;
  else if (dest.dir === 'E') dx = -1;
  else if (dest.dir === 'W') dx = 1;

  const targetX = dest.pos.x + dx * offsetBack;
  const targetZ = dest.pos.z + dz * offsetBack;

  // set player position
  controls.getObject().position.set(targetX, 1.6, targetZ);

  // small audio/visual feedback: briefly show baldicator if available
  if (baldicatorEl) {
    baldicatorEl.src = './Baldicator_Think.webp';
    baldicatorEl.style.display = 'block';
    if (baldicatorTimeout) clearTimeout(baldicatorTimeout);
    baldicatorTimeout = setTimeout(() => { baldicatorEl.style.display = 'none'; baldicatorTimeout = null; }, 1200);
  }

  // If Principal can see you right after you EXIT the vent (appear at the destination), send to detention
  try {
    principalNotifyVentUsage();
  } catch (e) {
    // ignore errors
  }

  return true;
}

// shared helper to open a door state (used by player and enemy)
function openDoorState(door, openedByEnemy = false) {
  if (!door) return;
  const now = clock.getElapsedTime();
  if (door.isOpen && now < door.openUntil) return;

  // open door: switch both sides to opened sprite and disable collision for 3 seconds
  door.front.material = door._frontOpenedMat || doorOpenedMat;
  door.back.material = door._backOpenedMat || doorOpenedMat;
  door.box = null;
  door.isOpen = true;
  door.openUntil = now + 3.0;

  // play open sound with distance-based volume
  playDoorSoundForDoor(doorOpenSound, door.group);

  // NEW: Check if door is within a silent area (WD40 effect)
  const doorPos = new THREE.Vector3();
  door.group.getWorldPosition(doorPos);
  
  let isSilenced = false;
  for (const area of activeSilentAreas) {
    const dx = area.x - doorPos.x;
    const dz = area.z - doorPos.z;
    if (dx * dx + dz * dz <= area.radius * area.radius) {
      isSilenced = true;
      break;
    }
  }

  // NEW: notify chaser AI of door opening if not in ANGRY mode
  // Only trigger if NOT opened by enemy AND not silenced
  if (chaserAI.state !== AI_STATES.ANGRY && !openedByEnemy && enemyMesh && !isSilenced) {
    const distance = enemyMesh.position.distanceTo(doorPos);
    const hearingRange = 26 * TILE; // approx 54 world units

    // Visual indicator logic (Baldicator)
    if (baldicatorEl) {
      // Always reset any existing timeout so the indicator stays fresh
      if (baldicatorTimeout) clearTimeout(baldicatorTimeout);
      baldicatorEl.style.display = 'none'; // force hide to ensure reset if needed

      if (distance <= hearingRange) {
        baldicatorEl.src = './Baldicator_Look.webp';
      } else {
        baldicatorEl.src = './Baldicator_Think.webp';
      }
      
      // Force a reflow to ensure display change registers if it was already block
      void baldicatorEl.offsetWidth; 
      baldicatorEl.style.display = 'block';
      
      baldicatorTimeout = setTimeout(() => {
        baldicatorEl.style.display = 'none';
        baldicatorTimeout = null;
      }, 2000);
    }

    // Only switch to HEARD if within hearing range
    if (distance <= hearingRange) {
      chaserAI.state = AI_STATES.HEARD;
      chaserAI.heardDoorPos = doorPos.clone();
      chaserAI.investigatingRoomIndex = door.roomIndex;
      chaserAI.isInvestigating = false;
      // Force path update
      enemyState.lastPathUpdate = 0;
    }
  }
}

function tryOpenDoor() {
  if (!doorStates.length) return;
  raycaster.setFromCamera(mouseCenter, camera);
  const doorMeshes = doorStates.flatMap(d => [d.front, d.back]);
  const hits = raycaster.intersectObjects(doorMeshes, false);
  if (!hits.length) return;

  const hit = hits[0];
  if (hit.distance > INTERACT_REACH) return;

  const hitMesh = hit.object;
  const door = doorStates.find(d => d.front === hitMesh || d.back === hitMesh);
  if (!door) return;

  openDoorState(door);
}

function tryCollectNotebook() {
  if (!notebookStates.length) return;
  raycaster.setFromCamera(mouseCenter, camera);
  const noteMeshes = notebookStates.filter(n => !n.collected).map(n => n.mesh);
  if (!noteMeshes.length) return;
  const hits = raycaster.intersectObjects(noteMeshes, false);
  if (!hits.length) return;

  const hit = hits[0];
  if (hit.distance > INTERACT_REACH) return;

  const mesh = hit.object;
  const nb = notebookStates.find(n => n.mesh === mesh && !n.collected);
  if (!nb) return;

  nb.collected = true;
  nb.mesh.visible = false;
  notebooksCollected = Math.min(notebooksCollected + 1, totalRooms);
  updateNotebookCounter();

  // Show the Paper note when the very first notebook is collected
  if (notebooksCollected === 1) {
    try {
      showPaperNote();
    } catch (e) {
      // ignore if UI not present
    }
  }

  checkNotebookCompletion();

  // play pickup sound
  try {
    notebookPickupSound.currentTime = 0;
    notebookPickupSound.play();
  } catch (e) {
    // ignore playback errors (e.g., autoplay restrictions)
  }
}

// NEW: picking up items into inventory (blue soda, purple chocolate)
function tryPickupItem() {
  if (!itemStates.length) return;
  raycaster.setFromCamera(mouseCenter, camera);
  const availableMeshes = itemStates.map(i => i.mesh);
  if (!availableMeshes.length) return;
  const hits = raycaster.intersectObjects(availableMeshes, false);
  if (!hits.length) return;

  const hit = hits[0];
  if (hit.distance > INTERACT_REACH) return;

  const mesh = hit.object;
  const item = itemStates.find(i => i.mesh === mesh);
  if (!item) return;

  const newItem = { type: item.type };

  // find next free slot
  let freeIndex = inventory.findIndex(s => s === null);
  if (freeIndex !== -1) {
    inventory[freeIndex] = newItem;
    // remove world item
    itemGroup.remove(item.mesh);
    itemStates.splice(itemStates.indexOf(item), 1);
  } else {
    // no free slot: replace item in currently selected slot
    const current = inventory[selectedInvIndex];
    if (!current) {
      // shouldn't happen if no free slot, but just in case
      inventory[selectedInvIndex] = newItem;
      itemGroup.remove(item.mesh);
      itemStates.splice(itemStates.indexOf(item), 1);
    } else {
      // swap: world item becomes the item we were holding
      const oldType = current.type;
      
      // update world item state and visual to match the dropped item
      item.type = oldType;
      item.mesh.userData.type = oldType;
      
      if (oldType === 'blue_soda') item.mesh.material = blueSodaMat;
      else if (oldType === 'purple_chocolate') item.mesh.material = purpleChocolateMat;
      else if (oldType === 'walkie_talkie') item.mesh.material = walkieTalkieMat;
      else if (oldType === 'wd40') item.mesh.material = wd40Mat;
      else if (oldType === 'old_boots') item.mesh.material = oldBootsMat;

      inventory[selectedInvIndex] = newItem;
    }
  }

  refreshInventoryHUD();
}

 // Listen for clicks to interact (items, notebooks, then doors)
window.addEventListener('mousedown', (e) => {
  // block interactions while main menu is open OR loading
  if (isMainMenu || !inputReady) return;

  // primary button: interact
  if (e.button === 0) {
    // NEW: no interaction when game over
    if (isGameOver) return;

    // try vent interaction first (if near a vent), then pickups in order: items, notebooks/exits, doors
    if (!tryUseVent()) {
      tryPickupItem();
      tryCollectNotebook();
      tryInteractExit();
      tryOpenDoor();
    }
  }

  // right mouse button: use held item
  if (e.button === 2) {
    e.preventDefault();
    if (isGameOver) return;
    useHeldItem();
  }
});

// also prevent default context menu so right-click feels clean
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

let lastFrameTime = 0;
// targetDelta is defined earlier and adjusted by applyRenderMode

const baseEnemySpeed = 3.5;
const enemyPathUpdateInterval = 0.25;

// --- NEW: spawn items near room sides, away from doors ---

// build quick lookup for doors by room index and direction
const doorsByRoomDir = new Map();

// helper: given room and side, compute a candidate position a bit inside the room
function sidePosition(room, side) {
  const margin = 0.6; // how far in from wall (in grid tiles)
  const innerX0 = room.x + 0.2;
  const innerX1 = room.x + room.w - 0.2;
  const innerY0 = room.y + 0.2;
  const innerY1 = room.y + room.h - 0.2;

  let gx, gy;
  if (side === 'N') {
    gx = innerX0 + rng() * (innerX1 - innerX0);
    gy = room.y + margin;
  } else if (side === 'S') {
    gx = innerX0 + rng() * (innerX1 - innerX0);
    gy = room.y + room.h - margin;
  } else if (side === 'W') {
    gx = room.x + margin;
    gy = innerY0 + rng() * (innerY1 - innerY0);
  } else { // 'E'
    gx = room.x + room.w - margin;
    gy = innerY0 + rng() * (innerY1 - innerY0);
  }

  const wx = (gx - GW/2) * TILE;
  const wz = (gy - GH/2) * TILE;
  return { wx, wz, gx, gy };
}

// helper: check if candidate is near any door for this room on that side
function isNearDoor(roomIndex, side, gx, gy) {
  const entry = doorsByRoomDir.get(roomIndex);
  if (!entry) return false;
  const doorsForSide = entry[side] || [];
  const maxDist = 1.2; // in grid tiles
  for (const dInfo of doorsForSide) {
    const d = dInfo.door;
    // door is on inside edge of room at grid cell d.x,d.y
    const dx = d.x - gx;
    const dy = d.y - gy;
    if (dx*dx + dy*dy <= maxDist * maxDist) return true;
  }
  return false;
}

function spawnRoomItems() {
  if (!rooms.length) return;
  const settings = diffSettings[currentDifficulty];

  // helper: pick a random side of a room
  function randomSideRoom(room) {
    const sides = ['N', 'S', 'E', 'W'].sort(() => rng() - 0.5);
    for (const side of sides) {
      const pos = sidePosition(room, side);
      if (!isNearDoor(room.index, side, pos.gx, pos.gy)) {
        return pos;
      }
    }
    return null;
  }

  rooms.forEach((room, ri) => {
    // Difficulty chance check
    if (rng() > settings.itemChance) return;

    // Increased chance: 80% to have at least one item
    if (rng() < 0.2) return;

    // Up to 2 items per room
    const itemCount = rng() < 0.4 ? 2 : 1;
    const sides = ['N', 'S', 'E', 'W'].sort(() => rng() - 0.5);
    
    let spawned = 0;
    for (const side of sides) {
      if (spawned >= itemCount) break;
      const pos = sidePosition(room, side);
      if (isNearDoor(ri, side, pos.gx, pos.gy)) {
        continue;
      }

      // choose item type
      const r = rng();
      let itemType, mat;
      if (r < 0.50) {
        itemType = 'blue_soda';
        mat = blueSodaMat;
      } else if (r < 0.70) {
        itemType = 'purple_chocolate';
        mat = purpleChocolateMat;
      } else if (r < 0.80) {
        itemType = 'walkie_talkie';
        mat = walkieTalkieMat;
      } else if (r < 0.88) {
        itemType = 'wd40';
        mat = wd40Mat;
      } else if (r < 0.96) {
        itemType = 'old_boots';
        mat = oldBootsMat;
      } else {
        // rare battery spawn (rooms only)
        itemType = 'battery';
        mat = batteryMat;
      }

      const size = 0.8;
      const geom = new THREE.PlaneGeometry(size, size);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(pos.wx, wallHeight / 2, pos.wz);
      mesh.userData.type = itemType;
      itemGroup.add(mesh);
      itemStates.push({ mesh, type: itemType, roomIndex: ri, baseY: wallHeight / 2 });
      spawned++;
    }
  });

  // Ensure at least one battery exists in every room.
  // The room the player spawned in gets its battery placed next to the notebook (near center),
  // other rooms get batteries at other random spots inside the room.
  // Determine player's current room index (derived from controls position set earlier in initGame)
  let playerSpawnRoomIndex = null;
  try {
    const p = controls.getObject().position;
    const pgx = Math.floor((p.x / TILE) + GW/2);
    const pgy = Math.floor((p.z / TILE) + GH/2);
    for (let ri = 0; ri < rooms.length; ri++) {
      const r = rooms[ri];
      if (pgx >= r.x && pgx < r.x + r.w && pgy >= r.y && pgy < r.y + r.h) {
        playerSpawnRoomIndex = ri;
        break;
      }
    }
  } catch (e) {
    playerSpawnRoomIndex = null;
  }

  for (let ri = 0; ri < rooms.length; ri++) {
    const room = rooms[ri];
    const hasBattery = itemStates.some(it => it.type === 'battery' && it.roomIndex === ri);
    if (hasBattery) continue;

    // If this is the player's spawn room, put the battery next to the notebook (near room center with small offset).
    let wx, wz;
    if (ri === playerSpawnRoomIndex) {
      // notebook sits at room center previously; place battery slightly offset from that center so it's "next to" the notebook.
      const centerGX = room.x + room.w / 2;
      const centerGY = room.y + room.h / 2;
      const cx = (centerGX - GW/2) * TILE;
      const cz = (centerGY - GH/2) * TILE;
      // small fixed offset so it's clearly adjacent to notebook
      const offsetX = 0.6 * (rng() < 0.5 ? -1 : 1);
      const offsetZ = 0.4 * (rng() < 0.5 ? -1 : 1);
      wx = cx + offsetX;
      wz = cz + offsetZ;
    } else {
      // For other rooms, pick a random interior spot (not too close to walls)
      const innerPad = 0.3 + rng() * Math.max(0, Math.min(room.w, room.h) - 0.6);
      const gx = room.x + innerPad + rng() * (Math.max(0.1, room.w - innerPad * 2));
      const gy = room.y + innerPad + rng() * (Math.max(0.1, room.h - innerPad * 2));
      wx = (gx - GW/2) * TILE;
      wz = (gy - GH/2) * TILE;
    }

    const size = 0.8;
    const geom = new THREE.PlaneGeometry(size, size);
    const mesh = new THREE.Mesh(geom, batteryMat);
    mesh.position.set(wx, wallHeight / 2, wz);
    mesh.userData.type = 'battery';
    itemGroup.add(mesh);
    itemStates.push({ mesh, type: 'battery', roomIndex: ri, baseY: wallHeight / 2 });
  }
}

function spawnHallwayItems() {
  // find 2-cell-wide hallway segments (double-wide corridors) and rarely spawn items there
  const settings = diffSettings[currentDifficulty];
  const hallwaySegments = [];

  // horizontal double-wide corridors: rows y and y+1 both corridor and not in rooms
  for (let y = 0; y < GH - 1; y++) {
    let start = -1;
    for (let x = 0; x < GW; x++) {
      const top = grid[y][x] && !roomAtGrid(x, y);
      const bottom = grid[y + 1][x] && !roomAtGrid(x + 1, y);
      if (top && bottom) {
        if (start === -1) start = x;
      } else {
        if (start !== -1 && x - start >= 2) {
          hallwaySegments.push({ x: start, y, len: x - start, dir: 'H2' });
        }
        start = -1;
      }
    }
    if (start !== -1 && GW - start >= 2) {
      hallwaySegments.push({ x: start, y, len: GW - start, dir: 'H2' });
    }
  }

  // vertical double-wide corridors: columns x and x+1 both corridor and not in rooms
  for (let x = 0; x < GW - 1; x++) {
    let start = -1;
    for (let y = 0; y < GH; y++) {
      const left = grid[y][x] && !roomAtGrid(x, y);
      const right = grid[y][x + 1] && !roomAtGrid(x + 1, y);
      if (left && right) {
        if (start === -1) start = y;
      } else {
        if (start !== -1 && y - start >= 2) {
          hallwaySegments.push({ x, y: start, len: y - start, dir: 'V2' });
        }
        start = -1;
      }
    }
    if (start !== -1 && GH - start >= 2) {
      hallwaySegments.push({ x, y: start, len: GH - start, dir: 'V2' });
    }
  }

  // spawn items very rarely (e.g. 7% chance per double-wide segment)
  hallwaySegments.forEach(seg => {
    if (rng() > 0.07) return;
    if (rng() > settings.itemChance) return;

    // pick midpoint of segment in world space
    const midOffset = Math.floor(seg.len / 2);
    let gx, gy;
    if (seg.dir === 'H2') {
      gx = seg.x + midOffset;
      gy = seg.y; // use top row of the 2-wide corridor
    } else { // 'V2'
      gx = seg.x; // use left column of the 2-wide corridor
      gy = seg.y + midOffset;
    }

    const wx = (gx - GW/2 + 0.5) * TILE;
    const wz = (gy - GH/2 + 0.5) * TILE;

    // mix of items in wide halls
    const r = rng();
    let itemType, mat;
    if (r < 0.50) {
      itemType = 'blue_soda';
      mat = blueSodaMat;
    } else if (r < 0.70) {
      itemType = 'purple_chocolate';
      mat = purpleChocolateMat;
    } else if (r < 0.80) {
      itemType = 'walkie_talkie';
      mat = walkieTalkieMat;
    } else if (r < 0.90) {
      itemType = 'wd40';
      mat = wd40Mat;
    } else {
      itemType = 'old_boots';
      mat = oldBootsMat;
    }

    const size = 0.8;
    const geom = new THREE.PlaneGeometry(size, size);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(wx, wallHeight / 2, wz);
    mesh.userData.type = itemType;
    itemGroup.add(mesh);
    itemStates.push({ mesh, type: itemType, roomIndex: null, baseY: wallHeight / 2 });
  });
}



// initial inventory HUD
refreshInventoryHUD();

// NEW: use current held inventory item (right-click)
function useHeldItem() {
  const item = inventory[selectedInvIndex];
  if (!item) return;

  if (item.type === 'blue_soda') {
    // consume item
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    // play soda opening sound
    try {
      sodaOpenSound.currentTime = 0;
      sodaOpenSound.play();
    } catch (e) {
      // ignore playback errors (e.g., autoplay restrictions)
    }

    // spawn splash billboard
    const dirVec = new THREE.Vector3();
    camera.getWorldDirection(dirVec);
    dirVec.y = 0;
    if (dirVec.lengthSq() === 0) {
      dirVec.set(0, 0, -1);
    }
    dirVec.normalize();

    const splashSize = wallHeight;
    const geom = new THREE.PlaneGeometry(splashSize, splashSize);
    const mesh = new THREE.Mesh(geom, splashMat);

    const origin = controls.getObject().position.clone();
    const startOffset = 0.6;
    mesh.position.set(
      origin.x + dirVec.x * startOffset,
      splashSize / 2,
      origin.z + dirVec.z * startOffset
    );

    // face along direction of travel
    const angle = Math.atan2(dirVec.x, dirVec.z);
    mesh.rotation.y = angle;

    splashGroup.add(mesh);
    activeSplashes.push({
      mesh,
      dir: dirVec.clone(),
      speed: 7.0,
      life: 5.0
    });
  } else if (item.type === 'purple_chocolate') {
    // consume item
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    // play chocolate crunch sound
    try {
      purpleChocolateSound.currentTime = 0;
      purpleChocolateSound.play();
    } catch (e) {
      // ignore playback errors
    }

    // apply speed boost for 12 seconds (no dark mode / lighting changes)
    const now = clock.getElapsedTime();
    speedBoostUntil = now + 12.0;

    // immediately top off stamina
    currentStamina = maxStamina;

  } else if (item.type === 'walkie_talkie') {
    // consume item
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    // show enemy on minimap for 8 seconds
    const now = clock.getElapsedTime();
    showEnemyOnMinimapUntil = now + 8.0;

    // play walkie-talkie beep sound
    try {
      walkieTalkieBeepSound.currentTime = 0;
      walkieTalkieBeepSound.play();
    } catch (e) {}
  } else if (item.type === 'wd40') {
    // consume item
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    // Create silent area (5 tiles radius)
    const pos = controls.getObject().position.clone();
    const radius = TILE * 5;
    const duration = 180.0; // 3 minutes
    const now = clock.getElapsedTime();

    // Create visual effect group
    const group = new THREE.Group();
    // Center vertically on camera so particles surround the player's view
    group.position.set(pos.x, pos.y, pos.z);
    
    // Add WAY more sparkles to fill the vision
    const particleCount = 60;
    for (let i = 0; i < particleCount; i++) {
      const size = 0.1 + Math.random() * 0.5;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), sparkleMat);
      
      // random position within cylinder, centered on player
      const r = Math.sqrt(Math.random()) * radius; // uniform area distribution
      const theta = Math.random() * Math.PI * 2;
      // wider vertical spread relative to camera height
      const h = (Math.random() - 0.5) * 8.0; 
      
      mesh.position.set(r * Math.cos(theta), h, r * Math.sin(theta));
      
      // Store random rotation params
      mesh.userData.rotSpeedY = (Math.random() - 0.5) * 4;
      mesh.userData.rotSpeedZ = (Math.random() - 0.5) * 4;
      
      group.add(mesh);
    }
    
    scene.add(group);

    activeSilentAreas.push({
      x: pos.x,
      z: pos.z,
      radius: radius,
      expiresAt: now + duration,
      group: group
    });

    // Play spray sound
    try {
      spraySound.currentTime = 0;
      spraySound.play();
    } catch (e) {}
  } else if (item.type === 'old_boots') {
    // consume item
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    // Immune to sweep push for 4 minutes
    const now = clock.getElapsedTime();
    sweepImmunityUntil = now + 240.0;

    // play rustle sound
    try {
      notebookPickupSound.currentTime = 0;
      notebookPickupSound.play();
    } catch (e) {}
  } else if (item.type === 'battery') {
    // Use battery: fully recharge flashlight energy
    inventory[selectedInvIndex] = null;
    refreshInventoryHUD();

    flashEnergy = FLASH_MAX_ENERGY;
    flashEnergyLastTick = clock.getElapsedTime();

    // Ensure flashlight is visible again if previously depleted
    if (flashlight) {
      flashlight.visible = true;
      if (flashlightIndicatorEl) {
        flashlightIndicatorEl.style.display = 'block';
        flashlightIndicatorEl.classList.remove('off');
        if (flashlightStateEl) flashlightStateEl.textContent = 'ON';
        // hide indicator after short delay
        setTimeout(() => {
          if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none';
        }, 1800);
      }
    }

    // Update energy HUD when using a battery
    if (flashEnergyEl && flashEnergyValueEl && flashEnergyMaxEl) {
      flashEnergyValueEl.textContent = Math.max(0, Math.floor(flashEnergy));
      flashEnergyMaxEl.textContent = FLASH_MAX_ENERGY;
      flashEnergyEl.style.display = 'block';
      if (flashEnergyEl._hideTimeout) clearTimeout(flashEnergyEl._hideTimeout);
      flashEnergyEl._hideTimeout = setTimeout(() => { flashEnergyEl.style.display = 'none'; }, 2200);
    }

    // small feedback sound (reuse notebook pickup as a simple chime)
    try {
      notebookPickupSound.currentTime = 0;
      notebookPickupSound.play();
    } catch (e) {}
  }
}

// NEW: Restart Logic
let restartConfirmTimer = null;
let restartConfirmActive = false;

function handleRestartRequest() {
  if (!restartConfirmActive) {
    restartConfirmActive = true;
    if (restartConfirmEl) restartConfirmEl.style.display = 'block';
    
    // Clear any existing timer just in case
    if (restartConfirmTimer) clearTimeout(restartConfirmTimer);
    
    restartConfirmTimer = setTimeout(() => {
      restartConfirmActive = false;
      if (restartConfirmEl) restartConfirmEl.style.display = 'none';
    }, 5000);
  } else {
    // Confirmed
    if (restartConfirmTimer) clearTimeout(restartConfirmTimer);
    restartConfirmActive = false;
    if (restartConfirmEl) restartConfirmEl.style.display = 'none';
    goToMainMenu();
  }
}

function goToMainMenu() {
  // Stop everything
  stopAllSounds();
  // ensure scheduled whistle is cleared when returning to menu
  try { if (principalWhistleTimeout) { clearTimeout(principalWhistleTimeout); principalWhistleTimeout = null; } } catch(e){}
  controls.unlock();

  // Clear player-held items and reset inventory HUD
  try {
    for (let i = 0; i < inventory.length; i++) inventory[i] = null;
    selectedInvIndex = 0;
    refreshInventoryHUD();
  } catch (e) {
    // ignore if inventory not yet initialized
  }

  // Remove any world items so returning to menu gives a fresh start
  try {
    for (let i = itemStates.length - 1; i >= 0; i--) {
      const it = itemStates[i];
      if (it && it.mesh) {
        itemGroup.remove(it.mesh);
      }
    }
    itemStates.length = 0;
  } catch (e) {
    // ignore if itemGroups not yet initialized
  }
  
  // Hide In-Game UI
  if (notebookCounterEl) notebookCounterEl.style.display = 'none';
  if (seedDisplayEl) seedDisplayEl.style.display = 'none';
  if (difficultyDisplayEl) difficultyDisplayEl.style.display = 'none';
  if (inventoryEl) inventoryEl.style.display = 'none';
  if (minimap) minimap.style.display = 'none';
  if (pauseOverlay) pauseOverlay.style.display = 'none';
  if (staminaBarEl) staminaBarEl.parentElement.style.display = 'none';
  if (baldicatorEl) baldicatorEl.style.display = 'none';
  if (crosshair) document.getElementById('crosshair').style.display = 'none';

  // Also hide/clear any principal trap UI/state when returning to menu so the timer won't persist
  try {
    const principalTimerEl = document.getElementById('principalTimer');
    if (principalTimerEl) principalTimerEl.style.display = 'none';
    // clear trap state to avoid leftover teleport/trap behavior when returning to menu
    principalTrap.active = false;
    principalTrap.roomIndex = null;
    principalTrap.expiresAt = 0;
  } catch (e) {
    // ignore defensive errors
  }

  // Show Main Menu
  isMainMenu = true;
  isPaused = false;
  isGameOver = false;
  if (mainMenuEl) mainMenuEl.style.display = 'flex';
  
  // show fullscreen toggle and attempt to enter fullscreen for the menu
  setMenuFullscreenState(true);

  // Force a fullscreen request when the menu is shown (best-effort; may be blocked if not user-initiated)
  try {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    // Ensure the menu fullscreen toggle is visible while menu is open
    if (fullscreenToggleEl) fullscreenToggleEl.style.display = 'block';
  } catch (e) {
    // ignore any fullscreen errors
  }
  
  // Show watermark again if it was hidden
  const wm = document.getElementById('watermark');
  if (wm) wm.style.display = 'block';
}

// NEW: helper to pick random roaming target in hallways
function pickRoamingTarget(origin = null, minDistance = 0) {
  for(let i=0; i<5; i++) {
    const pos = getRandomHallwayPosition(grid, rooms, GW, GH, TILE, rng);
    if (!pos) continue;
    const vec = new THREE.Vector3(pos.x, pos.y, pos.z);
    if (origin && minDistance > 0) {
      if (origin.distanceTo(vec) >= minDistance) return vec;
    } else {
      return vec;
    }
  }
  // fallback if no distant point found
  const pos = getRandomHallwayPosition(grid, rooms, GW, GH, TILE, rng);
  return pos ? new THREE.Vector3(pos.x, pos.y, pos.z) : null;
}

 // NEW: raycast to check if chaser can see player (360 degree vision)
function chaserCanSeePlayer() {
  if (!enemyMesh) return false;
  const playerPos = controls.getObject().position;
  const enemyPos = enemyMesh.position;
  
  // If player is inside a safe room, Baldi should not be able to "see" / start chase.
  // This prevents immediate chase when Baldi spawns near a player inside a safe room.
  try {
    const pgx = Math.floor((playerPos.x / TILE) + GW/2);
    const pgy = Math.floor((playerPos.z / TILE) + GH/2);
    const room = rooms.find(r => pgx >= r.x && pgx < r.x + r.w && pgy >= r.y && pgy < r.y + r.h);
    if (room && room.safe) return false;
  } catch (e) {
    // defensive: ignore errors and fall through
  }

  // Check distance first - make Baldi only chase when close (short range)
  const dx = enemyPos.x - playerPos.x;
  const dz = enemyPos.z - playerPos.z;
  const dist = Math.sqrt(dx * dx + dz * dz);

  // extended chase threshold — make Baldi notice the player from far away (was ~6 world units)
  const CHASE_DISTANCE = 60.0;
  if (dist > CHASE_DISTANCE) return false;

  // build direction and ensure normalization
  const dir = new THREE.Vector3(dx, 0, dz);
  if (dist > 0.001) dir.normalize();
  else dir.set(0, 0, -1);

  // Raycast from enemy to player to check for walls blocking line of sight
  const raycaster = new THREE.Raycaster(enemyPos, dir, 0, Math.max(0, dist - 0.2));
  
  // Check against wall colliders and closed doors
  const obstacles = [...colliders];
  for (const d of doorStates) {
    // treat non-open doors as visual obstacles
    if (!d.isOpen) obstacles.push(d.group);
  }
  
  const hits = raycaster.intersectObjects(obstacles, true);
  // If any hit occurs before reaching the player -> cannot see
  if (hits.length > 0) return false;
  
  return true;
}

// NEW: AI state machine logic
function animate(time){
  // convert rAF time (ms) to seconds
  const t = time * 0.001;
  const delta = t - lastFrameTime;
  const now = clock.getElapsedTime();

  // if main menu, skip logic
  if (isMainMenu) {
    requestAnimationFrame(animate);
    return;
  }

  // if paused, just keep rendering without updating game state
  if (isPaused) {
    // force camera to stay looked at the paused angle (prevents mouse look)
    camera.rotation.copy(pausedLook);
    
    lastFrameTime = t;
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
    return;
  }

  // lock update/render rate to 15fps
  if (delta < targetDelta) {
    requestAnimationFrame(animate);
    return;
  }

  lastFrameTime = t;
  const dt = Math.min(0.05, delta);

  // NEW: Update active silent areas (WD40 effect)
  for (let i = activeSilentAreas.length - 1; i >= 0; i--) {
    const area = activeSilentAreas[i];
    
    // Check expiration
    if (now > area.expiresAt) {
      scene.remove(area.group);
      activeSilentAreas.splice(i, 1);
      continue;
    }

    // Animate sparkles
    // Rotate entire group
    area.group.rotation.y += 0.5 * dt;

    // Rotate individual particles
    area.group.children.forEach(p => {
      p.rotation.z += (p.userData.rotSpeedZ || 1) * dt;
      p.lookAt(camera.position); // billboard effect mixed with rotation
    });
  }

  // NEW: if game over, skip all game state updates except rendering and minimap
  if (isGameOver) {
    if (isGameWon) {
      // Just render static scene if won, UI overlay handles the rest
      renderer.render(scene, camera);
      requestAnimationFrame(animate);
      return;
    }
    if (isJumpScare) applyEnvironmentShake();
    drawMinimap();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
    return;
  }

  // NEW: Debug Visuals
  updateDebugVisuals();

    // Ensure flashlight follows camera orientation: update its world position and world-space target a bit in front of camera
    if (flashlight && flashlightTarget) {
      // Immediate "physical" direction for the flashlight (no smoothing) so beam leads the view
      const immediateDir = new THREE.Vector3();
      camera.getWorldDirection(immediateDir);

      // Camera world position
      const worldPos = camera.getWorldPosition(new THREE.Vector3());

      // Position the spotlight at the camera's world position (slight vertical offset so it doesn't intersect geometry)
      flashlight.position.copy(worldPos);
      flashlight.position.y += 0.06; // keep very close to camera eye (slightly lower for natural offset)

      // Compute a forward vector and point the flashlight target ahead and angled down so the beam hits floor
      const forward = immediateDir.clone();
      // ensure some downward bias so the beam focuses on floor instead of ceiling
      forward.y = Math.min(forward.y, -0.15);
      if (forward.lengthSq() === 0) forward.set(0, -0.15, -1);
      forward.normalize();

      // longer forward distance so the spotlight reaches further and the hotspot sits farther away
      const forwardDistance = 22.0;
      const tgtPos = worldPos.clone().add(forward.multiplyScalar(forwardDistance));
      // nudge target so the center of the cone is a bit below the camera eye (aimed at ground)
      tgtPos.y = worldPos.y - 1.45;
      flashlightTarget.position.copy(tgtPos);

      // Make beam more realistic: brighter core, much wider cone, stronger reach and finer falloff
      flashlight.intensity = 12.0;
      flashlight.angle = Math.PI / 6; // much wider cone for broader illumination
      flashlight.penumbra = 0.12;
      flashlight.decay = 2.2;
      flashlight.distance = 240; // extended reach so beam hits floor much further away

      // FNAF-style discrete battery drain (slower): drain one battery unit per 6 seconds while ON.

    // FNAF-style discrete battery drain (slower): drain one battery unit per 6 seconds while ON.
    if (flashlight.visible) {
      const now = clock.getElapsedTime();
      const drainInterval = 6.0; // seconds per battery unit (slower drain)
      if (!flashEnergyLastTick) flashEnergyLastTick = now;
      const elapsedSinceTick = now - flashEnergyLastTick;
      if (elapsedSinceTick >= drainInterval) {
        // consume floor(elapsed / interval) units to be robust to frame drops
        const toConsume = Math.floor(elapsedSinceTick / drainInterval);
        flashEnergy = Math.max(0, flashEnergy - toConsume);
        flashEnergyLastTick = now;

        // update HUD
        if (flashEnergyEl && flashEnergyValueEl && flashEnergyMaxEl) {
          flashEnergyValueEl.textContent = Math.max(0, Math.floor(flashEnergy));
          flashEnergyMaxEl.textContent = FLASH_MAX_ENERGY;
          flashEnergyEl.style.display = 'block';
          if (flashEnergyEl._hideTimeout) clearTimeout(flashEnergyEl._hideTimeout);
          flashEnergyEl._hideTimeout = setTimeout(() => { flashEnergyEl.style.display = 'none'; }, 1800);
        }

        // auto-off when battery depleted
        if (flashEnergy <= 0) {
          flashlight.visible = false;
          if (flashlightIndicatorEl) {
            flashlightIndicatorEl.style.display = 'block';
            flashlightIndicatorEl.classList.add('off');
            if (flashlightStateEl) flashlightStateEl.textContent = 'OFF';
            setTimeout(() => { if (flashlightIndicatorEl) flashlightIndicatorEl.style.display = 'none'; }, 1600);
          }
        }
      }
    } else {
      // If flashlight is off, update the last tick so immediate toggles don't consume unintended charge
      flashEnergyLastTick = clock.getElapsedTime();
    }
  }

  // Flickering green indicator for safe doors + auto-close doors whose timer has expired
  // Safe doors were given per-door cloned materials during creation; animate emissive intensity here.
  for (let di = 0; di < doorStates.length; di++) {
    const d = doorStates[di];

    // Safe doors no longer flash; keep placeholder for compatibility but do not animate materials or glow.
    if (d._isSafeDoor) {
      // intentionally left blank (no per-frame emissive updates)
    }

    // auto-close doors whose timer has expired
    if (d.isOpen && now > d.openUntil) {
      d.isOpen = false;
      // restore appropriate closed materials (respect per-door stored materials)
      if (d._frontClosedMat) d.front.material = d._frontClosedMat;
      else d.front.material = doorClosedMat;
      if (d._backClosedMat) d.back.material = d._backClosedMat;
      else d.back.material = doorClosedMat;

      d.box = new THREE.Box3().setFromObject(d.group);
      // expand box for consistent collision thickness
      d.box.expandByScalar(0.15);

      // play close sound with distance-based volume
      playDoorSoundForDoor(doorCloseSound, d.group);
    }
  }

  // make notebooks bob up/down and face the camera (billboard)
  for (const n of notebookStates) {
    if (!n.mesh.visible) continue;

    const bobSpeed = 1.2;
    const bobAmp = 0.12;
    const tBob = now * bobSpeed;
    const offset = Math.sin(tBob + n.baseY) * bobAmp;
    n.mesh.position.y = n.baseY + offset;

    const pos = n.mesh.position.clone();
    n.mesh.lookAt(new THREE.Vector3(camera.position.x, pos.y, camera.position.z));
  }

  // NEW: make items bob and face camera
  for (const it of itemStates) {
    const mesh = it.mesh;
    const bobSpeed = 1.4;
    const bobAmp = 0.08;
    const tBob = now * bobSpeed;
    const offset = Math.sin(tBob + it.baseY) * bobAmp;
    mesh.position.y = it.baseY + offset;

    const pos = mesh.position.clone();
    mesh.lookAt(new THREE.Vector3(camera.position.x, pos.y, camera.position.z));
  }
  
  // Show UI elements if playing
  if (!isMainMenu && !isGameOver) {
      if (staminaBarEl) staminaBarEl.parentElement.style.display = 'block';
      if (document.getElementById('crosshair')) document.getElementById('crosshair').style.display = 'block';
      // Inventory visibility is managed by initGame/pickup but we ensure it's visible here
      if (inventoryEl && inventoryEl.style.display === 'none') inventoryEl.style.display = 'flex';
  }

  // enemy AI: chase player using grid pathfinding
  // NOTE: the BFS path uses only `grid[y][x]` floor tiles as walkable nodes.
  // Doors are *visual planes between tiles*, not their own grid cells, so
  // the enemy "ignores door tiles" in the sense that it paths from room tile
  // center to corridor tile center and just walks through the door plane in between.
  if (enemyMesh) {
    const playerPos = controls.getObject().position;
    const playerGridX = Math.floor(playerPos.x / TILE + GW / 2);
    const playerGridY = Math.floor(playerPos.z / TILE + GH / 2);

    let enemyGridX = Math.floor(enemyMesh.position.x / TILE + GW / 2);
    let enemyGridY = Math.floor(enemyMesh.position.z / TILE + GH / 2);
    enemyState.gridX = enemyGridX;
    enemyState.gridY = enemyGridY;

    // let doors react when the enemy is close, same as if you opened them
    enemyOpenNearbyDoors();

    // Ensure Baldi cannot remain inside a safe room: if he ends up inside one, teleport him far away,
    // reset his AI to roaming and show him on the minimap for a while.
    (function ensureEnemyNotInSafeRoom() {
      if (!enemyMesh) return;
      // compute enemy grid cell
      const egx = Math.floor(enemyMesh.position.x / TILE + GW / 2);
      const egy = Math.floor(enemyMesh.position.z / TILE + GH / 2);
      const enemyRoom = isPositionInRoom(egx, egy, rooms);
      if (enemyRoom && enemyRoom.safe) {
        // pick a roaming target that's far from current location / safe room
        const farPos = pickRoamingTarget(enemyMesh.position, 25);
        if (farPos) {
          // teleport Baldi to that location — ensure Y is set to enemy height so he is above the floor
          enemyMesh.position.set(farPos.x, ENEMY_HEIGHT / 2, farPos.z);
          enemyState.gridX = Math.floor(farPos.x / TILE + GW/2);
          enemyState.gridY = Math.floor(farPos.z / TILE + GH/2);
          // reset pathing / target so he resumes roaming normally
          enemyMesh.userData.targetPos = null;
          chaserAI.state = AI_STATES.ROAMING;
          chaserAI.heardDoorPos = null;
          chaserAI.investigatingRoomIndex = null;
          chaserAI.isInvestigating = false;
          chaserAI.roamingTarget = pickRoamingTarget(enemyMesh.position, 8) || null;
          chaserAI.roamingTimer = now;
          // force a path recalculation
          enemyState.lastPathUpdate = 0;
          // show Baldi on the minimap for a long time so player sees he was teleported
          showEnemyOnMinimapUntil = now + 300.0;
        }
      }
    })();

    if (enemyState.pushTime > 0 && enemyState.pushDir) {
      // being pushed by a soda splash: move smoothly and pause pathfinding
      const dirToPush = enemyState.pushDir.clone();
      dirToPush.y = 0;
      if (dirToPush.lengthSq() > 0) {
        dirToPush.normalize();
        const moveDist = enemyState.pushSpeed * dt;

        const startPos = enemyMesh.position.clone();

        // try full push first
        const proposed = enemyMesh.position.clone().addScaledVector(dirToPush, moveDist);
        if (!enemyCollides(proposed)) {
          enemyMesh.position.copy(proposed);
        } else {
          // axis-separated sliding so it can slide through walls while being pushed
          const stepX = new THREE.Vector3(dirToPush.x, 0, 0).multiplyScalar(moveDist);
          const stepZ = new THREE.Vector3(0, 0, dirToPush.z).multiplyScalar(moveDist);

          const posX = enemyMesh.position.clone().add(stepX);
          if (!enemyCollides(posX)) {
            enemyMesh.position.copy(posX);
          }

          const posZ = enemyMesh.position.clone().add(stepZ);
          if (!enemyCollides(posZ)) {
            enemyMesh.position.copy(posZ);
          }
        }

        const movedDist = enemyMesh.position.distanceTo(startPos);

        // check if attached splash still exists in active list
        if (enemyState.pushAttachedSplash) {
          if (!activeSplashes.includes(enemyState.pushAttachedSplash)) {
            // splash was removed (hit a wall), stop push immediately
            enemyState.pushTime = 0;
            enemyState.pushDir = null;
            enemyState.pushAttachedSplash = null;
          } else if (movedDist < 0.001) {
            // if attached to a splash, stop pushing once we effectively collide with a wall
            // bounce back slightly when hitting wall
            const bounceBack = dirToPush.clone().multiplyScalar(-0.3);
            const bouncePos = enemyMesh.position.clone().add(bounceBack);
            if (!enemyCollides(bouncePos)) {
              enemyMesh.position.copy(bouncePos);
            }

            enemyState.pushTime = 0;
            enemyState.pushDir = null;

            const s = enemyState.pushAttachedSplash;
            const idx = activeSplashes.indexOf(s);
            if (idx !== -1) {
              splashGroup.remove(s.mesh);
              activeSplashes.splice(idx, 1);
            }
            enemyState.pushAttachedSplash = null;
          }
        } else {
          // old timed push behaviour if no visual splash attached
          enemyState.pushTime -= dt;
          if (enemyState.pushTime <= 0) {
            enemyState.pushTime = 0;
            enemyState.pushDir = null;
          }
        }
      }
    } else {
      // NEW: AI state machine logic
      const canSeePlayer = chaserCanSeePlayer();

            // Show/hide the big RUN overlay when Baldi has direct sight and is in FOUND state.
      // We'll treat "alert" as FOUND && canSeePlayer.
      const isChasingAlert = (chaserAI.state === AI_STATES.FOUND && canSeePlayer);
      if (runOverlayEl) {
        if (isChasingAlert) {
          runOverlayEl.style.display = 'block';
          runOverlayEl.setAttribute('aria-hidden', 'false');
        } else {
          runOverlayEl.style.display = 'none';
          runOverlayEl.setAttribute('aria-hidden', 'true');
        }
      }

      // START/STOP Baldi scream and apply a subtle chase shake when actively chasing (isChasingAlert)
      try {
        // small camera/world/minimap shake applied while Baldi is actively chasing the player
        const chaseShakeIntensity = isChasingAlert ? 0.015 : 0.0; // radians for tiny rotation jitter

        // compute distance-based volume attenuation for Baldi scream
        if (enemyMesh) {
          const dx = enemyMesh.position.x - playerPos.x;
          const dz = enemyMesh.position.z - playerPos.z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          const maxCells = 18;
          const maxDist = TILE * maxCells;

          // linear falloff clamped 0..1, stronger near the source
          let vol = 1 - Math.min(1, dist / maxDist);
          // apply slight non-linear curve for perceptual drop-off
          vol = Math.pow(vol, 0.9);
          vol = Math.max(0, Math.min(1, vol));

          try {
            // Always set the target volume based on distance
            baldiScreamSound.volume = vol;
            // If scream is not playing, start it when the volume is meaningful
            if (baldiScreamSound.paused && vol > 0.02) {
              baldiScreamSound.currentTime = 0;
              baldiScreamSound.play().catch(()=>{});
            }
            // If scream is playing but volume dropped to near-silent, stop it only when it's truly inaudible.
            if (!baldiScreamSound.paused && vol <= 0.02) {
              // give a tiny fade/stop guard: ensure it's quiet before stopping
              try {
                baldiScreamSound.pause();
                baldiScreamSound.currentTime = 0;
              } catch (e) {}
            }
          } catch (e) {
            // ignore playback errors
          }

          // While the computed scream volume is above the quiet threshold, keep chase visual/audio effects active.
          const keepChaseEffects = vol > 0.02;

          if (keepChaseEffects) {
            // apply a tiny random rotation jitter to nearby world groups for the visual shake
            [floorGroup, roofGroup, wallGroup, doorGroup].forEach(group => {
              group.children.forEach(mesh => {
                if (mesh.userData && mesh.userData.baseRotation) {
                  mesh.rotation.x = mesh.userData.baseRotation.x + (Math.random() - 0.5) * chaseShakeIntensity;
                  mesh.rotation.y = mesh.userData.baseRotation.y + (Math.random() - 0.5) * chaseShakeIntensity;
                  mesh.rotation.z = mesh.userData.baseRotation.z + (Math.random() - 0.5) * chaseShakeIntensity;
                }
              });
            });

            // jitter minimap slightly for extra feedback
            if (minimap) {
              const mx = (Math.random() - 0.5) * 4; // px
              const my = (Math.random() - 0.5) * 4;
              minimap.style.transform = `translate(${mx}px, ${my}px)`;
            }

            // small camera shake applied by nudging camera.userData._appliedBobY a hair (visual only)
            camera.userData._appliedBobY = (camera.userData._appliedBobY || 0) + (Math.random() - 0.5) * 0.002;

            // ensure RUN overlay reflects the "active audible chase" state
            if (runOverlayEl) {
              runOverlayEl.style.display = 'block';
              runOverlayEl.setAttribute('aria-hidden', 'false');
            }
          } else {
            // If scream is essentially inaudible, clear chase visual cues and stop audio (already handled above)
            if (minimap) minimap.style.transform = '';
            if (runOverlayEl) {
              runOverlayEl.style.display = 'none';
              runOverlayEl.setAttribute('aria-hidden', 'true');
            }
          }
        } else {
          // No enemy => ensure scream stopped and visuals reset
          try {
            if (!baldiScreamSound.paused) {
              baldiScreamSound.pause();
              baldiScreamSound.currentTime = 0;
            }
          } catch (e) {}
          if (minimap) minimap.style.transform = '';
          if (runOverlayEl) {
            runOverlayEl.style.display = 'none';
            runOverlayEl.setAttribute('aria-hidden', 'true');
          }
        }

        // FIELD OF VIEW ADJUSTMENT: widen FOV smoothly while actively chased, restore when safe
        // target FOV values
        const NORMAL_FOV = 75;
        const CHASE_FOV = 95;
        // Determine if we consider the player "being chased" for FOV purposes:
        // use isChasingAlert (found + direct sight) OR chaserAI.state === ANGRY
        const isBeingChasedForFov = isChasingAlert || chaserAI.state === AI_STATES.ANGRY || chaserAI.state === AI_STATES.FOUND;
        const targetFov = isBeingChasedForFov ? CHASE_FOV : NORMAL_FOV;
        // smoothly lerp FOV (faster = 6.0)
        const lerpSpeed = 6.0;
        camera.fov += (targetFov - camera.fov) * Math.min(1, lerpSpeed * dt);
        camera.updateProjectionMatrix();

      } catch (err) {
        // ignore any chase-audio/visual errors
      }

      // State transitions based on vision and mode
      if (chaserAI.state === AI_STATES.ROAMING) {
        if (canSeePlayer) {
          chaserAI.state = AI_STATES.FOUND;
          chaserAI.lastSeenPlayerPos = playerPos.clone();
        } else {
          // Continue roaming
          if (!chaserAI.roamingTarget || enemyMesh.position.distanceTo(chaserAI.roamingTarget) < 1.0) {
            chaserAI.roamingTarget = pickRoamingTarget();
            chaserAI.roamingTimer = now;
          }
          // Change target every 8-12 seconds
          if (now - chaserAI.roamingTimer > 8 + rng() * 4) { // Changed Math.random to rng
            chaserAI.roamingTarget = pickRoamingTarget();
            chaserAI.roamingTimer = now;
          }
        }
      } else if (chaserAI.state === AI_STATES.HEARD) {
        if (canSeePlayer) {
          chaserAI.state = AI_STATES.FOUND;
          chaserAI.lastSeenPlayerPos = playerPos.clone();
          chaserAI.isInvestigating = false;
        } else if (chaserAI.heardDoorPos) {
          // Check if reached the target (door or room center)
          if (enemyMesh.position.distanceTo(chaserAI.heardDoorPos) < 1.5) {
            
            // If just reached the door and we know which room it belongs to, go inside
            if (!chaserAI.isInvestigating && chaserAI.investigatingRoomIndex !== null && chaserAI.investigatingRoomIndex !== -1) {
              chaserAI.isInvestigating = true;
              const r = rooms[chaserAI.investigatingRoomIndex];
              // Set target to room center
              const cx = (r.x + r.w / 2 - GW / 2) * TILE;
              const cz = (r.y + r.h / 2 - GH / 2) * TILE;
              chaserAI.heardDoorPos = new THREE.Vector3(cx, wallHeight / 2, cz);
              enemyState.lastPathUpdate = 0; // force immediate repath
            } else {
              // Reached room center (or door if no room info), return to roaming
              chaserAI.state = AI_STATES.ROAMING;
              chaserAI.heardDoorPos = null;
              chaserAI.investigatingRoomIndex = null;
              chaserAI.isInvestigating = false;
              chaserAI.roamingTarget = pickRoamingTarget();
              chaserAI.roamingTimer = now;
            }
          }
        }
      } else if (chaserAI.state === AI_STATES.FOUND) {
        if (canSeePlayer) {
          // Keep chasing
          chaserAI.lastSeenPlayerPos = playerPos.clone();
        } else {
          // Lost sight, go to last seen position (investigate)
          chaserAI.state = AI_STATES.HEARD;
          chaserAI.heardDoorPos = chaserAI.lastSeenPlayerPos ? chaserAI.lastSeenPlayerPos.clone() : null;
          chaserAI.investigatingRoomIndex = null;
          chaserAI.isInvestigating = false;
          // Force path update
          enemyState.lastPathUpdate = 0;
        }
      }
      // ANGRY mode: always chase player directly (handled below)

      // Determine target based on state
      let goalGridX, goalGridY;

      if (chaserAI.state === AI_STATES.ANGRY || chaserAI.state === AI_STATES.FOUND) {
        // Chase player directly
        goalGridX = playerGridX;
        goalGridY = playerGridY;
      } else if (chaserAI.state === AI_STATES.HEARD && chaserAI.heardDoorPos) {
        // Go to heard door position
        goalGridX = Math.floor(chaserAI.heardDoorPos.x / TILE + GW / 2);
        goalGridY = Math.floor(chaserAI.heardDoorPos.z / TILE + GH / 2);
      } else if (chaserAI.state === AI_STATES.ROAMING && chaserAI.roamingTarget) {
        // Go to roaming target
        goalGridX = Math.floor(chaserAI.roamingTarget.x / TILE + GW / 2);
        goalGridY = Math.floor(chaserAI.roamingTarget.z / TILE + GH / 2);
      } else {
        // Fallback: pick new roaming target
        chaserAI.roamingTarget = pickRoamingTarget();
        if (chaserAI.roamingTarget) {
          goalGridX = Math.floor(chaserAI.roamingTarget.x / TILE + GW / 2);
          goalGridY = Math.floor(chaserAI.roamingTarget.z / TILE + GH / 2);
        } else {
          goalGridX = playerGridX;
          goalGridY = playerGridY;
        }
      }

      // not currently being pushed: normal pathfinding and chase movement
      enemyState.pushTime = 0;
      enemyState.pushDir = null;

      // Logic to unlock from grid:
      // If we see the player in FOUND/ANGRY, run directly to him.
      // If we are HEARD and have no path (reached cell), run directly to door pos (not cell center).
      // If we are FOUND and reached the cell of last seen, run directly to last seen pos.

      const isChasing = (chaserAI.state === AI_STATES.ANGRY || chaserAI.state === AI_STATES.FOUND) && canSeePlayer;
      const sameCellAsPlayer = (enemyGridX === playerGridX && enemyGridY === playerGridY);
      
      // Only chase directly if strictly inside the same cell as the player.
      // Otherwise, stay on grid pathfinding to cell centers.
      const isDirectChase = isChasing && sameCellAsPlayer;
      
      const distToTarget = enemyMesh.userData.targetPos ? enemyMesh.position.distanceTo(enemyMesh.userData.targetPos) : Infinity;
      
      // Update target condition:
      // 1. Direct chase (update every frame/frequently for smoothness)
      // 2. Interval passed
      // 3. Close to current target node
      if (isDirectChase || now - enemyState.lastPathUpdate > enemyPathUpdateInterval || distToTarget < 0.5) {
        enemyState.lastPathUpdate = now;
        enemyState.targetGridX = goalGridX;
        enemyState.targetGridY = goalGridY;

        if (isDirectChase) {
          // Direct line to player
          enemyMesh.userData.targetPos = playerPos.clone();
          enemyMesh.userData.targetPos.y = enemyMesh.position.y;
        } else {
          // Grid pathfinding
          const nextStep = findNextStep(enemyGridX, enemyGridY, goalGridX, goalGridY, grid, GW, GH, blockedPathSet, rooms);
          
          if (nextStep) {
            // Move to center of next grid cell
            const targetWorldX = (nextStep.x - GW / 2 + 0.5) * TILE;
            const targetWorldZ = (nextStep.y - GH / 2 + 0.5) * TILE;
            enemyMesh.userData.targetPos = new THREE.Vector3(
              targetWorldX,
              enemyMesh.position.y,
              targetWorldZ
            );
          } else {
            // Reached goal cell (or no path), refine target to exact point of interest
            if (chaserAI.state === AI_STATES.HEARD && chaserAI.heardDoorPos) {
              enemyMesh.userData.targetPos = chaserAI.heardDoorPos.clone();
              enemyMesh.userData.targetPos.y = enemyMesh.position.y;
            } else if (chaserAI.state === AI_STATES.FOUND && chaserAI.lastSeenPlayerPos) {
              enemyMesh.userData.targetPos = chaserAI.lastSeenPlayerPos.clone();
              enemyMesh.userData.targetPos.y = enemyMesh.position.y;
            } else {
              // Standard grid center fallback (Roaming or generic)
              const targetWorldX = (goalGridX - GW / 2 + 0.5) * TILE;
              const targetWorldZ = (goalGridY - GH / 2 + 0.5) * TILE;
              enemyMesh.userData.targetPos = new THREE.Vector3(
                targetWorldX,
                enemyMesh.position.y,
                targetWorldZ
              );
            }
          }
        }
      }

      const targetPos = enemyMesh.userData.targetPos;
      if (targetPos) {
        const dirToTarget = targetPos.clone().sub(enemyMesh.position);
        dirToTarget.y = 0;
        const dist = dirToTarget.length();
        if (dist > 0.001) {
          dirToTarget.normalize();
          
          const settings = diffSettings[currentDifficulty];
          const base = baseEnemySpeed * settings.baseSpeedMult;
          let currentSpeed = base + (notebooksCollected * settings.speedInc) + darkModeSpeedBonus;

          // If Baldi currently has direct sight and is in FOUND state, make him run faster.
          // We consider the same "alert" condition as used for the overlay.
          const isChasingAlert = (chaserAI.state === AI_STATES.FOUND && chaserCanSeePlayer());
          if (isChasingAlert) {
            currentSpeed *= 1.9; // ~90% faster when he spots you
          }

          const moveDist = Math.min(dist, currentSpeed * dt);

          // try full move first
          const proposed = enemyMesh.position.clone().addScaledVector(dirToTarget, moveDist);
          if (!enemyCollides(proposed)) {
            enemyMesh.position.copy(proposed);
          } else {
            // axis-separated sliding like the player so it can slip through doorways
            const stepX = new THREE.Vector3(dirToTarget.x, 0, 0).multiplyScalar(moveDist);
            const stepZ = new THREE.Vector3(0, 0, dirToTarget.z).multiplyScalar(moveDist);

            const posX = enemyMesh.position.clone().add(stepX);
            if (!enemyCollides(posX)) {
              enemyMesh.position.copy(posX);
            }

            const posZ = enemyMesh.position.clone().add(stepZ);
            if (!enemyCollides(posZ)) {
              enemyMesh.position.copy(posZ);
            }
          }
        }
      }
    }

    // billboard towards camera
    enemyMesh.lookAt(new THREE.Vector3(camera.position.x, enemyMesh.position.y, camera.position.z));

    // update chase music volume based on proximity
    updateChaseMusic(controls.getObject().position, enemyMesh.position);

    // detect when enemy actually touches the player (no message or alert now)
    const toPlayer = new THREE.Vector3().subVectors(playerPos, enemyMesh.position);
    toPlayer.y = 0;
    const touchDist = 0.7;
    
    // NEW: Strict catch check to prevent catching through walls
    let validCatch = false;
    const distSq = toPlayer.lengthSq();
    if (distSq <= touchDist * touchDist) {
      const dist = Math.sqrt(distSq);
      // If very close, assume valid catch (clipping); otherwise raycast for walls
      if (dist < 0.1) {
        validCatch = true;
      } else {
        const catchRay = new THREE.Raycaster(enemyMesh.position, toPlayer.clone().normalize(), 0, dist);
        const obstacles = [...colliders];
        doorStates.forEach(d => { if(d.box) obstacles.push(d.group); });
        
        // Only catch if there is a clear line of sight (no walls/doors in between)
        if (catchRay.intersectObjects(obstacles, true).length === 0) {
          validCatch = true;
        }
      }
    }

    if (validCatch) {
      if (!debugNoCatch && !hasResetOnCatch) {
        hasResetOnCatch = true;
        isGameOver = true;
        isJumpScare = true;

        // lock controls so player can't move or look
        controls.unlock();
        controls.enabled = false;

        // stop/mute other ambience so the scream is dominant
        try {
          humSound.pause();
        } catch (e) {}
        try {
          chaseMusic.pause();
        } catch (e) {}
        // Stop the looping Baldi scream immediately for the jumpscare
        try {
          if (!baldiScreamSound.paused) {
            baldiScreamSound.pause();
            baldiScreamSound.currentTime = 0;
          }
        } catch (e) {}

        // aim camera at top of billboard (face area), from a bit back so it's fully visible
        const faceTarget = new THREE.Vector3(
          enemyMesh.position.x,
          enemyMesh.position.y + ENEMY_HEIGHT * 0.2, // look slightly above center
          enemyMesh.position.z
        );
        const backDir = new THREE.Vector3().subVectors(controls.getObject().position, enemyMesh.position);
        backDir.y = 0;
        if (backDir.lengthSq() === 0) {
          backDir.set(0, 0, 1);
        }
        // bring camera much closer to the billboard
        backDir.normalize().multiplyScalar(0.4);
        const newPos = new THREE.Vector3().addVectors(enemyMesh.position, backDir);
        // raise camera relative to the enemy's billboard, but not too high
        controls.getObject().position.set(newPos.x, enemyMesh.position.y + ENEMY_HEIGHT * 0.5, newPos.z);
        camera.lookAt(faceTarget);

        // start ramped shake timing
        jumpShakeStartTime = clock.getElapsedTime();

        // play jumpscare scream
        try {
          if (isLoudnessEnabled) {
            catchBuzzerSound.currentTime = 0;
            catchBuzzerSound.play();
          } else {
            // Replaces loud scream with bbbbb.wav
            postJumpscareSound.currentTime = 0;
            postJumpscareSound.play();
          }
        } catch (e) {
          // ignore playback errors
        }

        // after the visible jumpscare, start blackout + post-jumpscare sound
        setTimeout(() => {
          startPostJumpscareSequence();
        }, 2000);
      }
    }
  } else {
    // if no enemy, ensure chase music is stopped
    updateChaseMusic(controls.getObject().position, controls.getObject().position);
  }

  // PRINCIPAL AI update (non-lethal roaming and chase when sees a SPRINTING player)
  if (principalState && principalState.active && principalMesh) {
    // simple bob & facing
    principalMesh.lookAt(new THREE.Vector3(camera.position.x, principalMesh.position.y, camera.position.z));

    const now = clock.getElapsedTime();
    const curGX = Math.floor(principalMesh.position.x / TILE + GW/2);
    const curGY = Math.floor(principalMesh.position.z / TILE + GH/2);

    // update roaming target occasionally
    if (!principalState.roamingTarget || principalMesh.position.distanceTo(principalState.roamingTarget) < 1.0 || now - principalState.lastPathUpdate > 12) {
      principalState.roamingTarget = pickRoamingTarget(principalMesh.position, 6);
      principalState.lastPathUpdate = now;
    }

    const playerIsSprinting = move.sprint && (move.fwd || move.back || move.left || move.right);
    const canSee = principalCanSeePlayer();

    // Start chase only if principal sees the player AND the player is sprinting
    if (canSee && playerIsSprinting) {
      principalState.state = 'CHASING';
      principalState.chaseUntil = now + 6.0; // chase for at least a few seconds
    } else {
      // if chase timer expired, return to roaming
      if (principalState.state === 'CHASING' && now > principalState.chaseUntil) {
        principalState.state = 'ROAMING';
      }
    }

    // Decide goal
    let goalPos = null;
    if (principalState.state === 'CHASING') {
      // direct pursuit (move towards player position)
      goalPos = controls.getObject().position.clone();
      goalPos.y = principalMesh.position.y;
    } else {
      // roaming target
      goalPos = principalState.roamingTarget;
    }

    // Pathfinding-based movement: use grid BFS step (like Baldi) so Principal navigates corridors robustly.
    if (goalPos) {
      // compute principal current & goal grid cells
      const curGX = Math.floor(principalMesh.position.x / TILE + GW/2);
      const curGY = Math.floor(principalMesh.position.z / TILE + GH/2);
      const goalGX = Math.floor(goalPos.x / TILE + GW/2);
      const goalGY = Math.floor(goalPos.z / TILE + GH/2);

      // Try to get the next grid step toward the goal using the shared pathfinder
      const next = findNextStep(curGX, curGY, goalGX, goalGY, grid, GW, GH, blockedPathSet, rooms);

      // If there is a next step, set a small world-space target to move toward
      if (next) {
        principalState.lastPathUpdate = now;
        principalMesh.userData.targetPos = new THREE.Vector3(
          (next.x - GW/2 + 0.5) * TILE,
          principalMesh.position.y,
          (next.y - GH/2 + 0.5) * TILE
        );
      } else {
        // fallback: use the exact goal position (e.g., when inside same cell)
        principalMesh.userData.targetPos = goalPos.clone();
        principalMesh.userData.targetPos.y = principalMesh.position.y;
      }

      // move toward the targetPos if any
      const target = principalMesh.userData.targetPos;
      if (target) {
        const dir = target.clone().sub(principalMesh.position);
        dir.y = 0;
        const dist = dir.length();
        if (dist > 0.05) {
          dir.normalize();
          const speed = principalState.state === 'CHASING' ? 4.8 : 2.0;
          const move = dir.multiplyScalar(speed * Math.min(0.05, delta));
          const proposed = principalMesh.position.clone().add(move);

          // collision test: reuse same approach as enemy/principal before
          const testBox = new THREE.Box3(
            new THREE.Vector3(proposed.x - 0.18, 0.0, proposed.z - 0.18),
            new THREE.Vector3(proposed.x + 0.18, wallHeight, proposed.z + 0.18)
          );
          let hit = false;
          for (const cb of colliderBoxes) {
            if (cb.intersectsBox(testBox)) { hit = true; break; }
          }
          if (!hit) {
            principalMesh.position.copy(proposed);
          } else {
            // try axis-separated sliding
            const tryX = principalMesh.position.clone().addScaledVector(new THREE.Vector3(move.x,0,0), 1.0);
            const tryZ = principalMesh.position.clone().addScaledVector(new THREE.Vector3(0,0,move.z), 1.0);
            const boxX = new THREE.Box3(new THREE.Vector3(tryX.x - 0.18, 0, tryX.z - 0.18), new THREE.Vector3(tryX.x + 0.18, wallHeight, tryX.z + 0.18));
            const boxZ = new THREE.Box3(new THREE.Vector3(tryZ.x - 0.18, 0, tryZ.z - 0.18), new THREE.Vector3(tryZ.x + 0.18, wallHeight, tryZ.z + 0.18));
            if (!colliderBoxes.some(cb=>cb.intersectsBox(boxX))) { principalMesh.position.copy(tryX); }
            else if (!colliderBoxes.some(cb=>cb.intersectsBox(boxZ))) { principalMesh.position.copy(tryZ); }
          }
        }
      }
    }

    // If principal intersects player, perform catch/teleport (but do NOT kill)
    const playerPos = controls.getObject().position;
    const dx = principalMesh.position.x - playerPos.x;
    const dz = principalMesh.position.z - playerPos.z;
    if (dx*dx + dz*dz < 0.6 * 0.6) {
      // only trigger catch if principal is currently chasing (saw a sprint)
      if (principalState.state === 'CHASING') {
        principalCatchPlayer();
      }
    }
  }

  // Principal trap enforcement: prevent player leaving trapped room while active
  if (principalTrap.active) {
    const now = clock.getElapsedTime();
    const txtEl = document.getElementById('principalTimerText');
    const wrapper = document.getElementById('principalTimer');
    if (now >= principalTrap.expiresAt) {
      // release trap
      principalTrap.active = false;
      principalTrap.roomIndex = null;
      if (wrapper) wrapper.style.display = 'none';
    } else {
      // update countdown UI
      if (txtEl) {
        txtEl.textContent = Math.ceil(principalTrap.expiresAt - now).toString();
      }
      // ensure player remains inside that room (teleport back if tries to exit)
      const p = controls.getObject().position;
      const pgx = Math.floor((p.x / TILE) + GW/2);
      const pgy = Math.floor((p.z / TILE) + GH/2);
      const roomIdx = principalTrap.roomIndex;
      if (roomIdx !== null && rooms[roomIdx]) {
        const r = rooms[roomIdx];
        if (!(pgx >= r.x && pgx < r.x + r.w && pgy >= r.y && pgy < r.y + r.h)) {
          // Teleport back to room center
          const centerGX = r.x + r.w / 2;
          const centerGY = r.y + r.h / 2;
          const cx = (centerGX - GW/2) * TILE;
          const cz = (centerGY - GH/2) * TILE;
          controls.getObject().position.set(cx, 1.6, cz);
        }
      }
    }
  }

  // SWEEP AI LOGIC
  if (sweepMesh && sweepAI.active) {
    // Billboard logic: explicitly look at camera (rotation Y)
    sweepMesh.lookAt(new THREE.Vector3(camera.position.x, sweepMesh.position.y, camera.position.z));
    
    // Manage Audio
    if (sweepAI.state !== 'IDLE') {
      if (sweepSound.paused) { try { sweepSound.play(); } catch(e){} }
      const d = sweepMesh.position.distanceTo(controls.getObject().position);
      const vol = Math.max(0, 1 - d / 30);
      sweepSound.volume = vol;
    } else {
      sweepSound.volume = 0;
    }

    if (sweepAI.state === 'IDLE') {
      if (now >= sweepAI.nextSweepTime) {
        startSweepRun();
      }
    } else {
      // Logic Update
      if (now - sweepAI.lastPathUpdate > 0.25) {
        sweepAI.lastPathUpdate = now;
        
        let goalX = sweepAI.targetGridX;
        let goalY = sweepAI.targetGridY;
        
        // State transitions
        if (sweepAI.state === 'ROAMING') {
          sweepAI.sweepDuration += (now - (sweepAI.lastCheck || now));
          sweepAI.lastCheck = now;
          
          // Increased roam time to 60s
          if (sweepAI.sweepDuration > 60) {
            sweepAI.state = 'RETURNING';
            sweepAI.targetGridX = sweepAI.baseGridX;
            sweepAI.targetGridY = sweepAI.baseGridY;
          } else {
            // Check if reached current target
            const curGX = Math.floor(sweepMesh.position.x / TILE + GW/2);
            const curGY = Math.floor(sweepMesh.position.z / TILE + GH/2);
            if (Math.abs(curGX - goalX) <= 1 && Math.abs(curGY - goalY) <= 1) {
              // Pick a new target reasonably far away to keep him roaming broadly
              const t = pickRoamingTarget(sweepMesh.position, 25);
              if (t) {
                sweepAI.targetGridX = Math.floor(t.x / TILE + GW/2);
                sweepAI.targetGridY = Math.floor(t.z / TILE + GH/2);
              }
            }
          }
        } else if (sweepAI.state === 'RETURNING') {
           const curGX = Math.floor(sweepMesh.position.x / TILE + GW/2);
           const curGY = Math.floor(sweepMesh.position.z / TILE + GH/2);
           if (curGX === sweepAI.baseGridX && curGY === sweepAI.baseGridY) {
             sweepAI.state = 'IDLE';
             sweepAI.nextSweepTime = now + 120; // Schedule next run in 2 mins
             console.log("Sweep returned. Next sweep at:", sweepAI.nextSweepTime);
           }
        }
        
        // Pathfinding
        goalX = sweepAI.targetGridX;
        goalY = sweepAI.targetGridY;
        const curGX = Math.floor(sweepMesh.position.x / TILE + GW/2);
        const curGY = Math.floor(sweepMesh.position.z / TILE + GH/2);
        
        const next = findNextStep(curGX, curGY, goalX, goalY, grid, GW, GH, blockedPathSet);
        if (next) {
          sweepMesh.userData.targetPos = new THREE.Vector3((next.x - GW/2 + 0.5)*TILE, wallHeight/2, (next.y - GH/2 + 0.5)*TILE);
        } else {
          // Direct fallback
          sweepMesh.userData.targetPos = new THREE.Vector3((goalX - GW/2 + 0.5)*TILE, wallHeight/2, (goalY - GH/2 + 0.5)*TILE);
        }
      }
      
      // Movement
      if (sweepMesh.userData.targetPos) {
        const dir = sweepMesh.userData.targetPos.clone().sub(sweepMesh.position);
        dir.y = 0;
        const dist = dir.length();
        if (dist > 0.1) {
          dir.normalize();
          const speed = 11.0; 
          const move = dir.multiplyScalar(speed * dt);
          sweepMesh.position.add(move);
          
          // Push Player
          if (sweepMesh.position.distanceTo(controls.getObject().position) < 1.5) {
             // Check immunity (Old Boots)
             const immune = (now < sweepImmunityUntil);
             
             if (!immune) {
               const pushVec = move.clone().multiplyScalar(1.2);
               const curPos = controls.getObject().position;
               const nextPos = curPos.clone().add(pushVec);
               
               // Check collisions to prevent being pushed into walls or out of map
               if (!collides(nextPos)) {
                 controls.getObject().position.copy(nextPos);
               } else {
                 // Try sliding along X
                 const slideX = curPos.clone(); slideX.x += pushVec.x;
                 if (!collides(slideX)) {
                   controls.getObject().position.copy(slideX);
                 } else {
                   // Try sliding along Z
                   const slideZ = curPos.clone(); slideZ.z += pushVec.z;
                   if (!collides(slideZ)) controls.getObject().position.copy(slideZ);
                 }
               }
             }
          }
          // Push Enemy
          if (enemyMesh && sweepMesh.position.distanceTo(enemyMesh.position) < 1.5) {
             const pushVec = move.clone().multiplyScalar(1.2);
             const curPos = enemyMesh.position;
             const nextPos = curPos.clone().add(pushVec);
             
             if (!enemyCollides(nextPos)) {
                enemyMesh.position.copy(nextPos);
             } else {
                // Try sliding along X
                const slideX = curPos.clone(); slideX.x += pushVec.x;
                if (!enemyCollides(slideX)) {
                  enemyMesh.position.copy(slideX);
                } else {
                  // Try sliding along Z
                  const slideZ = curPos.clone(); slideZ.z += pushVec.z;
                  if (!enemyCollides(slideZ)) enemyMesh.position.copy(slideZ);
                }
             }
          }
        }
      }
    }
  }

  // NEW: update active splash projectiles
  if (activeSplashes.length) {
    const enemyPos = enemyMesh ? enemyMesh.position : null;
    for (let i = activeSplashes.length - 1; i >= 0; i--) {
      const s = activeSplashes[i];

      // decrement lifetime first
      s.life -= dt;
      if (s.life <= 0) {
        splashGroup.remove(s.mesh);
        activeSplashes.splice(i, 1);
        // if this splash is currently pushing the enemy, stop the push
        if (enemyState.pushAttachedSplash === s) {
          enemyState.pushTime = 0;
          enemyState.pushDir = null;
          enemyState.pushAttachedSplash = null;
        }
        continue;
      }

      // if splash is attached to the enemy, keep it visually pushing in front of him
      if (s.attachedToEnemy && enemyPos && enemyState.pushDir) {
        const attachOffset = 0.7;
        const dir = enemyState.pushDir.clone();
        dir.y = 0;
        if (dir.lengthSq() === 0) dir.set(0, 0, 1);
        dir.normalize();
        const pos = enemyPos.clone().addScaledVector(dir, attachOffset);
        s.mesh.position.set(pos.x, wallHeight / 2, pos.z);

        // do not move or kill attached splashes here
        continue;
      }

      // compute proposed next position
      const moveVec = s.dir.clone().multiplyScalar(s.speed * dt);
      const nextPos = s.mesh.position.clone().add(moveVec);

      // check if out of bounds first (outside the map grid)
      const nextGridX = Math.floor(nextPos.x / TILE + GW / 2);
      const nextGridY = Math.floor(nextPos.z / TILE + GH / 2);
      const outOfBounds = nextGridX < 0 || nextGridX >= GW || nextGridY < 0 || nextGridY >= GH;

      // build a small collision box for the splash at its next position
      const splashRadius = 0.35;
      const splashBox = new THREE.Box3(
        new THREE.Vector3(nextPos.x - splashRadius, 0.0, nextPos.z - splashRadius),
        new THREE.Vector3(nextPos.x + splashRadius, wallHeight, nextPos.z + splashRadius)
      );

      let hitWall = outOfBounds;

      // collide with static wall colliders
      if (!hitWall) {
        for (const cb of colliderBoxes) {
          if (cb.intersectsBox(splashBox)) {
            hitWall = true;
            break;
          }
        }
      }

      // also collide with any closed doors (those with an active bounding box)
      if (!hitWall) {
        for (const d of doorStates) {
          if (!d.box) continue;
          if (d.box.intersectsBox(splashBox)) {
            hitWall = true;
            break;
          }
        }
      }

      // if splash would hit a wall/door or go out of bounds, remove it immediately
      if (hitWall) {
        splashGroup.remove(s.mesh);
        activeSplashes.splice(i, 1);
        // if this splash is currently pushing the enemy, stop the push
        if (enemyState.pushAttachedSplash === s) {
          enemyState.pushTime = 0;
          enemyState.pushDir = null;
          enemyState.pushAttachedSplash = null;
        }
        continue;
      }
 
      // otherwise move forward
      s.mesh.position.copy(nextPos);

      // push enemy smoothly if it intersects splash
      if (enemyPos) {
        const dx = enemyPos.x - s.mesh.position.x;
        const dz = enemyPos.z - s.mesh.position.z;
        const distSq = dx*dx + dz*dz;
        const pushRadius = 1.2;
        if (distSq < pushRadius * pushRadius) {
          // start a push in the splash direction and pause pathfinding
          enemyState.pushDir = s.dir.clone();
          enemyState.pushTime = 0.5; // initial non-zero to mark active
          enemyState.pushSpeed = TILE * 2.5; // push speed in world units/sec (reduced from 5.0)

          // attach this splash visually to the enemy so it looks like it's pushing
          s.attachedToEnemy = true;
          enemyState.pushAttachedSplash = s;

          // don't remove the splash here; it will persist until the enemy hits a wall
          continue;
        }
      }
    }
  }

  // movement
  const baseSpeed = 3.9;
  
  // NEW: Stamina Logic
  // Reduce stamina drain based on notebooks collected (approx 6% less drain per notebook)
  const settings = diffSettings[currentDifficulty];
  const drainReduction = Math.min(0.75, notebooksCollected * settings.staminaNotebookFactor);
  const staminaDrainRate = 12.5 * (1.0 - drainReduction); 
  const staminaRegenRate = 18.0; // slightly faster regen when standing still
  const isMoving = move.fwd || move.back || move.left || move.right;
  const isSpeedBoostActive = now < speedBoostUntil;

  // Infinite stamina during purple chocolate boost
  if (isSpeedBoostActive) {
    currentStamina = maxStamina;
  } else {
    // Drain if sprinting and moving
    if (move.sprint && isMoving && currentStamina > 0) {
      currentStamina -= staminaDrainRate * dt;
      if (currentStamina < 0) currentStamina = 0;
    } 
    // Regen while walking (moving without sprint) at 50% of standing-still rate
    else if (isMoving && !move.sprint && currentStamina < maxStamina) {
      currentStamina += (staminaRegenRate * 0.5) * dt;
      if (currentStamina > maxStamina) currentStamina = maxStamina;
    }
    // Regen fastest when standing still
    else if (!isMoving && currentStamina < maxStamina) {
      currentStamina += staminaRegenRate * dt;
      if (currentStamina > maxStamina) currentStamina = maxStamina;
    }
  }

  // Update stamina bar width
  if (staminaBarEl) {
    staminaBarEl.style.width = `${(currentStamina / maxStamina) * 100}%`;
  }

  // Disable sprint if no stamina (and not boosted)
  const canSprint = isSpeedBoostActive || currentStamina > 0;
  // sprint is now controlled only by the player's sprint input and stamina (no auto-run from runLock)
  const effectiveSprint = (move.sprint && canSprint);

  const sprintMultiplier = effectiveSprint ? 2.2 : 1.0;
  const speedBoostMultiplier = isSpeedBoostActive ? 2.0 : 1.0; // Stacks multiplicatively? Or handled? 
  // Original code: speed = baseSpeed * sprintMultiplier * speedBoostMultiplier
  // If boosted, speed is high AND stamina is infinite.
  
  const speed = baseSpeed * (effectiveSprint ? 2.2 : 1.0) * (isSpeedBoostActive ? 1.5 : 1.0); 
  // Adjusted boost multiplier slightly to not be uncontrollable if sprinting + boosted

  const dirVec = new THREE.Vector3();
  if (move.fwd) dirVec.z -= 1;
  if (move.back) dirVec.z += 1;
  if (move.left) dirVec.x -= 1;
  if (move.right) dirVec.x += 1;

  // Realistic camera: head-bob and lean parameters
  // small persistent state stored on camera object for smoothing
  if (!camera.userData._bob) {
    camera.userData._bob = { phase: 0, currentOffsetY: 0, currentRoll: 0 };
  }
  const bob = camera.userData._bob;
  const bobSpeedBase = 10.0; // how fast bob cycles when moving (slightly faster for livelier motion)
  const bobAmount = 0.06; // vertical head bob amplitude (mildly larger for realism)
  const leanAmount = 0.05; // roll/lean amplitude when strafing (subtle increase)
  const cameraPitchSway = 0.012; // additional small pitch sway applied during movement
  const cameraLookClamp = { min: -1.2, max: 1.2 }; // clamp vertical rotation for realistic limits

  if (dirVec.lengthSq() > 0) {
    dirVec.normalize().applyQuaternion(camera.quaternion);
    dirVec.y = 0;
    // increase bob phase faster when sprinting
    const sprintFactor = effectiveSprint ? 1.7 : 1.0;
    bob.phase += dt * bobSpeedBase * sprintFactor;
    // lateral velocity controls lean sign
    const lateral = (move.left ? -1 : 0) + (move.right ? 1 : 0);
    const targetRoll = lateral * leanAmount * (effectiveSprint ? 1.2 : 1.0);
    // smooth roll
    bob.currentRoll += (targetRoll - bob.currentRoll) * Math.min(1, dt * 8);
    // vertical bob target
    const targetY = Math.sin(bob.phase * 2.0) * bobAmount * (effectiveSprint ? 1.6 : 1.0);
    bob.currentOffsetY += (targetY - bob.currentOffsetY) * Math.min(1, dt * 10);
  } else {
    // relax bob back to zero when standing still
    bob.phase += dt * 1.2; // small idle sway
    bob.currentOffsetY += (0 - bob.currentOffsetY) * Math.min(1, dt * 6);
    bob.currentRoll += (0 - bob.currentRoll) * Math.min(1, dt * 6);
  }

  // Apply smoothed camera offsets (only for rendering; keep controls object for collision & movement)
  // We'll shift the camera's local position relative to the controls.getObject() each frame in render.
  // To avoid interfering with the controls' position we won't copy positions; we will temporarily offset camera during render.
  // Store values to be used in render step after movement.
  camera.userData._appliedBobY = bob.currentOffsetY;
  camera.userData._appliedRoll = bob.currentRoll;

  if (dirVec.lengthSq()>0){
    const next = controls.getObject().position.clone().addScaledVector(dirVec, speed * dt);
    if (!collides(next)) {
      controls.getObject().position.copy(next);
    } else {
      // try axis-separated sliding
      const nextX = controls.getObject().position.clone().addScaledVector(new THREE.Vector3(dirVec.x,0,0), speed*dt);
      if (!collides(nextX)) controls.getObject().position.copy(nextX);
      const nextZ = controls.getObject().position.clone().addScaledVector(new THREE.Vector3(0,0,dirVec.z), speed*dt);
      if (!collides(nextZ)) controls.getObject().position.copy(nextZ);
    }
  }

  drawMinimap();

  // If the player is inside a safe room while Baldi is in a chasing state,
  // force Baldi to stop chasing and return to roaming (cannot enter/hear safe rooms).
  (function handlePlayerInSafeRoom() {
    const p = controls.getObject().position;
    const pgx = Math.floor((p.x / TILE) + GW/2);
    const pgy = Math.floor((p.z / TILE) + GH/2);
    let playerRoom = null;
    for (const r of rooms) {
      if (pgx >= r.x && pgx < r.x + r.w && pgy >= r.y && pgy < r.y + r.h) {
        playerRoom = r;
        break;
      }
    }
    if (playerRoom && playerRoom.safe && enemyMesh) {
      // If Baldi was actively chasing/heard, put him back to roaming and clear heard info.
      if (chaserAI.state === AI_STATES.FOUND || chaserAI.state === AI_STATES.HEARD || chaserAI.state === AI_STATES.ANGRY) {
        chaserAI.state = AI_STATES.ROAMING;
        chaserAI.heardDoorPos = null;
        chaserAI.investigatingRoomIndex = null;
        chaserAI.isInvestigating = false;
        chaserAI.roamingTarget = pickRoamingTarget();
        enemyState.lastPathUpdate = 0;
      }

      // Stop any chase audio and reset related audio-driven state/visuals.
      try {
        if (baldiScreamSound && !baldiScreamSound.paused) {
          baldiScreamSound.pause();
          baldiScreamSound.currentTime = 0;
        }
      } catch (e) {}
      try {
        if (chaseMusic && !chaseMusic.paused) {
          chaseMusic.pause();
          chaseMusic.currentTime = 0;
        }
      } catch (e) {}

      // Hide RUN overlay and reset minimap shake
      try {
        if (runOverlayEl) {
          runOverlayEl.style.display = 'none';
          runOverlayEl.setAttribute('aria-hidden', 'true');
        }
      } catch (e) {}
      try {
        if (minimap) minimap.style.transform = '';
      } catch (e) {}

      // Reset world object rotations back to their stored baseRotation so the map/floor/doors stop shaking.
      try {
        [floorGroup, roofGroup, wallGroup, doorGroup].forEach(group => {
          group.children.forEach(mesh => {
            if (mesh && mesh.userData && mesh.userData.baseRotation) {
              mesh.rotation.copy(mesh.userData.baseRotation);
            }
          });
        });
      } catch (e) {}

      // Clear any camera shake/bob applied by chase effects.
      try {
        camera.userData._appliedBobY = 0;
        camera.userData._appliedRoll = 0;
      } catch (e) {}
    }
  })();

  // NEW: Apply look-behind and subtle bob/roll/pitch offsets temporarily for rendering, then restore
  let originalRotation = null;
  let originalPosition = null;

  // compute applied offsets from bob state (set earlier into camera.userData._appliedBobY/_appliedRoll)
  const appliedBobY = camera.userData._appliedBobY || 0;
  const appliedRoll = camera.userData._appliedRoll || 0;
  const appliedPitch = (camera.userData._appliedBobY || 0) * (cameraPitchSway) * -1.0; // small pitch sway inverse of bob

  // Smooth the visible camera rotation so the flashlight beam appears to move first.
  // We keep the true instantaneous rotation available (camera.rotation) for the flashlight
  // but compute a smoothed rotation for the final rendering.
  const actualRot = camera.rotation;
  const sm = camera.userData._smoothed;
  // delta = actual - smoothed, incorporate sensitivity
  const dx = (actualRot.x - sm.x) * CAMERA_SENSITIVITY;
  const dy = (actualRot.y - sm.y) * CAMERA_SENSITIVITY;
  const dz = (actualRot.z - sm.z) * CAMERA_SENSITIVITY;
  // lerp the smoothed values toward actual using CAMERA_SMOOTHING factor
  sm.x += dx * CAMERA_SMOOTHING;
  sm.y += dy * CAMERA_SMOOTHING;
  sm.z += dz * CAMERA_SMOOTHING;

  // save originals
  originalRotation = camera.rotation.clone();
  originalPosition = camera.position.clone();

  // Apply smoothed rotation to camera for rendering pass
  camera.rotation.x = sm.x;
  camera.rotation.y = sm.y;
  camera.rotation.z = sm.z;

  // Apply bob vertical offset (local camera position) and small roll/pitch for realism
  camera.position.y += appliedBobY;
  camera.rotation.z += appliedRoll;
  camera.rotation.x += appliedPitch;

  // clamp vertical rotation to realistic bounds so player can't over-rotate view
  camera.rotation.x = Math.max(cameraLookClamp.min, Math.min(cameraLookClamp.max, camera.rotation.x));

  // If looking behind, override yaw/pitch as intended (still keep our applied pitch/roll)
  if (isLookingBehind) {
    // keep the pitch and roll we just applied; only flip yaw relative to stored base
    const pitch = camera.rotation.x;
    const roll = camera.rotation.z;
    camera.rotation.set(pitch, lookBehindBaseRotation.y + Math.PI, roll);
  }

  renderer.render(scene, camera);

  // Restore camera rotation and position immediately after render so movement directions remain correct
  camera.rotation.copy(originalRotation);
  camera.position.copy(originalPosition);

  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// helper to modulate chase music volume by distance (in world units)
function updateChaseMusic(playerPos, enemyPos) {
  if (!enemyMesh) {
    if (!chaseMusic.paused) {
      chaseMusic.pause();
      chaseMusic.currentTime = 0;
    }
    return;
  }

  const dx = enemyPos.x - playerPos.x;
  const dz = enemyPos.z - playerPos.z;
  const dist = Math.sqrt(dx * dx + dz * dz);

  // extended attenuation distance: ~18 cells so scream stays quieter at long range
  const maxCells = 18;
  const maxDist = TILE * maxCells;

  if (dist > maxDist) {
    if (!chaseMusic.paused) {
      chaseMusic.pause();
      chaseMusic.currentTime = 0;
    }
    return;
  }

  // nearer -> louder, fade from 0 at maxDist to 1 at distance 0
  const t = 1 - Math.min(1, dist / maxDist);
  const volume = 0.2 + 0.8 * t; // keep a floor so it's audible when close
  chaseMusic.volume = volume;

  if (chaseMusic.paused) {
    try {
      chaseMusic.play();
    } catch (e) {
      // ignore autoplay errors
    }
  }
}

function startPostJumpscareSequence() {
  // show blackout overlay and play the post-jumpscare sound,
  // then reload after the sound duration (3 seconds)
  blackoutOverlay.style.display = 'block';
  
  if (isLoudnessEnabled) {
    try {
      postJumpscareSound.currentTime = 0;
      postJumpscareSound.play();
    } catch (e) {
      // ignore playback errors
    }
  }
  
  setTimeout(() => {
    window.location.reload();
  }, 3000);
}

function applyEnvironmentShake() {
  // ramp intensity: every 250ms ms jumpscare, increase shake a bit
  const now = clock.getElapsedTime();
  const elapsed = Math.max(0, now - jumpShakeStartTime);
  const steps = Math.floor(elapsed / 0.25); // 0.25s per step
  const base = 0.15;
  const stepAmount = 0.05;
  const maxIntensity = 0.8;
  const intensity = Math.min(maxIntensity, base + steps * stepAmount);

  // keep jumpscare sound at normal pitch (no playback rate modulation)
  catchBuzzerSound.playbackRate = 1.0;

  [floorGroup, roofGroup, wallGroup, doorGroup].forEach(group => {
    for (const mesh of group.children) {
      if (mesh.userData.baseRotation) {
        mesh.rotation.x = mesh.userData.baseRotation.x + (Math.random() - 0.5) * intensity;
        mesh.rotation.y = mesh.userData.baseRotation.y + (Math.random() - 0.5) * intensity;
        mesh.rotation.z = mesh.userData.baseRotation.z + (Math.random() - 0.5) * intensity;
      }
    }
  });
}

// NEW: stop all game sounds (called on win)
function stopAllSounds() {
   const sounds = [
     humSound,
     basicSound,
     catchBuzzerSound,
     chaseMusic,
     windHowlSound,
     principalWhistleSound,
     notebookPickupSound,
     walkieTalkieBeepSound,
     purpleChocolateSound,
     postJumpscareSound,
     doorOpenSound,
     doorCloseSound,
     sodaOpenSound,
     spraySound,
     sweepSound // added
   ];
  for (const s of sounds) {
    if (!s) continue;
    try {
      s.pause();
      s.currentTime = 0;
    } catch (e) {
      // ignore audio errors
    }
  }

  // clear scheduled principal whistle if pending
  try {
    if (principalWhistleTimeout) {
      clearTimeout(principalWhistleTimeout);
      principalWhistleTimeout = null;
    }
  } catch (e) {}
}

/* Ensure the menu attempts to enter fullscreen when the page loads and show toggle */
window.addEventListener('load', () => {
  try {
    setMenuFullscreenState(true);
  } catch (e) {
    // ignore
  }
});