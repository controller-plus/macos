// Small event/element fixture for editor behavior tests. It never opens a browser.
class Element {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.listeners = new Map();
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.value = "";
    this.textContent = "";
    this.disabled = false;
    this.hidden = false;
    this.inert = false;
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => classes.add(name)),
      contains: name => classes.has(name),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle(name, enabled = !classes.has(name)) { if (enabled) classes.add(name); else classes.delete(name); },
    };
  }
  get options() { return this.children.filter(child => child.tagName === "option"); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  emit(type, values = {}) {
    if (this.disabled || this.inert) return Promise.resolve([]);
    const event = { target: this, preventDefault() {}, stopPropagation() {}, ...values };
    return Promise.all((this.listeners.get(type) || []).map(fn => fn(event)));
  }
  all() { return this.children.flatMap(child => child instanceof Element ? [child, ...child.all()] : []); }
  querySelector(selector) {
    const mouse = selector.match(/^\[data-mouse-button="(\d)"\]$/);
    return mouse ? this.all().find(el => String(el.dataset.mouseButton) === mouse[1]) : null;
  }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  showModal() { this.open = true; }
  close() { this.open = false; return this.emit("close"); }
  click() { return this.emit("click"); }
}
export function documentFixture() {
  const elements = new Map();
  return {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement: tag => new Element(tag),
    querySelectorAll: () => [],
  };
}
export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
