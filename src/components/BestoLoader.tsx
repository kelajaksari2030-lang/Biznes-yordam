import React from 'react';

interface BestoLoaderProps {
  variant?: 'light' | 'dark';
  message?: string;
}

const PARTICLES = Array.from({ length: 16 }, (_, i) => ({
  left: `${(i * 6.3 + 4) % 94}%`,
  size: 3 + (i % 4) * 2,
  delay: `${(i * 0.7) % 6}s`,
  duration: `${5.5 + (i % 5)}s`,
}));

/**
 * BESTO — premium animated loading screen.
 * Aurora fields, orbiting light rings, glowing emblem and rising particles.
 */
export const BestoLoader: React.FC<BestoLoaderProps> = ({
  variant = 'light',
  message = 'BESTO yuklanmoqda...',
}) => {
  const dark = variant === 'dark';

  return (
    <div
      className={`besto-loader fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none ${
        dark ? 'besto-loader-dark bg-[#071613]' : 'bg-[#F6F8F7]'
      }`}
      role="status"
      aria-live="polite"
      aria-label={message}
    >
      {/* Aurora light fields */}
      <div className="besto-aurora besto-aurora-1" aria-hidden="true" />
      <div className="besto-aurora besto-aurora-2" aria-hidden="true" />
      <div className="besto-aurora besto-aurora-3" aria-hidden="true" />

      {/* Subtle dot grid */}
      <div className={`besto-grid ${dark ? 'opacity-20' : 'opacity-50'}`} aria-hidden="true" />

      {/* Rising particles */}
      <div className="besto-particles" aria-hidden="true">
        {PARTICLES.map((p, idx) => (
          <span
            key={idx}
            className="besto-particle"
            style={{
              left: p.left,
              width: p.size,
              height: p.size,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          />
        ))}
      </div>

      {/* Orbit stage */}
      <div className="relative w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center" aria-hidden="true">
        <div className="besto-ring besto-ring-1" />
        <div className="besto-ring besto-ring-2" />
        <div className="besto-ring besto-ring-3" />

        <div className="besto-orbit besto-orbit-1">
          <span className="besto-orbit-dot" />
        </div>
        <div className="besto-orbit besto-orbit-2">
          <span className="besto-orbit-dot besto-orbit-dot-mint" />
        </div>
        <div className="besto-orbit besto-orbit-3">
          <span className="besto-orbit-dot besto-orbit-dot-white" />
        </div>

        {/* Core emblem */}
        <div className="besto-core">
          <div className="besto-core-glow" />
          <div className="besto-core-tile">
            <span className="besto-core-letter">B</span>
            <span className="besto-core-sheen" />
          </div>
        </div>
      </div>

      {/* Wordmark with moving light sweep */}
      <div className={`relative mt-3 sm:mt-4 overflow-hidden px-2 ${dark ? 'text-white' : 'text-[#173B35]'}`}>
        <div className="text-2xl sm:text-3xl font-black tracking-[0.42em] pl-[0.42em]">
          BES<span className="text-[#F5B85C]">TO</span>
        </div>
        <span className="besto-wordmark-shine" aria-hidden="true" />
      </div>

      {/* Progress beam */}
      <div className={`mt-5 h-1.5 w-56 sm:w-64 rounded-full overflow-hidden ${dark ? 'bg-white/10' : 'bg-[#173B35]/10'}`}>
        <div className="besto-beam h-full w-2/5 rounded-full" />
      </div>

      <div
        className={`mt-4 text-[11px] sm:text-xs font-semibold tracking-[0.16em] uppercase besto-loader-text ${
          dark ? 'text-[#D7F0E5]/85' : 'text-[#2A5C52]'
        }`}
      >
        {message}
      </div>
    </div>
  );
};
