import { useEffect, useState } from 'react';

// Two stacked, heavily blurred copies of the cover that cross-fade on track change,
// plus an accent-coloured glow and a dark vignette for legibility.
export default function Backdrop({ cover }) {
  const [layers, setLayers] = useState([{ src: cover, key: 0 }]);

  useEffect(() => {
    setLayers((prev) => {
      if (prev.at(-1)?.src === cover) return prev;
      return [...prev.slice(-1), { src: cover, key: (prev.at(-1)?.key ?? 0) + 1 }];
    });
  }, [cover]);

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-ink">
      {layers.map((l, i) => (
        <div
          key={l.key}
          className="absolute inset-[-15%] bg-cover bg-center transition-opacity duration-[1400ms] ease-soft"
          style={{
            backgroundImage: l.src ? `url("${l.src}")` : 'none',
            filter: 'blur(80px) saturate(1.5) brightness(var(--bd-bright))',
            opacity: i === layers.length - 1 ? 'var(--bd-opacity)' : 0,
            animation: i === layers.length - 1 ? 'bg-fade-in 1.4s cubic-bezier(.22,.61,.36,1) both' : 'none',
            transform: 'scale(1.2)',
          }}
        />
      ))}
      <div
        className="absolute inset-0 transition-[background] duration-1000"
        style={{ background: 'radial-gradient(1200px 700px at 20% 10%, rgb(var(--accent) / 0.34), transparent 60%)' }}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/45 to-black/80" />
    </div>
  );
}
