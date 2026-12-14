import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real hook's Leaflet events without network or owner credentials.
const source = await readFile(new URL('../src/map-tiles.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const state = [];
const react = {
  useCallback: fn => fn,
  useRef: value => ({ current: value }),
  useState: initial => {
    const i = state.push(initial) - 1;
    return [initial, value => { state[i] = value; }];
  },
};
const exports = {};
vm.runInNewContext(compiled, { exports, require: name => name === 'react' ? react : {} });
const tiles = exports.useMapTiles();
const layers = [];
const L = {
  tileLayer: (url, options) => {
    assert.equal(url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    assert.equal(options.referrerPolicy, 'strict-origin-when-cross-origin');
    const layer = {
      handlers: {},
      removed: 0,
      on(handlers) { this.handlers = handlers; },
      off() { this.handlers = {}; },
      addTo(map) { this.map = map; if (map.throw) throw Error('Construction failed'); this.fire('loading'); },
      fire(name) { this.handlers[name]?.(); },
      remove() { this.removed++; },
    };
    layers.push(layer);
    return layer;
  },
};
const map = { route: {}, pin: {}, center: [55.86, -4.25] };
const original = { ...map };
const detach = tiles.attach(L, map);
const layer = layers[0];
layer.fire('loading');
layer.fire('tileerror');
assert.equal(state[0], true, 'A tile failure is immediately visible');
layer.fire('tileload');
layer.fire('load');
assert.equal(state[0], true, 'Partial success must not hide failed tiles');
layer.fire('loading');
layer.fire('tileerror');
tiles.retry();
const failedRetry = layers[1];
assert.equal(state[1], true);
assert.equal(state[0], true, 'Keep the notice while retrying');
assert.equal(layer.removed, 1);
assert.equal(failedRetry.map, map);
assert.deepEqual(map, original, 'Retry must preserve overlays and view');
failedRetry.fire('tileerror');
failedRetry.fire('load');
assert.equal(state[0], true, 'A failed retry retains the notice');
assert.equal(state[1], false, 'A failed retry can be retried again');
tiles.retry();
const active = layers[2];
assert.equal(failedRetry.removed, 1);
failedRetry.fire('tileerror');
failedRetry.fire('load');
assert.equal(state[1], true, 'Old batches cannot end an active retry');
active.fire('tileload');
active.fire('load');
assert.equal(state[0], false, 'A fully successful retry clears the notice');
assert.equal(state[1], false);
active.fire('loading');
active.fire('tileerror');
active.fire('load');
assert.equal(state[0], true, 'A later pan/zoom failure is reported');
active.fire('loading');
active.fire('load');
assert.equal(state[0], true, 'No newly loaded tiles is not proof of recovery');
active.fire('loading');
active.fire('tileload');
active.fire('load');
assert.equal(state[0], false, 'Normal successful tile loading also recovers');
map.throw = true;
tiles.retry();
assert.equal(state[0], true, 'Could not construct replacement tiles');
assert.equal(state[1], false, 'Construction failure permits another retry');
assert.equal(layers[3].removed, 1);
delete map.throw;
tiles.retry();
const last = layers[4];
last.fire('tileload');
last.fire('load');
detach();
last.fire('tileerror');
tiles.retry();
assert.equal(state[0], false, 'Unmounted events cannot change status');
assert.equal(last.removed, 1, 'Cleanup retires the current layer');
assert.equal(layers.length, 5, 'Retry after cleanup is a no-op');
assert.throws(() => tiles.attach(L, { throw: true }), /Construction failed/);
assert.equal(Object.keys(layers[5].handlers).length, 0, 'Construction failure removes listeners');
const detachNew = tiles.attach(L, {});
assert.equal(state[0], false, 'A new map starts without a stale warning');
detachNew();
console.log('Map tile failure, partial recovery, retry preservation and cleanup checks passed.');