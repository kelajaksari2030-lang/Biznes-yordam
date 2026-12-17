/**
 * BiznesYordam - Mobile Performance & Motion Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createAnimationLoop,
  getHero3DQuality,
  isMobileDevice,
  prefersReducedMotion,
  shouldRunAnimation,
  subscribeReducedMotion,
} from '../src/utils/motion';

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`✅ PASS: ${name}`);
}

async function main() {
  // 1. Reduced motion preference read + change subscription
  {
    let listener: ((e: any) => void) | null = null;
    const fakeQuery: any = {
      matches: true,
      addEventListener: (_type: string, cb: (e: any) => void) => {
        listener = cb;
      },
      removeEventListener: () => {
        listener = null;
      },
    };
    assert.equal(prefersReducedMotion(fakeQuery), true);
    const updates: boolean[] = [];
    const unsubscribe = subscribeReducedMotion((v) => updates.push(v), fakeQuery);
    assert.ok(listener);
    (listener as any)({ matches: false });
    (listener as any)({ matches: true });
    assert.deepEqual(updates, [false, true]);
    unsubscribe();
    assert.equal(listener, null);
    assert.equal(prefersReducedMotion({ matches: false } as any), false);
  }
  pass('prefers-reduced-motion read and live change');

  // 2. Animation gating: viewport, hidden tab, reduced motion
  {
    assert.equal(shouldRunAnimation({ reducedMotion: false, isIntersecting: true, isDocumentHidden: false }), true);
    assert.equal(shouldRunAnimation({ reducedMotion: false, isIntersecting: false, isDocumentHidden: false }), false);
    assert.equal(shouldRunAnimation({ reducedMotion: false, isIntersecting: true, isDocumentHidden: true }), false);
    assert.equal(shouldRunAnimation({ reducedMotion: true, isIntersecting: true, isDocumentHidden: false }), false);
    // Resume after scrolling back / switching back to tab
    assert.equal(shouldRunAnimation({ reducedMotion: false, isIntersecting: true, isDocumentHidden: false }), true);
  }
  pass('animation stops offscreen, hidden tab, reduced motion and resumes');

  // 3. Single requestAnimationFrame loop, no duplicates
  {
    let nextId = 1;
    const queue = new Map<number, FrameRequestCallback>();
    let cancelled = 0;
    const loop = createAnimationLoop({
      onFrame: () => frames += 1,
      requestFrame: (cb) => {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        if (queue.delete(id)) cancelled += 1;
      },
    });
    let frames = 0;
    const flush = () => {
      const entries = Array.from(queue.entries());
      queue.clear();
      entries.forEach(([, cb]) => cb(16));
    };

    loop.start();
    loop.start();
    loop.start();
    assert.equal(loop.isRunning(), true);
    assert.equal(queue.size, 1, 'only one frame must be scheduled');
    flush();
    assert.equal(frames, 1);
    assert.equal(queue.size, 1);
    loop.stop();
    assert.equal(queue.size, 0);
    assert.equal(cancelled, 1);
    loop.start();
    assert.equal(queue.size, 1);
    loop.stop();
  }
  pass('requestAnimationFrame loop starts once and stops cleanly');

  // 4. Mobile quality config
  {
    const desktop = getHero3DQuality(false);
    const mobile = getHero3DQuality(true);
    assert.ok(mobile.maxPixelRatio < desktop.maxPixelRatio);
    assert.equal(mobile.antialias, false);
    assert.ok(mobile.sphereSegments < desktop.sphereSegments);
    assert.ok(mobile.torusTubularSegments < desktop.torusTubularSegments);
    assert.ok(mobile.smallSphereSegments < desktop.smallSphereSegments);
    assert.equal(desktop.antialias, true);
  }
  pass('mobile 3D quality lowers resolution and geometry');

  // 5. Mobile device detection (Android Poco-like UA)
  {
    const android =
      'Mozilla/5.0 (Linux; Android 14; 23122PCD1G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const desktop =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    assert.equal(isMobileDevice(android, 412), true);
    assert.equal(isMobileDevice(desktop, 1366), false);
    assert.equal(isMobileDevice('', 390), true);
  }
  pass('Android phone detected as mobile');

  // 6. Source-level checks for cleanup and single-loop wiring
  {
    const root = process.cwd();
    const landing = fs.readFileSync(path.resolve(root, 'src/components/PublicLandingPage.tsx'), 'utf-8');
    assert.ok(landing.includes('createAnimationLoop'), 'Hero uses shared single-loop controller');
    assert.equal((landing.match(/createAnimationLoop\(/g) || []).length, 1, 'only one animation loop is created');
    assert.ok(landing.includes('shouldRunAnimation'), 'Hero checks viewport/tab/reduced-motion before animating');
    assert.ok(landing.includes("document.addEventListener('visibilitychange'"), 'Tab visibility pause is wired');
    assert.ok(landing.includes('IntersectionObserver'), 'Viewport pause is wired');
    assert.ok(landing.includes('subscribeReducedMotion'), 'Reduced-motion changes are observed');
    assert.ok(landing.includes('forceContextLoss'), 'WebGL context is released on unmount');
    assert.ok(landing.includes('renderer.dispose()'), 'Renderer is disposed');
    assert.ok(landing.includes('envTexture.dispose()'), 'Environment texture is disposed');
    assert.ok(landing.includes('sphereGeo.dispose()'), 'Geometry is disposed');
    assert.ok(landing.includes('goldMat.dispose()'), 'Material is disposed');
    assert.ok(landing.includes('removeEventListener'), 'Listeners are removed on unmount');
    assert.ok(landing.includes('cancelAnimationFrame'), 'Tilt frame is cancelled on leave/unmount');
    assert.ok(landing.includes('getHero3DQuality'), 'Mobile quality config is used');
    assert.ok(!landing.includes('requestAnimationFrame(animate'), 'Legacy self-scheduling loop is removed');

    const hook = fs.readFileSync(path.resolve(root, 'src/hooks/useScrollReveal.ts'), 'utf-8');
    assert.ok(hook.includes('subscribeReducedMotion'), 'Reveal hook reacts to reduced-motion changes');
    assert.ok(hook.includes('cancelAnimationFrame'), 'Reveal hook cancels pending mutation frame');
    assert.ok(hook.includes('observer.disconnect()'), 'Reveal hook disconnects observer');
    assert.ok(hook.includes('mutationObserver.disconnect()'), 'Reveal hook disconnects mutation observer');
    assert.ok(hook.includes('unsubscribeMotion()'), 'Reveal hook unsubscribes motion listener');
  }
  pass('Hero cleanup and single-loop wiring verified');

  // 7. CSS reduced motion and mobile rules
  {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8');
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert.ok(css.includes('stroke-dashoffset: 0 !important'));
    assert.ok(css.includes('@media (max-width: 767px)'));
    assert.ok(!/\.scroll-reveal\s*\{[^}]*will-change/.test(css), 'No permanent will-change on every reveal element');
  }
  pass('CSS reduced-motion and mobile rules present');

  console.log(`\nMobile performance tests passed: ${passed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
