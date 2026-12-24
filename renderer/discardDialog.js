// Keep destructive confirmations in their originating screen, with Cancel as
// the initial focus. The caller retains the exact selection being confirmed.
window.confirmDiscard = (question, detail, action) =>
  new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'discard-dialog';
    dialog.setAttribute('aria-labelledby', 'discard-question');
    dialog.setAttribute('aria-describedby', 'discard-detail');
    const title = document.createElement('h2');
    title.id = 'discard-question';
    title.textContent = question;
    const description = document.createElement('p');
    description.id = 'discard-detail';
    description.textContent = detail;
    const actions = document.createElement('div');
    for (const [value, label] of [
      ['cancel', 'Cancel'],
      ['discard', action]
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = label;
      button.onclick = () => dialog.close(value);
      actions.append(button);
    }
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'discard');
    };
    dialog.append(title, description, actions);
    document.body.append(dialog);
    dialog.showModal();
  });
