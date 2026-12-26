// GLTFLoader expects browser image APIs even when it only needs geometry in a
// Node test. This small image object lets the loader finish and creates texture
// objects without introducing a canvas or image-codec dependency.
export function installNodeGLTFImageShim() {
  if (typeof document !== 'undefined' && typeof self !== 'undefined') return () => {};
  const previousDocument = globalThis.document;
  const previousSelf = globalThis.self;
  const listeners = new WeakMap();

  class NodeImage {
    constructor() {
      this.width = 512;
      this.height = 512;
      this._src = '';
      listeners.set(this, new Map());
    }

    addEventListener(type, callback) {
      const callbacks = listeners.get(this);
      if (!callbacks.has(type)) callbacks.set(type, new Set());
      callbacks.get(type).add(callback);
    }

    removeEventListener(type, callback) {
      listeners.get(this)?.get(type)?.delete(callback);
    }

    set src(value) {
      this._src = value;
      queueMicrotask(() => {
        for (const callback of listeners.get(this)?.get('load') || []) callback.call(this);
      });
    }

    get src() {
      return this._src;
    }
  }

  globalThis.self = globalThis;
  globalThis.document = {
    createElementNS(namespace, name) {
      if (name === 'img') return new NodeImage();
      throw new Error(`Unexpected Node image element: ${namespace}/${name}`);
    },
  };

  return () => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousSelf === undefined) delete globalThis.self;
    else globalThis.self = previousSelf;
  };
}
