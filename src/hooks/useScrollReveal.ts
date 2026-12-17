/**
 * useScrollReveal Hook
 *
 * Shared, resilient scroll-reveal animation observer for BESTO.
 * Handles route changes, dynamic async content, reverse scrolling,
 * prefers-reduced-motion changes, and cleans up every observer/frame on unmount.
 */

import { useEffect, useRef } from 'react';
import {
  getReducedMotionQuery,
  prefersReducedMotion as readReducedMotion,
  subscribeReducedMotion,
} from '../utils/motion';

interface UseScrollRevealOptions {
  containerRef?: React.RefObject<HTMLElement | null>;
  threshold?: number;
  rootMargin?: string;
  reobserveOnScrollBack?: boolean;
}

const REVEAL_SELECTOR = '.scroll-reveal, .scroll-reveal-scale';

export function useScrollReveal(
  deps: React.DependencyList = [],
  options: UseScrollRevealOptions = {}
) {
  const {
    containerRef,
    threshold = 0.05,
    rootMargin = '0px 0px -20px 0px',
    reobserveOnScrollBack = true,
  } = options;

  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const rootElement = containerRef?.current || document;
    let observer: IntersectionObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let mutationFrame: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let reducedMotion = readReducedMotion(getReducedMotionQuery());

    const revealAllImmediately = () => {
      const elements = rootElement.querySelectorAll<HTMLElement>(REVEAL_SELECTOR);
      elements.forEach((el) => {
        el.classList.add('is-revealed');
      });
    };

    const observeElements = (scope: ParentNode = rootElement) => {
      if (!observer) return;
      if (scope instanceof HTMLElement && scope.matches(REVEAL_SELECTOR)) {
        observer.observe(scope);
      }
      scope.querySelectorAll<HTMLElement>(REVEAL_SELECTOR).forEach((el) => {
        observer?.observe(el);
      });
    };

    const stopObserver = () => {
      if (observer) {
        observer.disconnect();
        observer = null;
        observerRef.current = null;
      }
      if (mutationObserver) {
        mutationObserver.disconnect();
        mutationObserver = null;
      }
      if (mutationFrame !== null) {
        cancelAnimationFrame(mutationFrame);
        mutationFrame = null;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const startObserver = () => {
      if (observer) return;
      if (!('IntersectionObserver' in window)) {
        revealAllImmediately();
        return;
      }

      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-revealed');
            } else if (reobserveOnScrollBack && entry.boundingClientRect.top > 0) {
              // Un-reveal only when scrolled out upwards to allow reverse-scroll re-trigger.
              entry.target.classList.remove('is-revealed');
            }
          });
        },
        { root: null, rootMargin, threshold }
      );
      observerRef.current = observer;

      observeElements();

      // Observe dynamically rendered elements, but only process newly added nodes.
      if ('MutationObserver' in window) {
        const targetNode = containerRef?.current || document.body;
        mutationObserver = new MutationObserver((mutations) => {
          let addedNodes: Node[] = [];
          for (const mutation of mutations) {
            if (mutation.addedNodes.length > 0) {
              addedNodes = addedNodes.concat(Array.from(mutation.addedNodes));
            }
          }
          if (addedNodes.length === 0 || mutationFrame !== null) return;
          mutationFrame = requestAnimationFrame(() => {
            mutationFrame = null;
            for (const node of addedNodes) {
              if (node instanceof HTMLElement) {
                observeElements(node);
              }
            }
          });
        });

        mutationObserver.observe(targetNode, {
          childList: true,
          subtree: true,
        });
      }

      // Catch late layout shifts without polling.
      timer = setTimeout(() => {
        timer = null;
        observeElements();
      }, 120);
    };

    if (reducedMotion || !('IntersectionObserver' in window)) {
      revealAllImmediately();
    } else {
      startObserver();
    }

    const unsubscribeMotion = subscribeReducedMotion((nextReduced) => {
      reducedMotion = nextReduced;
      if (reducedMotion) {
        stopObserver();
        revealAllImmediately();
      } else {
        startObserver();
      }
    });

    return () => {
      unsubscribeMotion();
      stopObserver();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
