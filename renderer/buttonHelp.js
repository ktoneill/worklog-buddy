// A native disabled button cannot receive focus or clicks. Pointer events still
// reach it in Chromium. Keep native disabled semantics and expose the same
// explanation to assistive technology without adding a second focus stop.
window.ButtonHelp = (() => {
  const tip = document.createElement('div');
  tip.id = 'button-help';
  tip.popover = 'manual';
  tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);
  let current, timer, anchorY;

  function hide() {
    clearTimeout(timer);
    current = null;
    if (tip.matches(':popover-open')) tip.hidePopover();
  }
  function display() {
    const message = current?.dataset.help || current?.getAttribute('aria-description');
    if (!message || !current.getClientRects().length || current.closest('[inert]')) return hide();
    tip.textContent = message;
    if (!tip.matches(':popover-open')) tip.showPopover();
    const rect = current.getBoundingClientRect();
    const x = rect.left + (rect.width - tip.offsetWidth) / 2;
    const owner = current.closest('button')?.getBoundingClientRect() || rect;
    const above = (anchorY ?? owner.top) - tip.offsetHeight - 7;
    const below = (anchorY ?? owner.bottom) + 7;
    tip.style.left = Math.max(6, Math.min(x, innerWidth - tip.offsetWidth - 6)) + 'px';
    tip.style.top = Math.max(6, Math.min(above >= 6 ? above : below, innerHeight - tip.offsetHeight - 6)) + 'px';
  }
  function target(event) {
    return event.target.closest?.('[data-help],button[aria-description],input[aria-description]');
  }
  function enter(event) {
    hover(target(event));
  }
  function hover(button, y) {
    anchorY = y;
    if (!button || current === button) return;
    hide();
    current = button;
    timer = setTimeout(display, button.disabled ? 180 : 500);
  }
  function leave(event) {
    if (current && current === target(event) && !current.contains(event.relatedTarget)) hide();
  }
  document.addEventListener('pointerover', enter, true);
  document.addEventListener('pointerout', leave, true);
  document.addEventListener('focusin', (event) => {
    if (event.target.matches(':focus-visible')) enter(event);
  });
  document.addEventListener('focusout', leave, true);
  for (const event of ['pointerdown', 'keydown', 'scroll', 'resize'])
    window.addEventListener(event, hide, true);
  window.addEventListener('blur', hide);

  const original = new WeakMap();
  function setDisabled(button, reason) {
    if (reason) {
      if (!original.has(button))
        original.set(button, { title: button.title, help: button.ariaDescription });
      button.removeAttribute('title');
      button.ariaDescription = reason;
      button.disabled = true;
    } else {
      button.disabled = false;
      const previous = original.get(button);
      if (previous) {
        if (previous.title) button.title = previous.title;
        button.ariaDescription = previous.help;
        original.delete(button);
      }
    }
    if (current === button && tip.matches(':popover-open')) display();
  }
  return { setDisabled, hover, hide };
})();
