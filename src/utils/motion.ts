/**
 * Shared motion / performance helpers for landing page and workspace animations.
 */

export interface ReducedMotionMatchMedia {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: any) => void) => void;
  removeEventListener?: (type: 'change', listener: (event: any) => void) => void;
  addListener?: (listener: (event: any) => void) => void;
  removeListener?: (listener: (event: any) => void) => void;
}

export function getReducedMotionQuery(): ReducedMotionMatchMedia | null {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)') as ReducedMotionMatchMedia;
    }
  } catch {
    // Ignore environments without matchMedia
  }
  return null;
}

export function prefersReducedMotion(query: ReducedMotionMatchMedia | null = getReducedMotionQuery()): boolean {
  return Boolean(query?.matches);
}

export function subscribeReducedMotion(
  listener: (reduced: boolean) => void,
  query: ReducedMotionMatchMedia | null = getReducedMotionQuery()
): () => void {
  if (!query) return () => {};
  const handler = (event: any) => listener(Boolean(event?.matches ?? query.matches));
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', handler);
    return () => query.removeEventListener?.('change', handler);
  }
  if (typeof query.addListener === 'function') {
    query.addListener(handler);
    return () => query.removeListener?.(handler);
  }
  return () => {};
}

/** True for Android/iOS phones and tablets where GPU work should be lighter. */
export function isMobileDevice(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  viewportWidth: number = typeof window !== 'undefined' ? window.innerWidth || 0 : 0
): boolean {
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|SamsungBrowser|Opera Mini|UCBrowser/i.test(userAgent);
  return mobileUa || (viewportWidth > 0 && viewportWidth < 768);
}

export interface Hero3DQuality {
  maxPixelRatio: number;
  antialias: boolean;
  powerPreference: 'high-performance' | 'default';
  sphereSegments: number;
  torusRadialSegments: number;
  torusTubularSegments: number;
  smallSphereSegments: number;
}

export function getHero3DQuality(mobile: boolean): Hero3DQuality {
  if (mobile) {
    return {
      maxPixelRatio: 1.25,
      antialias: false,
      powerPreference: 'default',
      sphereSegments: 32,
      torusRadialSegments: 12,
      torusTubularSegments: 64,
      smallSphereSegments: 12,
    };
  }
  return {
    maxPixelRatio: 2,
    antialias: true,
    powerPreference: 'high-performance',
    sphereSegments: 64,
    torusRadialSegments: 32,
    torusTubularSegments: 100,
    smallSphereSegments: 32,
  };
}

export function shouldRunAnimation(state: {
  reducedMotion: boolean;
  isIntersecting: boolean;
  isDocumentHidden: boolean;
}): boolean {
  return !state.reducedMotion && state.isIntersecting && !state.isDocumentHidden;
}

export interface AnimationLoopOptions {
  onFrame: (timestamp: number) => void;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}

/**
 * Single requestAnimationFrame loop with idempotent start/stop.
 * Calling start() repeatedly never creates a second concurrent loop.
 */
export function createAnimationLoop(options: AnimationLoopOptions) {
  const requestFrame =
    options.requestFrame ||
    (typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame.bind(globalThis)
      : (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16) as unknown as number);
  const cancelFrame =
    options.cancelFrame ||
    (typeof cancelAnimationFrame === 'function'
      ? cancelAnimationFrame.bind(globalThis)
      : (id: number) => clearTimeout(id));

  let frameId: number | null = null;
  let running = false;

  const tick = (timestamp: number) => {
    if (!running) return;
    frameId = null;
    options.onFrame(timestamp);
    // onFrame may stop the loop (unmount/visibility change), so re-check.
    if (running && frameId === null) {
      frameId = requestFrame(tick);
    }
  };

  return {
    start() {
      if (running) return;
      running = true;
      if (frameId === null) {
        frameId = requestFrame(tick);
      }
    },
    stop() {
      running = false;
      if (frameId !== null) {
        cancelFrame(frameId);
        frameId = null;
      }
    },
    isRunning() {
      return running;
    },
  };
}
