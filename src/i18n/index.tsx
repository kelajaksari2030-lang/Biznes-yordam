import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

/**
 * BESTO language layer (Uzbek / Russian / English).
 *
 * Uzbek is the source language of the app. Russian and English dictionaries
 * map Uzbek interface text to translations. A single toggle button cycles
 * UZ -> RU -> EN. The choice is saved in localStorage.
 *
 * Translation is applied to visible text nodes and to a small set of text
 * attributes (placeholder, title, aria-label, alt). Only exact matches from
 * the dictionary are replaced, so user data and AI answers stay untouched.
 */

export type Language = 'uz' | 'ru' | 'en';

export const LANGUAGE_ORDER: Language[] = ['uz', 'ru', 'en'];
export const LANGUAGE_LABELS: Record<Language, string> = {
  uz: "O'zbekcha",
  ru: 'Русский',
  en: 'English',
};

const STORAGE_KEY = 'besto_language';
const TRANSLATED_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE']);

type Dict = Record<string, string>;
const dictCache: Partial<Record<Language, Dict>> = {};

async function loadDictionary(lang: Language): Promise<Dict> {
  if (lang === 'uz') return {};
  if (dictCache[lang]) return dictCache[lang] as Dict;
  const mod = lang === 'ru' ? await import('./ru.json') : await import('./en.json');
  const data = ((mod as { default?: Dict }).default ?? mod) as Dict;
  dictCache[lang] = data;
  return data;
}

function readSavedLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ru' || saved === 'en' || saved === 'uz') return saved;
  } catch {
    // ignore storage errors
  }
  return 'uz';
}

/* ------------------------------------------------------------------ */
/* DOM translation engine                                              */
/* ------------------------------------------------------------------ */

let activeLang: Language = 'uz';
let activeDict: Dict = {};
let observer: MutationObserver | null = null;
let scanTimer: ReturnType<typeof setTimeout> | null = null;

const textRecords = new WeakMap<Text, { orig: string; applied: string }>();
const attrRecords = new WeakMap<Element, Map<string, { orig: string; applied: string }>>();

function isSkippedElement(el: Element | null): boolean {
  if (!el) return false;
  if (SKIP_TAGS.has(el.tagName)) return true;
  return Boolean(el.closest('[data-no-translate]'));
}

function translateTextNode(node: Text) {
  const parent = node.parentElement;
  if (isSkippedElement(parent)) return;

  const raw = node.nodeValue || '';
  if (!raw.trim()) return;

  const rec = textRecords.get(node);
  const source = rec && raw === rec.applied && rec.applied !== rec.orig ? rec.orig : raw;

  if (activeLang === 'uz') {
    if (raw !== source) node.nodeValue = source;
    if (rec) textRecords.delete(node);
    return;
  }

  const key = source.replace(/\s+/g, ' ').trim();
  const translated = activeDict[key];

  if (!translated) {
    if (raw !== source) node.nodeValue = source;
    return;
  }

  const lead = source.match(/^\s*/)?.[0] ?? '';
  const trail = source.match(/\s*$/)?.[0] ?? '';
  const out = lead + translated + trail;

  if (raw === source) textRecords.set(node, { orig: source, applied: out });
  else textRecords.set(node, { orig: source, applied: out });
  if (raw !== out) node.nodeValue = out;
}

function translateAttribute(el: Element, name: string) {
  if (isSkippedElement(el)) return;
  const raw = el.getAttribute(name);
  if (raw == null || !raw.trim()) return;

  let map = attrRecords.get(el);
  const rec = map?.get(name);
  const source = rec && raw === rec.applied && rec.applied !== rec.orig ? rec.orig : raw;

  if (activeLang === 'uz') {
    if (raw !== source) el.setAttribute(name, source);
    if (rec && map) map.delete(name);
    return;
  }

  const translated = activeDict[source.replace(/\s+/g, ' ').trim()];
  if (!translated) {
    if (raw !== source) el.setAttribute(name, source);
    return;
  }

  if (!map) {
    map = new Map();
    attrRecords.set(el, map);
  }
  map.set(name, { orig: source, applied: translated });
  if (raw !== translated) el.setAttribute(name, translated);
}

function scanDocument() {
  scanTimer = null;
  if (typeof document === 'undefined' || !document.body) return;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }
  for (const node of textNodes) translateTextNode(node);

  const selector = TRANSLATED_ATTRS.map((a) => `[${a}]`).join(',');
  const elements = document.body.querySelectorAll(selector);
  for (const el of elements) {
    for (const attr of TRANSLATED_ATTRS) {
      if (el.hasAttribute(attr)) translateAttribute(el, attr);
    }
  }
}

function scheduleScan() {
  if (scanTimer !== null) return;
  scanTimer = setTimeout(scanDocument, 40);
}

function startObserver() {
  if (observer || typeof document === 'undefined' || !document.body) return;
  observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: TRANSLATED_ATTRS,
  });
}

function applyLanguage(lang: Language, dict: Dict) {
  activeLang = lang;
  activeDict = dict;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
  startObserver();
  if (scanTimer !== null) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }
  scanDocument();
}

/* ------------------------------------------------------------------ */
/* React context                                                       */
/* ------------------------------------------------------------------ */

interface LanguageContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  cycleLang: () => void;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'uz',
  setLang: () => {},
  cycleLang: () => {},
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(readSavedLanguage);

  useEffect(() => {
    let cancelled = false;
    loadDictionary(lang)
      .then((dict) => {
        if (!cancelled) applyLanguage(lang, dict);
      })
      .catch(() => {
        if (!cancelled) applyLanguage(lang, {});
      });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  const setLang = useCallback((next: Language) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    setLangState(next);
  }, []);

  const cycleLang = useCallback(() => {
    setLangState((prev) => {
      const next = LANGUAGE_ORDER[(LANGUAGE_ORDER.indexOf(prev) + 1) % LANGUAGE_ORDER.length];
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  return (
    <LanguageContext.Provider value={{ lang, setLang, cycleLang }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
