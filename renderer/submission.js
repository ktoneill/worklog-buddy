'use strict';
const submit = document.querySelector('#submit');
const wait = document.querySelector('#wait');
let held = false;
const cancel = document.querySelector('#cancel');
let hovering = false,
  keyboard = false,
  seconds = 3,
  paused = false;
function label() {
  submit.textContent =
    submit.matches(':hover') || submit.matches(':focus-visible')
      ? 'Submit now'
      : paused || hovering || held ? 'Submit' : 'Submit (' + seconds + 's)';
  wait.textContent = hovering ? 'PAUSED' : held ? 'Resume' : paused ? 'PAUSED' : 'Wait';
  wait.dataset.paused = String(paused || hovering || held);
  wait.setAttribute('aria-pressed', String(held));
  wait.title = held ? 'Resume the countdown when you move away' : 'Keep paused after you move away';
  wait.setAttribute('aria-label', held ? 'Resume countdown' : 'Keep countdown paused');
}
function updatePause() {
  window.submission.pause(held || keyboard || document.hidden, hovering || held);
  label();
}
document.documentElement.onpointerenter = () => {
  hovering = true;
  updatePause();
};
document.documentElement.onpointerleave = () => {
  hovering = false;
  updatePause();
};
document.addEventListener('visibilitychange', updatePause);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    keyboard = true;
    updatePause();
  }
});
document.addEventListener('pointermove', () => {
  if (keyboard) {
    keyboard = false;
    updatePause();
  }
});
submit.onpointerenter = submit.onpointerleave = submit.onfocus = submit.onblur = label;
wait.onclick = () => {
  held = !held;
  keyboard = false;
  updatePause();
};
cancel.onclick = () => window.submission.cancel();
submit.onclick = () => window.submission.submit();
window.submission.onTick((remaining, stopped) => {
  seconds = remaining;
  paused = stopped;
  label();
});
window.submission.onPreview(({ total, context, projects }) => {
  document.querySelector('#total').textContent = total;
  document.querySelector('#context').textContent = context;
  for (const { name, duration } of projects) {
    const item = document.createElement('li');
    const project = document.createElement('span');
    const amount = document.createElement('b');
    project.textContent = name;
    amount.textContent = duration;
    item.append(project, amount);
    document.querySelector('#projects').append(item);
  }
  label();
  window.submission.ready();
});
