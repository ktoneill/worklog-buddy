(function (root) {
  'use strict';
  function snapHours(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(number * 4) / 4 : 0;
  }
  function configureHours(input) {
    input.type = 'number';
    input.step = '0.25';
    if (!input.min) input.min = '0.25';
    if (!input.max) input.max = '24';
    input.classList.add('tempo-hours-input');
  }
  const api = { snapHours, configureHours };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root?.document) return;
  root.TempoTimeInputs = api;
  // Only the settings page has editable numeric hour preferences.
  document.querySelectorAll('input[type=number][step="0.25"]').forEach(configureHours);
  document.addEventListener(
    'change',
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.value) return;
      let next = input.value;
      if (input.classList.contains('tempo-hours-input'))
        next = String(Math.min(Number(input.max)||24, Math.max(Number(input.min) || 0, snapHours(input.value))));
      if (next !== input.value) {
        input.value = next;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    true
  );
})(typeof window === 'undefined' ? null : window);
