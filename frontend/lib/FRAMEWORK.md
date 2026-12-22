# VDX Framework Reference

Zero-dependency reactive web framework. No build step required.

## Component Pattern

Components are ES classes extending `Component`, registered with `defineComponent`. At runtime
`this` **is the custom element** (all DOM APIs work); the class gives full IDE autocomplete
for `this.state` and methods. (A legacy options-object format is also supported - see below.)

```javascript
import { defineComponent, Component, html } from './vdx/lib/framework.js';

export class TodoList extends Component {
    static props = { title: 'Todos' };      // Observed attributes - NEVER declare props as class fields
    static stores = { cart: cartStore };    // access via this.stores.cart
    static styles = /*css*/`button { color: white; }`;

    constructor(props) {                    // Runs at FIRST CONNECT: props has real values
        super(props);
        this.state = { items: [], filter: props.title };  // wrapped reactive after constructor
    }

    get remaining() {                       // Getters become computed: lazy, cached, auto-disposed
        return this.state.items.filter(i => !i.done).length;
    }

    addItem(name) {                         // Methods auto-bound to the element
        this.state.items.push({ name, done: false });
    }

    template() { return html`<h1>${this.props.title}: ${this.remaining}</h1>`; }
    mounted() { /* DOM ready */ }
    unmounted() { /* cleanup */ }
}

export default defineComponent('todo-list', TodoList);   // import the class to inherit or re-namespace
```

**Rules and contracts:**
- **Constructor timing**: runs once per element at first connect (after attributes/children are
  captured), so `constructor(props)` can copy real prop values into state - React-style. It is
  NOT re-run on disconnect/reconnect (e.g. drag-reorder moves). Field-style
  `state = { n: this.props.start }` also works and sees real props.
- **Props go in `static props`, never class fields** - a prop-named field would shadow the
  generated accessor; the framework deletes it at mount and warns (`optimize.js --lint-only`
  also flags it). Same for fields named `children`, `slots`, or `style`.
- **Getters must read ONLY `state`/`stores`/`props`** - never refs, DOM measurements, or
  non-reactive instance fields. A getter mixing a reactive dep with a non-reactive read caches
  on the reactive dep and silently goes stale on the rest. A getter with NO reactive dep at
  all (and no props read) is detected at its first read and re-evaluated per read instead of
  cached. Getters are lazy: one that is never read never runs.
- **Migrating `data()` to a constructor changes timing**: `data()` saw prop *defaults* (values
  arrive later); the constructor sees *real* prop values. `data(){ return {v: this.props.value} }`
  moved to `constructor(props){ ...this.state = {v: props.value}; }` now seeds real data on
  first render - usually an improvement, but audit any `propsChanged`/`mounted` logic that
  assumed the initial state held defaults.
- **A value both the user and the page can set is a `linked()` state field**, not a copy in
  state: `state = { value: linked(() => this.props.value) }` (from `lib/utils.js`) reads the prop
  until the component writes `this.state.value = v`, then the written value until the prop
  changes; `delete this.state.value` follows the prop again. `linked(fn, { deps, live: true })`
  also follows state it reads (a store, own state), not only props. Never write the field in the
  constructor - that replaces it with plain state (`optimize.js --lint-only` reports it). Pages
  write back synchronously, in the event handler (a child's props are committed from the page's
  latest state, so a synchronous write-back is never stale). See
  docs/components.md#values-the-user-and-the-page-share-linked.
- **A heavy reader of a value that changes often follows a `debounced()` copy**: `state = { q: '',
  shown: debounced(() => this.state.q, { delay: 150 }) }` (from `lib/utils.js`) lands after the
  next paint, or `delay` ms after `q` last changed; filter from `this.state.shown`. In a store or
  module it is read as `.value` and `dispose()`d; in a component use the state field (a standalone
  one is created in `mounted()`, disposed in `unmounted()`), and never write it in the constructor -
  that leaves plain state. See docs/performance.md#heavy-readers-a-lagging-copy.
- **Timing**: after a state or prop write, `await this.nextRender()` - `propsChanged` has run and
  the DOM is current, every component level deep (unless a loop was stopped first: see
  reactivity.md, **The loop stop**). Commits run on a microtask, before paint - unless the task
  has yielded (past 1,000 flushes or a second of rendering): then on the next task.
  `flushSync()` is current too, new branches and their `mounted()` included
  (docs/reactivity.md, **What flushSync guarantees**, for its two exceptions). Wait for a render with `await nextRender()`, not a bare
  `requestAnimationFrame`. See docs/reactivity.md#what-flushsync-guarantees.
- **Derived values and drafts**: a value computed from props and state is a getter; what the user
  is in the middle of (typed text) is a *draft*: another `linked()` field following the derived
  text, with `deps` (its inputs) and `keep` (typed text that still stands for the value). The
  component's own edits write the draft first. See docs/components.md#derived-values-and-drafts.
- **`propsChanged` runs only while connected**: a prop changed while detached is not delivered
  at reconnect. Reads see it: getters, effects and `linked()` fields read the new value while
  detached (a getter reads `undefined` only before the first connect and in the constructor).
- **Inheritance works**: `class Fancy extends TodoList` - `static props`/`stores`/`styles`
  merge parent-first, `super.method()` works, getters can be overridden. Registering only the
  subclass is fine.
- **Tag collisions**: re-registering the same class/options is silent and idempotent; a
  *different* definition under an existing name warns and keeps the first. Export the class so
  consumers can `defineComponent('their-prefix-todo', TodoList)` under their own name.
- **Not real instances**: `el instanceof TodoList` is false (the element class is a framework
  internal - do not rely on component class identity). Private `#fields` work after mount, but
  a bound method touching them throws if called pre-mount.
- `data()` has no special meaning on classes (kept as a plain method, with a warning) - state
  initialization belongs in the constructor or a field.

## Legacy Options Format (deprecated)

Very old code may pass `defineComponent` an options object (`props`/`data()`/`methods`/
`computed`/`template`) instead of a class. It still runs (classes are translated into it
internally) but is deprecated - don't write new code in it. `tools/scripts/convert-to-class.mjs`
converts mechanically. One timing difference to know when reading old code: `data()` runs at
element construction, before prop *values* arrive (unlike a class constructor, which sees
real values). Details, if ever needed: docs/components.md.

## Event Binding

**Always use `on-*` attributes:**
```javascript
<button on-click="handleClick">Click</button>
<form on-submit-prevent="handleSubmit">...</form>       // -prevent / -stop chain
<input on-change="${(e, value) => this.state.x = value}">  // handler gets (event, value)
<div on-custom-event="handleCustom">  // Any event name works
<div on-touchmove-passive="handleTouch">  // -passive: never blocks scrolling
<div on-click-outside="closeMenu">        // fires on clicks outside the element
<cl-widget on-input-delegate="onInput">   // -delegate: also see native events from inner controls
```

Every handler is called with `(event, value)` - the resolved value as a 2nd arg (typed target
value for native controls, `event.detail.value` for custom elements). `-passive` handlers must
never call `preventDefault()` (ignored; the framework warns if combined with `-prevent`).

## Two-Way Binding (x-model)

```javascript
state = { name: '', age: 0, agreed: false };
template() {
    return html`
        <input type="text" x-model="name">
        <input type="number" x-model="age">       <!-- auto number -->
        <input type="checkbox" x-model="agreed">  <!-- auto boolean -->
    `;
}
```

**`x-model` / `on-change` on a custom element** listen for the *component's own* change - a
`CustomEvent` it dispatches on the host via `this.emitChange(null, value)` - not native
`input`/`change` events that bubble up from an inner `<input>`. Those bubbled native events are
ignored so they can't clobber the binding, which means **a component that wraps a native input
must emit its own change** to be drivable. This holds for both `x-model` and a plain `on-change`,
and it composes: `x-model` + `on-change` on the same element both fire with `(event, value)`.
If you actually want the raw bubbled native events, opt in per-handler with `-delegate`
(`on-input-delegate="..."`).

## Template Helpers

```javascript
// Conditional (function form preferred). A switch replaces the branch, its fields and components too
${when(condition, () => html`<p>Yes</p>`, () => html`<p>No</p>`)}

// Lists
${each(items, item => html`<li>${item.name}</li>`)}

// Keyed lists (preserves DOM state)
${each(items, item => html`<li>${item.name}</li>`, item => item.id)}

// Memoized lists (performance). A row renders again when its item object changes; external
// state needs memo (some rows) or deps (all rows) - see docs/performance.md
${memoEach(items.slice(a, b), item => html`<div>${item.name}</div>`, item => item.id)}

// Reactive boundary (isolates high-frequency updates from parent)
${contain(() => html`<div>${this.state.timer}</div>`)}

// Async data
${awaitThen(promise, data => html`<p>${data}</p>`, html`<p>Loading...</p>`)}

// Trusted HTML only
${raw(trustedHtml)}

// A contain() around each ${} of one template - opt() is DEPRECATED (still works in 1.x): split
// into components or use contain() (docs/templates.md)
import { opt } from './vdx/lib/opt.js';
template: eval(opt(function() {
    return html`<p>${this.state.count}</p>`;  // State a ${} reads directly re-runs only it
}))
```

**⚠️ `raw()` re-inserts on every re-render.** Normal template content is diffed and its DOM
(and any live child-component state) is preserved across re-renders - even when the whole
component re-renders, the framework diffs *within* each template rather than rebuilding it.
`raw()` opts out of that: because it's an opaque source-code splice, every re-render destroys
and recreates the entire subtree it produced, resetting anything inside (child components,
form values, scroll position). If the `raw()` content should survive re-renders driven by
*unrelated* state, isolate it in a `contain()` keyed to only the state it actually depends on:

```javascript
// ❌ typing in a search box or toggling a theme re-inserts the demo, remounting it
${raw(this.state.current.demo)}

// ✅ contain() re-runs only when `current` changes, so unrelated re-renders leave it alone
${contain(() => raw(this.state.current.demo))}
```

## Passing Props

Objects, arrays, and functions pass automatically:
```javascript
<child-component
    items="${this.state.items}"
    onSelect="${this.handleSelect}">
</child-component>
```

They keep their type even if the child's class has not been imported yet - a lazy
`import()` that registers a component after its call site has rendered produces
the same props as one registered up front. A non-string never reaches the DOM,
so the attribute shows nothing for `items` above; read the node (`$0.items`) to
inspect it, not the DOM.

`undefined` means "not provided" and resolves to the prop's declared default, on
an update as well as on the first render. `null` is an explicit null.

The full rules - native attribute kinds, which name goes to a prop and which to
the host, and what the mirror shows - are in
[docs/templates.md](docs/templates.md#the-attribute-contract). They are
machine-checked by `tests/attr-matrix/`; if the docs and that run disagree, the
run is right.

In static HTML (outside templates), camelCase props are set via kebab-case attributes:
```html
<unit-converter from-unit="liters" initial-value="10"></unit-converter>
<!-- from-unit="..." sets this.props.fromUnit (always a string) -->
```
A native element takes the platform's spelling (`tabindex`, `for`, `aria-label`) in a template as on
a page: the runtime converts nothing, and `t16-native-case` reports the DOM-property and React
spellings it knows (`tabIndex`, `className`, `ariaLabel`).

### Boolean props: use `${}`, and read with `boolProp()`

One rule decides what a prop's value is: **literal template text is a string,
`${}` passes the JS value**. It holds for native elements too, where literal
text follows HTML - `<button disabled="false">` is *disabled*, because in HTML
the attribute's presence is what counts.

```javascript
<cl-button disabled="${this.state.busy}">Save</cl-button>   // ✅ boolean
<cl-button disabled="false">Save</cl-button>                // ❌ the STRING "false"
```

Nothing re-coerces that string, so both naive checks are wrong - in opposite
directions. `props.x === true` is false for *every* literal form, and a bare
`if (props.x)` treats `"false"` as true. Read flags through `boolProp()`:

```javascript
import { defineComponent, html, when, Component, boolProp } from './vdx/lib/framework.js';

class ClToggle extends Component {
    static props = { checked: false, disabled: false };

    toggle() {
        if (boolProp(this.props.disabled)) return;   // ✅ "false", "", false, null all handled
        // ...
    }

    template() {
        // Forwarding to a native element is an interpolation, so it takes JS
        // truthiness - pass the coerced value, not the raw prop.
        return html`<input type="checkbox" disabled="${boolProp(this.props.disabled)}">`;
    }
}
```

**Reserved host attributes.** Some names are handled by the host element before
they ever reach your props, so `${}` does *not* preserve their JS type:
`class` and `style` are element state, `aria-*` requires the literal strings
`"true"`/`"false"` to mean anything to a screen reader, and `data-*` is a string
map by definition. `aria-expanded="${true}"` arrives as `"true"`, not `true`.

The *global* boolean attributes — `hidden`, `itemscope`, `autofocus` — keep HTML
semantics on components too, because the user agent acts on them whatever the
tag. `hidden` is the one to watch: **`<my-thing hidden="false">` hides the
element**, because in HTML the attribute's presence is what counts. That is the
literal-text rule working as specified, but it looks like your component
vanished, so `t13-bool-false` flags it.

One wrinkle in the other direction: `flag="${''}"` reaches `boolProp()` as an
empty string, which is `true` — the same "a bare attribute means on" rule that
makes `flag=""` true. Pass `${false}` if you mean false.

Everything else follows the rule above.

`boolProp` is true for anything except the string `"false"` and JS-falsy values,
so bare `disabled`, `disabled=""` and `disabled="true"` all come out true, as
HTML says they should. It is exported from both `lib/framework.js` and
`lib/utils.js`.

Declaring the prop's default as `true`/`false` is what marks it a flag, and the
`t13-bool-false` lint check reads that declaration: it flags `flag="false"` on
your component while leaving a string prop that happens to hold `"false"` alone.
Run `node vdx/tools/template-lint.js` to catch these before they ship.

## Children & Slots

```javascript
// Default children
template() {
    return html`<div class="wrapper">${this.props.children}</div>`;
}

// Named slots
const footer = this.props.slots.footer || [];
return html`
    <div>${this.props.children}</div>
    <footer>${footer}</footer>
`;

// Usage
<my-dialog>
    <p>Content</p>
    <div slot="footer"><button>OK</button></div>
</my-dialog>
```

## Refs

```javascript
template() {
    return html`<input ref="myInput" type="text">`;
}
focus() { this.refs.myInput.focus(); }
```

**Refs are for already-mounted nodes.** A `ref` on a node that is *conditionally shown this
tick* is populated once the branch mounts. `await this.nextRender()` waits through branch
mounting; so does `flushSync()` (see [docs/reactivity.md](docs/reactivity.md#what-flushsync-guarantees)):

```javascript
async startEdit() {
    this.state.editing = true;
    await this.nextRender();               // DOM committed, new branches mounted
    const input = this.querySelector('.my-input');
    if (input) { input.focus(); input.select(); }
}
```

Prefer `this.querySelector(...)` over `this.refs` for nodes in a freshly-swapped template
branch. To wait for a **child component** (including one whose definition lazy-loads), use
`const el = await this.whenMounted('child-tag'); if (!el) return;` - it resolves after the
child's first render + `mounted()`, and resolves `null` if *this* component unmounts while
waiting.

## Reactivity Rules

**sort()/reverse() are safe** - made atomic automatically:
```javascript
this.state.items.sort((a, b) => a.time - b.time)  // ✅ Works
this.state.items.reverse()  // ✅ Works
```

**Sets/Maps are automatically reactive:**
```javascript
state = { ids: new Set(), scores: new Map() };
this.state.ids.add(1);        // ✅ Triggers re-render
this.state.scores.set('a', 1); // ✅ Triggers re-render

// Batch operations (single trigger):
this.state.ids.addAll([1, 2, 3]);
this.state.scores.setAll([['a', 1], ['b', 2]]);
```

**Array iteration is O(1)** - large arrays work efficiently:
```javascript
// Iterating 2000 items creates 1 dependency, not 2000
each(this.state.items, item => html`<div>${item.name}</div>`)
```

**`contain()` requires reactive access INSIDE the closure** - it re-runs without the template:
```javascript
// ❌ BAD - captured outside the boundary, never updates (--lint-only: error)
const count = this.state.count;
return html`${contain(() => html`<p>${count}</p>`)}`;

// ✅ GOOD - read inside it
return html`${contain(() => html`<p>${this.state.count}</p>`)}`;

// ✅ GOOD - a getter (computed: lazy, cached, auto-disposed; read as a property)
get doubled() { return this.state.count * 2; }
template() {
    return html`${contain(() => html`<p>${this.doubled}</p>`)}`;
}

// ✅ ALSO GOOD - a plain method (recomputed on every call, not cached): ${this.doubled()}
```

**Anywhere else a captured name is fine** - an ordinary slot, a `when()` or `each()` callback: the
template re-runs and passes the new value. (Exception: a `memoEach()` row keeps the names it
captured until it renders again: its key, item, `memo` or `deps` changed.)

**Function-form `when()` isolates its branch** - state read in the branch re-runs only that slot, not
the template. The condition, the value form and `each()` do not isolate:
```javascript
// isAdmin still updates: the template reads it
const isAdmin = this.stores.auth.isAdmin;
${when(isAdmin, () => html`<admin-panel></admin-panel>`)}

// Only the active branch is evaluated, so this is null-safe; a new name re-runs only this slot
${when(this.state.user, () => html`<p>${this.state.user.name}</p>`)}
```

**Optional: untracked() / versionedList() to skip per-item proxying:**
```javascript
import { untracked, versionedList } from './vdx/lib/framework.js';
state = { raw: untracked([]) };           // fully inert: reassign to update
state = { songs: versionedList([]) };     // items raw, but push/splice/index
                                          // writes auto-notify (preferred)
```

**Computed values are never stale** - invalidation is synchronous on writes, so reading a computed right after mutating its deps is safe (mutate-then-emit-event patterns):
```javascript
this.state.items.push(item);
this.emitChange(null, this.total);  // computed `total` is already fresh
```

**Proxy identity is stable** - `state.items[0] === state.items[0]` holds (cached proxies). But a raw object captured before insertion !== its proxied read; compare primitives when mixing raw and proxied references.

**Waiting for the DOM (prefer async):**
```javascript
import { nextRender } from './vdx/lib/framework.js';
this.state.showInput = true;
await nextRender();            // effects flushed, DOM committed, new branches mounted
this.querySelector('input').focus();
```
`flushSync(() => { ... })` is for genuinely synchronous needs (tests, synchronous scroll handoff);
what it guarantees is in [docs/reactivity.md](docs/reactivity.md#what-flushsync-guarantees).

**Large lists (versionedList):** for arrays too big to deep-proxy, `versionedList([])` wraps a
raw array so structural edits (`push`/`splice`/index writes) auto-notify while items stay
untracked. Reads of `length`/indices subscribe, so templates and `createWindowing`'s `count()`
update with no manual refresh. `.touch()` for in-place item edits, `.replace(arr)` for
wholesale swaps. This replaces the hand-rolled untracked-array + version-counter pattern.

## Stores

Author stores as classes - methods on the instance, reactive data in `this.state`, ordinary
fields for non-reactive internals (audio nodes, sockets):

```javascript
import { Store } from './vdx/lib/framework.js';

class UserStore extends Store {
    constructor() {
        super();
        this.state = { name: '', capabilities: [] };   // reactive, like a component
    }
    _client = new ApiClient();                          // plain field: NOT reactive
    async logout() { await this._client.logout(); this.state.name = ''; }
    get isAdmin() { return this.state.capabilities.includes('admin'); }  // cached computed
}
export const userStore = new UserStore();
```

State keys are promoted onto the instance (`userStore.name` ⇄ `userStore.state.name`), so in
components state fields, computed getters, AND methods all hang off `this.stores.name`:

```javascript
class MyComponent extends Component {
    static stores = { user: userStore };
    template() {
        return html`<p>${this.stores.user.name}</p>
            <button on-click="${() => this.stores.user.logout()}">Log out</button>`;
    }
}
```

Rules: assign `this.state` in the constructor (a `state = {...}` CLASS FIELD bypasses the
reactive setter and throws at first use); declare top-level keys up front; a state key that
collides with a method/getter/reserved name throws at construction. `subscribe(fn)` returns
an unsubscribe function. The older `createStore(initial)` factory still works (methods live
on `.state` there, called as `store.state.method()`); both kinds coexist in one component.

## Async Tasks (createTask)

The latest-wins primitive for imperative async flows (search-as-you-type, re-fetch on
navigation). **A task carries status, never data** - the body commits results to real state:

```javascript
class SearchPage extends Component {
    search = this.createTask(async (signal, query) => {
        const r = await fetch('/api/search?q=' + encodeURIComponent(query), { signal });
        this.state.hits = (await r.json()).hits;   // reached only if still current
    });
    onInput(e, value) { this.search.run(value); }
    template() {
        return html`${when(this.search.pending, () => html`<cl-spinner></cl-spinner>`)}
            ${each(this.state.hits, h => html`...`, h => h.id)}`;
    }
}
```

- `run()` aborts the previous in-flight run; abort **throws** through abort-aware awaits
  (fetch), so a superseded body never reaches its commit lines. After a non-abort-aware
  await, call `signal.throwIfAborted()`.
- `await task.run(q)` never rejects: resolves the body's return value when current,
  `undefined` when superseded/aborted/failed. Current-run failures land on reactive
  `task.error`; `pending`/`error` are template-trackable. `task.cancel()` aborts.
- `this.createTask(fn)` auto-cancels in-flight runs at unmount but stays usable (a class-field
  task survives DOM moves/reconnection); the standalone `createTask(fn)` export (for stores)
  needs a manual `task.dispose()`.
- **Not for appends**: if aborting the previous run would lose data (overlapping
  `loadMore()` pages), it's not a createTask - use a busy-guard
  (`if (this.state.isLoading) return;`) and re-check after each load.

## Router

```javascript
import { enableRouting } from './vdx/lib/router.js';

// A second enableRouting call warns and merges routes into the existing router
enableRouting(outlet, {
    '/': { component: 'home-page' },
    '/users/:id/': { component: 'user-page' },   // params in this.props.params
    '/files/:path*/': { component: 'file-page' }, // wildcard: multi-segment param
    '/admin/': { component: 'admin-page', require: 'admin' }  // fails closed
}, {
    // Routes with `require` are DENIED unless this approves
    checkCapability: (required) => auth.state.capabilities.includes(required)
});

// Navigation
<router-link to="/users/123/">View User</router-link>
```

## Error Boundaries

```javascript
class MyComponent extends Component {
    template() { /* may throw */ }
    renderError(error) {
        return html`<cl-error-boundary error="${error}" showRetry="${true}"></cl-error-boundary>`;
    }
}
defineComponent('my-component', MyComponent);
```

## Component Library (cl-*)

Common components from `vdx/ui/`:

```javascript
// Buttons
<cl-button label="Save" on-click="save"></cl-button>
<cl-button label="Delete" severity="danger"></cl-button>

// Form inputs
<cl-input-text x-model="name" label="Name"></cl-input-text>
<cl-dropdown options="${options}" x-model="selected"></cl-dropdown>
<cl-checkbox x-model="agreed" label="I agree"></cl-checkbox>

// Dialogs
<cl-dialog visible="${this.state.showDialog}" header="Confirm"
           on-change="${(e, open) => this.state.showDialog = open}">
    <p>Are you sure?</p>
</cl-dialog>

// Tables
<cl-datatable value="${rows}" columns="${cols}"></cl-datatable>
```

## Virtual Scrolling (createWindowing)

```javascript
import { createWindowing } from './vdx/lib/windowing.js';

constructor(props) {
    super(props);
    // Created in the constructor so window state exists for the first render
    this._win = createWindowing(this, {
        itemHeight: 52,
        count: () => this.state.items.length,
        scrollContainer: 'self',   // 'self' | 'parent' | 'window' | selector
        onRange: (start, end) => this.maybeLoadMore(end)   // optional
    });
    this.state = { items: untracked([]) };
}
mounted() { this._win.attach(); }      // re-arms after a move (idempotent)
unmounted() { this._win.destroy(); }   // release until next use
template() {
    const win = this._win;
    return html`
        <div class="spacer" style="height: ${win.totalHeight}px;"></div>
        <div class="window" style="transform: translateY(${win.offsetY}px);">
            ${memoEach(this.state.items.slice(win.visibleStart, win.visibleEnd),
                item => html`...`, item => item.id)}
        </div>
    `;
}
```

With a `versionedList()` item source, `count: () => this.state.songs.length` is a reactive
read - the window recomputes on structural edits with no manual call. Call
`this._win.refresh()` only after replacing a fully-`untracked()` source or a programmatic
scroll. Or just use `<cl-virtual-list>`. Full guide: [docs/performance.md](docs/performance.md).

## List Gestures (createRowGestures)

Drag-reorder, long-press, and touch-drag for list rows - composes with windowing:

```javascript
import { createRowGestures } from './vdx/lib/gestures.js';

constructor(props) {
    super(props);
    this._g = createRowGestures(this, {
        itemHeight: 52,
        windowing: this._win,                       // optional composition
        onReorder: (fromIndices, gap) => { ... },   // gap pre-clamped, no-ops filtered
        onTap: (i, e) => { ... }, onLongPress: (i, e) => { ... }
    });
    ...
}
```

Rows bind thin delegations (`on-dragover="${(e) => this._g.dragOver(index, e)}"` etc.). Passive-safety is a module invariant: `touchStart`/`touchMove` never preventDefault (bind `-passive`); `touchEnd` and the drag-handle `handleTouch*` suite may (bind non-passive). Translate the gap with the pure helpers: `gapToRemoveInsertIndex(from, gap)` for splice APIs, `gapToGapIndex` for gap-semantic APIs, `groupReorderTargets` for batches. `<cl-virtual-list reorderable>` is the packaged version (emits `reorder` with `{ fromIndices, gap, from, to }`; the consumer applies the change).

## Anchored Overlays (createAnchoredOverlay)

Positions a floating panel next to a trigger and promotes it to the browser **top layer** via
the native Popover API, so it escapes ancestor `overflow` clipping, ancestor `transform`/`contain`
containing blocks, and z-index stacking **all at once** - with no DOM move. The node stays where
you rendered it, so diffing, refs, reactivity, and any enclosing focus trap (e.g. `cl-dialog`'s)
keep working. Used by every popover-style cl-* component - `cl-dropdown`, `cl-multiselect`,
`cl-autocomplete`, `cl-calendar`, `cl-popover`, `cl-tooltip`, `cl-action-menu`, and `cl-context-menu`
(the last anchored to a pointer point `{ x, y }` rather than an element).

```javascript
import { createAnchoredOverlay } from './vdx/lib/overlay.js';

constructor(props) {
    super(props);
    this._overlay = createAnchoredOverlay(this, {
        anchor: () => this.querySelector('.dropdown-trigger'), // re-resolved each open
        panel:  () => this.querySelector('.dropdown-panel'),   // the node to promote+position
        placement: 'bottom-start',   // `${side}-${align}`; side top|bottom|left|right, auto-flips
        offset: 4,                   // gap between anchor and panel (px)
        viewportPadding: 8,          // min gap from viewport edges
        matchAnchorWidth: true,      // panel width := anchor width
        closeOnScroll: false,        // false = reposition on scroll; true = dismiss
        onDismiss: (reason) => {     // 'outside' | 'escape' | 'scroll'
            this.closePanel();
            if (reason === 'escape') this._focusTrigger();
        }
    });
}

async openPanel() {
    this.state.showPanel = true;
    await this.nextRender();     // the conditionally-rendered panel must exist first
    this._overlay.open();        // showPopover + position + attach dismiss listeners
}
closePanel() {
    this._overlay.close();       // hidePopover BEFORE the branch unmounts (idempotent)
    this.state.showPanel = false;
}
unmounted() { this._overlay.destroy(); }
```

| Method | Responsibility |
|---|---|
| `open()` | Promote the panel to the top layer (`showPopover`), position it, attach scroll/resize/outside-pointerdown/Escape listeners. No-op if already open. |
| `close()` | `hidePopover`, detach all listeners. Idempotent. |
| `reposition()` | Recompute from the anchor's `getBoundingClientRect()` and write `position:fixed; top/left/width/max-height` onto the panel. Runs on scroll/resize; also exposed. |
| `destroy()` | Release until next use: `close()`; the next `open()` re-arms. Call from `unmounted()` - a moved component opens again. |

Give the panel `popover="manual"` in the template (starts it as a hidden popover, avoiding a
one-frame flash in normal flow) and drop `position:absolute; top:100%` from its CSS - the helper
writes placement inline and resets the UA popover defaults (`inset:auto; margin:0`). The panel
owns dismissal, so a component adopting this can delete its own backdrop div and global Escape
listener. Feature-degrades to plain `position:fixed` (no top layer) on engines without the Popover
API. Mirrors the `create*(host, opts)` shape of `createWindowing` / `createRowGestures`.

**Options beyond the basics:** `anchor` may be a DOM element, anything with `getBoundingClientRect()`,
or a point literal `{ x, y }` (how `cl-context-menu` anchors to the pointer). `placement` accepts all
four sides - for `left`/`right`, `align` controls the vertical edge instead of the horizontal. Pass
`onReposition({ side, align })` to react to the resolved (post-flip) placement - `cl-tooltip` uses it
to point its arrow the right way. Read the resolved placement any time via the `placement` getter.
`closeOnScroll: true` dismisses on scroll (menus) instead of repositioning (dropdowns).

## Reactive Boundaries (Critical for Performance)

Templates re-evaluate as a single unit - you can't track individual `${}` slots separately. For frequently updating values mixed with expensive content, use reactive boundaries:

```javascript
// ❌ ANTIPATTERN: High-frequency updates in large templates
// Every currentTime update re-evaluates the entire template including memoEach
template() {
    return html`
        <div class="time">${this.stores.player.currentTime}</div>
        ${memoEach(this.state.songs, song => html`...`, song => song.uuid)}
    `;
}

// ✅ CORRECT: Isolate high-frequency updates with contain()
template() {
    return html`
        ${contain(() => html`<div class="time">${this.stores.player.currentTime}</div>`)}
        ${memoEach(this.state.songs, song => html`...`, song => song.uuid)}
    `;
}
```

**When to use reactive boundaries:**
- `contain()` - Isolate frequently updating values (timers, progress, animations)
- Child components - Moving content to a child naturally isolates its updates
- Function-form `when(cond, () => ...)` - Already isolates the state its branch reads, not its condition

The value form of `when()` and `each()` do not isolate.

**The rule:** If a template has both high-frequency updates AND expensive content (large lists, complex rendering), use `contain()` or move content to child components.

For virtual scrolling, memoEach invalidation strategies (composite keys, deps, version counters), and 60fps non-reactive islands, see [docs/performance.md](docs/performance.md). For drag-reorder/long-press/touch-drag list gestures, use `createRowGestures` from `lib/gestures.js` (composes with `createWindowing`).

## Build and Lint

`optimize.js` writes a minified copy of your source, or with `--lint-only` lints it. The copy does not
change when anything re-renders. See [docs/optimization.md](docs/optimization.md).

```bash
# Production build
node vdx/tools/optimize.js -i ./app -o ./dist -m -s

# Lint (CI: exit code 2 on an error)
node vdx/tools/optimize.js -i ./app --lint-only
```

**Lint mode (`--lint-only`)** reports, beside the template checks, a name captured by `contain()`:
```javascript
// ❌ ERROR: state copied outside the contain(), used inside it: the copy can be old there
const { count } = this.state;
${contain(() => html`<p>${count}</p>`)}

// ✅ Read state inside contain()
${contain(() => html`<p>${this.state.count}</p>`)}

// ✅ Captured names are fine in when()/each() callbacks
const { items } = this.state;
${each(items, item => html`...`)}  // the template re-runs when items changes
```

Weaker cases are warnings: [docs/optimization.md](docs/optimization.md#captured-names).

**Coding assistants should run lint mode to verify contain() callbacks access state correctly.**

## Anti-Patterns

Every pattern below either THROWS or silently renders the wrong thing. The
template lint catches all of them statically - run it in CI:

```bash
node vdx/tools/template-lint.js ./src     # or: node vdx/tools/optimize.js -i ./src --lint-only
```

The lint id is named on each entry; suppress a deliberate one with
`// vdx-lint-disable-next-line <id>` on the line above. Further down in a template's text it is
`${/* vdx-lint-disable-next-line <id> */ ''}`, which between a component's tags counts as one more child.

```javascript
// DON'T use inline DOM handlers - use on-* [t10-inline-events]
// Both forms are REFUSED at render (console warning, handler never binds) - the
// compiler's static path and the renderer share one refusal rule. The lint is
// what points at the source line.
<button onclick="doThing()">      // WRONG - refused at render
<button onclick="${this.fn}">     // WRONG - refused at render
<button on-click="handler">       // CORRECT

// DON'T stringify objects [t11-attr-stringify]
options="${JSON.stringify(items)}"  // WRONG - receiver has to parse it back,
options="${items}"                   // CORRECT   and identity checks stop working

// DON'T manually bind methods - they're auto-bound [t12-manual-bind]
// The copy is a DIFFERENT function from this.method, so removeEventListener
// and any identity check need the copy kept around.
this._bound = this.method.bind(this)  // WRONG
renderItem="${this.method}"           // CORRECT

// DON'T name methods after DOM methods - they're bound onto the element and
// would shadow the native one, breaking rendering/teardown. defineComponent
// THROWS for structural/attribute/event names (remove, append, closest,
// getAttribute, addEventListener, ...). Also throws if a method's name
// collides with a prop. (Behavioral names like focus/click may be overridden.)
remove() { ... }        // WRONG - shadows Element.remove(); throws at definition
dismiss() { ... }       // CORRECT

// DON'T use Lit/Vue binding syntax - VDX has none of it, and the parser THROWS
// [t7-binding]
<button ?disabled="${x}">   // WRONG -> disabled="${x}" (boolean from the value)
<button @click="${fn}">     // WRONG -> on-click="handler"
<input .value="${v}">       // WRONG -> value="${v}"
<a :href="${u}">            // WRONG -> href="${u}"

// DON'T put a raw array / .map() of templates in a slot - it builds no keyed
// placeholder and the renderer THROWS. [t8-list-control]
// (An inline ternary renders correctly, but re-runs the whole template - the same
// lint warns; see docs/performance.md, "Inline ternaries".)
${items.map(i => html`<li>${i}</li>`)}          // WRONG -> each(items, ...)

// DON'T return contain()/memoEach(), or a non-template value, as a whole
// each() item - contain/memoEach keep their state on the slot they occupy and
// an item root is not a slot; a plain value has no keyed placeholder at all.
// each() THROWS for both. [t9-list-item]
// (when() as a whole item IS fine - each() resolves it to the branch template.)
${each(rows, r => memoEach(r.kids, ...))}       // WRONG -> html`<div>${memoEach(...)}</div>`
${each(rows, r => r.name)}                      // WRONG -> html`<li>${r.name}</li>`
```

---

## Using This File

Projects using VDX can reference this in their CLAUDE.md:

```markdown
## Framework

This project uses the VDX framework. See [FRAMEWORK.md](path/to/vdx/FRAMEWORK.md) for patterns.
```
