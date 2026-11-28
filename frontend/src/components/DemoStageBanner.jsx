import React, { useEffect } from 'react';
import { useStore } from '../hooks/useStore';

// Floating narrator: shows which pipeline stage the live demo is in, on every screen.
export default function DemoStageBanner() {
  const stage = useStore(s => s.simStage);
  const gate = useStore(s => s.gate);

  // Once the presenter presses a glowing button, it stops glowing.
  useEffect(() => {
    const stopGlow = (e) => e.target.closest?.('.next-glow')?.classList.remove('next-glow');
    document.addEventListener('click', stopGlow, true);
    return () => document.removeEventListener('click', stopGlow, true);
  }, []);
  if (!stage) return null;
  const { step, total, title, detail, done } = stage;
  const accent = done ? '#10b981' : '#e84545';

  return (
    <div style={{
      position: 'fixed', left: '50%', bottom: 14, transform: 'translateX(-50%)', zIndex: 9999,
      width: 'min(760px, calc(100vw - 24px))', pointerEvents: 'none',
      background: 'rgba(8,12,16,0.94)', border: `1px solid ${accent}66`, borderRadius: 14,
      boxShadow: `0 8px 32px rgba(0,0,0,0.6), 0 0 24px ${accent}22`, padding: '10px 16px',
      fontFamily: 'Inter, sans-serif', color: '#e8ecef', backdropFilter: 'blur(6px)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.12em', color: accent, textTransform: 'uppercase' }}>
          {done ? '✓ Live demo complete' : '● Live demo'} · Step {step} of {total}
        </span>
        <div style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} style={{
              width: 22, height: 4, borderRadius: 2,
              background: i + 1 < step || done ? '#10b981' : i + 1 === step ? accent : '#1e2d3d',
            }} />
          ))}
        </div>
      </div>
      <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.01em' }}>{title}</div>
      <div style={{ fontSize: 12, color: '#9aa8b6', marginTop: 2 }}>{detail}</div>
      {gate?.hint && !done && (
        <div className="next-glow-text" style={{ fontSize: 13, fontWeight: 800, color: '#facc15', marginTop: 6 }}>
          👉 Your turn — {gate.hint}
        </div>
      )}
    </div>
  );
}
