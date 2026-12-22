/**
 * Names the framework keeps on a component element or its prototype. A prop, class field or
 * `this.<name> =` write with one of them clobbers framework state: the build's lint warns
 * (tools/optimize.js, c2-internal-name). Kept here, not in lib/, so no bundle carries it; kept
 * matched to lib/core by tests/node/internal-names.mjs.
 */
export const INTERNAL_NAMES = new Set(('_beginPropBatch _boundTasks _childrenCaptured _classConstructed ' +
    '_cleanups _computeEffect _connectGen _early _endPropBatch _fgReinstantiate _fineGrainedCleanup ' +
    '_gettersRun _hasRenderError _injectStyles _isDestroyed _isMounted _mountedHookRan _mountJob ' +
    '_onConnect _onProps _parseAttributes _pchg _propBatch _propBatchSettle _propsVersion _ready ' +
    '_resolveProp _resolveReady _stylesInjected _suppressAttributeChange _unmountResolvers ' +
    '_vdxChildren _vdxSlots __propsProbe').split(' '));
