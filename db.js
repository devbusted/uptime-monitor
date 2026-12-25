const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'db.json');

function readDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch (e) {
    return { users: [], monitors: [], subscriptions: [], checkResults: [], webhookEvents: [] };
  }
}
function writeDb(d) { fs.writeFileSync(DB_PATH, JSON.stringify(d, null, 2)); }

class Store {
  constructor() { this.d = readDb(); }
  save() { writeDb(this.d); }
  defaults(obj) {
    for (const k in obj) if (this.d[k] === undefined) this.d[k] = obj[k];
    return this;
  }
  get(col) {
    if (this.d[col] === undefined) this.d[col] = [];
    return new Col(this, col, this.d[col]);
  }
}
class Col {
  constructor(store, col, items) {
    this.store = store;
    this.col = col;
    this.items = items; // reference into store.d[col]
  }
  push(item) { this.items.push(item); this.store.save(); return this; }
  find(p) {
    const pred = typeof p === 'function' ? p : (o) => {
      for (const k in p) if (o[k] !== p[k]) return false;
      return true;
    };
    return this.items.find(pred);
  }
  findIndex(p) {
    const pred = typeof p === 'function' ? p : (o) => {
      for (const k in p) if (o[k] !== p[k]) return false;
      return true;
    };
    return this.items.findIndex(pred);
  }
  filter(p) {
    const pred = typeof p === 'function' ? p : (o) => {
      for (const k in p) if (o[k] !== p[k]) return false;
      return true;
    };
    return new Col(this.store, this.col, this.items.filter(pred));
  }
  remove(p) {
    const pred = typeof p === 'function' ? p : (o) => {
      for (const k in p) if (o[k] !== p[k]) return false;
      return true;
    };
    const idx = this.items.findIndex(pred);
    if (idx >= 0) { this.items.splice(idx, 1); this.store.save(); }
    return this;
  }
  assign(patch) {
    const item = this.find(patch);
    if (item) Object.assign(item, patch);
    this.store.save();
    return this;
  }
  size() { return this.items.length; }
  write() { this.store.save(); return this; }
  sortBy(k) { return new Col(this.store, this.col, [...this.items].sort((a,b) => (a[k]||0)-(b[k]||0))); }
  reverse() { return new Col(this.store, this.col, this.items.slice().reverse()); }
  value() { return this.items; }
  slice(a,b) { return new Col(this.store, this.col, this.items.slice(a,b)); }
}

module.exports = { Store };
