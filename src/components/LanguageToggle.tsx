import React from 'react';
import { Globe } from 'lucide-react';
import { useLanguage } from '../i18n';

interface LanguageToggleProps {
  className?: string;
  dark?: boolean;
}

/**
 * One-button language switch: UZ -> RU -> EN -> UZ.
 * The current language code is always visible on the button.
 */
export const LanguageToggle: React.FC<LanguageToggleProps> = ({ className = '', dark = false }) => {
  const { lang, cycleLang } = useLanguage();

  const palette = dark
    ? 'border-white/15 bg-white/10 text-[#D7F0E5] hover:bg-white/20'
    : 'border-[#E0ECE8] bg-white text-[#173B35] hover:bg-[#D7F0E5]/40';

  return (
    <button
      type="button"
      onClick={cycleLang}
      aria-label="Tilni almashtirish"
      className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer btn-tactile ${palette} ${className}`}
    >
      <Globe className="w-3.5 h-3.5 shrink-0" />
      <span data-no-translate>{lang.toUpperCase()}</span>
    </button>
  );
};
