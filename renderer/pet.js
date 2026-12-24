const sprite = document.getElementById('pet-sprite');
const spriteButton = document.getElementById('pet-sprite-wrap');
const pet = document.getElementById('pet');
const SLEEP_AFTER_MS = 2 * 60 * 1000;
const AWAKE_GESTURE_MIN_MS = 10 * 1000;
const AWAKE_GESTURE_MAX_MS = 18 * 1000;
const SLEEP_BREATH_MS = 4200;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let drag = null;
let petState = 'awake'; // 'awake' | 'sleeping' | 'listening'
let pointerInside = false;
let sleepFrame = 0;
let sleepTimer = null;
let gestureTimer = null;
let gestureReturnTimer = null;
let sleepBreathTimer = null;
let listenReturnTimer = null;
let lastPointerActivityAt = 0;
let windowInteractive = false;

function clearTimer(timer) {
  if (timer) clearTimeout(timer);
  return null;
}

function setWindowInteractive(interactive) {
  const next = !!interactive;
  if (next === windowInteractive) return;
  windowInteractive = next;
  window.api.petSetInteractive(next);
}

let panelOpenTimer = null;
function updatePanelForPointer(event) {
  if (pet.classList.contains('checking-in')) return;
  const inside = spriteButton.contains(event.target);
  setWindowInteractive(inside || !!drag);
  if (!inside) {
    panelOpenTimer = clearTimer(panelOpenTimer);
    pet.classList.remove('panel-dismissed');
  } else if (!drag && !panelOpenTimer && !pet.classList.contains('panel-dismissed')) {
    panelOpenTimer = setTimeout(() => {
      panelOpenTimer = null;
      if (!drag && !pet.matches('.panel-dismissed,.checking-in')) window.api.petPicker(true);
    }, 500);
  }
}

function clearVisualTimers() {
  gestureTimer = clearTimer(gestureTimer);
  gestureReturnTimer = clearTimer(gestureReturnTimer);
  listenReturnTimer = clearTimer(listenReturnTimer);
  if (sleepBreathTimer) clearInterval(sleepBreathTimer);
  sleepBreathTimer = null;
}

function showFrame(sheet, frame) {
  const frameCount = sheet === 'sleep' ? 3 : 4;
  sprite.dataset.sheet = sheet;
  sprite.style.backgroundPositionX = `${frame * (100 / (frameCount - 1))}%`;
}

function scheduleAwakeGesture() {
  gestureTimer = clearTimer(gestureTimer);
  if (reducedMotion || petState !== 'awake') return;
  const spread = AWAKE_GESTURE_MAX_MS - AWAKE_GESTURE_MIN_MS;
  const delay = AWAKE_GESTURE_MIN_MS + Math.round(Math.random() * spread);
  gestureTimer = setTimeout(() => {
    if (petState !== 'awake') return;
    // Most gestures are a tiny breathing shift. A blink/tail motion is rare.
    const frame = Math.random() < 0.2 ? 2 : 1;
    showFrame('awake', frame);
    gestureReturnTimer = setTimeout(
      () => {
        if (petState !== 'awake') return;
        showFrame('awake', 0);
        scheduleAwakeGesture();
      },
      frame === 2 ? 280 : 520
    );
  }, delay);
}

function scheduleSleep() {
  sleepTimer = clearTimer(sleepTimer);
  sleepTimer = setTimeout(() => enterSleep(), SLEEP_AFTER_MS);
}

function enterSleep() {
  sleepTimer = clearTimer(sleepTimer);
  clearVisualTimers();
  if (pointerInside) {
    petState = 'listening';
    showFrame('sleep', 2);
  } else {
    petState = 'sleeping';
    sleepFrame = 0;
    showFrame('sleep', sleepFrame);
    if (!reducedMotion) {
      sleepBreathTimer = setInterval(() => {
        if (petState !== 'sleeping') return;
        sleepFrame = sleepFrame === 0 ? 1 : 0;
        showFrame('sleep', sleepFrame);
      }, SLEEP_BREATH_MS);
    }
  }
}

function listenWhileSleeping() {
  clearVisualTimers();
  petState = 'listening';
  showFrame('sleep', 2);
}

function wake() {
  sleepTimer = clearTimer(sleepTimer);
  clearVisualTimers();
  petState = 'awake';
  showFrame('awake', 0);

  scheduleAwakeGesture();
  scheduleSleep();
}

spriteButton.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  panelOpenTimer = clearTimer(panelOpenTimer);
  drag = {
    lastX: event.screenX,
    lastY: event.screenY,
    distance: 0
  };
  spriteButton.setPointerCapture(event.pointerId);
});

spriteButton.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const dx = Math.round(event.screenX - drag.lastX);
  const dy = Math.round(event.screenY - drag.lastY);
  if (!dx && !dy) return;
  drag.lastX = event.screenX;
  drag.lastY = event.screenY;
  drag.distance += Math.abs(dx) + Math.abs(dy);
  window.api.petDragBy(dx, dy);
});

let skipDragClick = false;
spriteButton.addEventListener('pointerup', (event) => {
  skipDragClick = !!drag && drag.distance >= 6;
  drag = null;
  if (spriteButton.hasPointerCapture(event.pointerId))
    spriteButton.releasePointerCapture(event.pointerId);
});
spriteButton.addEventListener('pointercancel', () => {
  drag = null;
});
function openCheckIn() {
  pet.classList.add('panel-dismissed');
  wake();
  window.api.petPicker(false);
}
// Native button activation covers mouse, keyboard and accessibility actions.
spriteButton.addEventListener('click', (event) => {
  if (event.detail && skipDragClick) return;
  openCheckIn();
});
document.addEventListener('mouseenter', () => {
  pointerInside = true;
  if (petState === 'sleeping' || petState === 'listening') listenWhileSleeping();
  else scheduleSleep();
});
document.addEventListener('mouseleave', () => {
  pointerInside = false;
  panelOpenTimer = clearTimer(panelOpenTimer);
  pet.classList.remove('panel-dismissed');
  if (!drag) setWindowInteractive(false);
  if (petState === 'listening') {
    listenReturnTimer = setTimeout(() => enterSleep(), 450);
  }
});
document.addEventListener('pointermove', (event) => {
  updatePanelForPointer(event);
  if (petState !== 'awake') return;
  const now = Date.now();
  if (now - lastPointerActivityAt < 5000) return;
  lastPointerActivityAt = now;
  scheduleSleep();
});
document.addEventListener(
  'pointerdown',
  () => {
    if (petState === 'awake') scheduleSleep();
    else wake();
  },
  true
);
document.addEventListener('keydown', () => {
  if (petState !== 'awake') wake();
});
function showCheckInState(open) {
  if (open && !pet.classList.contains('checking-in')) {
    pet.classList.add('panel-dismissed');
    windowInteractive = false;
    panelOpenTimer = clearTimer(panelOpenTimer);
    wake();
  }
  if (!open && pet.classList.contains('checking-in')) {
    pet.classList.toggle('panel-dismissed', spriteButton.matches(':hover'));
    setWindowInteractive(spriteButton.matches(':hover'));
  }
  pet.classList.toggle('checking-in', !!open);
}

window.api.onReminderTick((payload) => showCheckInState(payload.checkInOpen));
window.api.getReminderStatus().then((payload) => showCheckInState(payload.checkInOpen));
wake();

window.api.onPetOffset(({ right, bottom }) => {
  pet.style.transform = 'translate(' + -right + 'px,' + -bottom + 'px)';
});

function applyAppearance(appearance) {
  const name = appearance?.name || 'Tempo';
  const image = appearance?.imageDataUrl;
  sprite.classList.toggle('custom-appearance', !!image);
  sprite.style.backgroundImage = image ? 'url("' + image + '")' : '';
  spriteButton.title = 'Click to choose a topic. Drag to move ' + name + '.';
  spriteButton.setAttribute('aria-label', 'Check in with ' + name);
}
window.api.onPetAppearanceChanged(applyAppearance);
window.api.getPetAppearance().then(applyAppearance).catch(() => {});
