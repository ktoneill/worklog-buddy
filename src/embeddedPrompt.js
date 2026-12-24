const { EventEmitter } = require('node:events');

// Keep the bottom and the issue rows anchored unless the work area runs out above.
function drawerBounds(base, extra, area) {
  const height = Math.min(base.height + extra, area.height);
  const y = Math.max(area.y, Math.min(base.y + base.height - height, area.y + area.height - height));
  return { ...base, y, height };
}

// PromptController owns this view just like a standalone picker. Keep the pet
// anchored in screen coordinates while temporarily enlarging its transparent window.
class EmbeddedPrompt extends EventEmitter {
  constructor(host, view, screen, sprite) {
    super();
    this.host = host;
    this.base = sprite ? host.getBounds() : null;
    this.view = view;
    this.webContents = view.webContents;
    this.screen = screen;
    this.sprite = sprite;
    this.drawerHeight = 0;
    this.webContents.once('unresponsive', () => this.emit('unresponsive'));
    this.webContents.once('destroyed', () => this.destroy());
    this.onClosed = () => this.destroy();
    this.onResize = () => this.layout();
    host.once('closed', this.onClosed);
  }
  async loadFile(file, options) {
    await this.webContents.loadFile(file, options);
    if (!this.closed) this.emit('ready-to-show');
  }
  getBounds() {
    return this.visibleBounds || this.bounds;
  }
  setDrawerHeight(height) {
    this.drawerHeight = height;
    if (this.attached) this.layout();
  }
  setBounds(bounds) {
    this.bounds = bounds;
    if (this.attached) this.layout();
  }
  layout() {
    if (!this.base) {
      const [width, height] = this.host.getContentSize();
      this.view.setBounds({
        x: 92, y: 12,
        width: Math.min(this.bounds.width, width - 104),
        height: Math.min(this.bounds.height + this.drawerHeight, height - 24)
      });
      return;
    }
    const a = this.base,
      b = drawerBounds(this.bounds, this.drawerHeight, this.screen.getDisplayMatching(a).workArea);
    this.visibleBounds = b;
    const x = Math.min(a.x, b.x),
      y = Math.min(a.y, b.y);
    const rect = {
      x,
      y,
      width: Math.max(a.x + a.width, b.x + b.width) - x,
      height: Math.max(a.y + a.height, b.y + b.height) - y
    };
    this.host.setBounds(rect, false);
    const actual = this.host.getBounds();
    this.host.webContents.send('pet:offset', {
      right: actual.x + actual.width - a.x - a.width,
      bottom: actual.y + actual.height - a.y - a.height
    });
    this.view.setBounds({ ...b, x: b.x - actual.x, y: b.y - actual.y });
  }
  // Move the live picker, including its search and selection, without reloading nag.html.
  moveToApp(host) {
    if (this.host === host) return;
    const visible = this.attached;
    this.detach();
    this.host = host;
    this.base = null;
    this.visibleBounds = null;
    host.once('closed', this.onClosed);
    if (visible) this.show();
  }
  showInactive() {
    this.attached = true;
    this.host.contentView.addChildView(this.view);
    this.layout();
    if (!this.base) {
      this.view.setBorderRadius(12);
      this.webContents.insertCSS('body { border: 1px solid var(--muted); border-radius: 12px; }').catch(() => {});
      this.host.on('resize', this.onResize);
      this.focus();
      this.emit('show');
      return;
    }
    let last;
    const update = () => {
      const { x, y } = this.screen.getCursorScreenPoint();
      const inside = (r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
      const interactive = inside(this.getBounds()) || inside(this.sprite());
      if (last !== interactive) this.host.setIgnoreMouseEvents(!interactive, { forward: true });
      last = interactive;
      this.emit('presence', interactive);
    };
    update();
    this.timer = setInterval(update, 40);
    this.emit('show');
  }
  focus() {
    this.host.focus();
    this.webContents.focus();
  }
  show() {
    this.showInactive();
    this.focus();
  }
  isDestroyed() {
    return !!this.closed;
  }
  close() {
    this.emit('close', { preventDefault() {} });
  }
  destroy() {
    if (this.closed) return;
    this.closed = true;
    this.detach();
    if (!this.webContents.isDestroyed()) this.webContents.close();
    this.emit('closed');
  }
  detach() {
    clearInterval(this.timer);
    this.host.off('resize', this.onResize);
    this.host.removeListener('closed', this.onClosed);
    if (this.attached && !this.host.isDestroyed()) {
      this.host.contentView.removeChildView(this.view);
      this.attached = false;
      if (!this.base) return;
      this.host.setBounds(this.base, false);
      this.host.webContents.send('pet:offset', { right: 0, bottom: 0 });
      this.host.setIgnoreMouseEvents(true, { forward: true });
    }
  }
}
module.exports = EmbeddedPrompt;
module.exports.drawerBounds = drawerBounds;
