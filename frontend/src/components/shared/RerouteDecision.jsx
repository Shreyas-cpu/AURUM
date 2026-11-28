import React, { useEffect, useState } from 'react';
import { useStore } from '../../hooks/useStore';

const CHIP = {
  null:    { text: 'Waiting…',  color: '#9aa8b6', bg: '#151d26' },
  accept:  { text: '✓ Accepted', color: '#10b981', bg: 'rgba(16,185,129,0.15)' },
  decline: { text: '✕ Declined', color: '#f59e0b', bg: 'rgba(245,158,11,0.15)' },
};

function Chip({ label, value }) {
  const c = CHIP[value] || CHIP.null;
  return (
    <div style={{ flex: 1, background: c.bg, border: `1px solid ${c.color}55`, borderRadius: 10, padding: '8px 10px', textAlign: 'center' }}>
      <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.1em', color: '#7a8a9a', textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 800, color: c.color }}>{c.text}</div>
    </div>
  );
}

// Consent panel for a proposed hospital change. `party` is 'driver' or 'patient'; both see the same live state.
export default function RerouteDecision({ party }) {
  const reroute = useStore(s => s.reroute);
  const sendDecision = useStore(s => s.sendDecision);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);

  if (!reroute) return null;
  const { result } = reroute;
  const remaining = Math.max(0, Math.ceil((reroute.startedAt + reroute.deadline_ms - now) / 1000));
  const mine = reroute[party];
  const isDriver = party === 'driver';
  const switched = result?.outcome === 'switch';

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9990, background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'Inter, sans-serif' }}>
      <div style={{ width: '100%', maxWidth: 480, background: '#14090a', border: `2px solid ${result ? (switched ? '#10b981' : '#f59e0b') : '#e84545'}`, borderRadius: 18, padding: 26, color: '#e8ecef', textAlign: 'center', boxShadow: '0 0 60px rgba(0,0,0,0.6)' }}>
        <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase', color: result ? (switched ? '#10b981' : '#f59e0b') : '#e84545' }}>
          {result ? 'Decision made' : `${isDriver ? 'Driver' : 'Patient'} decision required`}
        </div>

        {!result ? (
          <>
            <div style={{ fontSize: 24, fontWeight: 900, margin: '8px 0 4px' }}>Change hospital?</div>
            <div style={{ fontSize: 13, color: '#c5d0db', lineHeight: 1.5 }}>{reroute.reason}</div>
            <div style={{ fontSize: 14, margin: '12px 0', color: '#9aa8b6' }}>
              {reroute.from_hospital} <span style={{ color: '#e84545' }}>→</span> <b style={{ color: '#e8ecef' }}>{reroute.to_hospital}</b>
            </div>
            <div style={{ fontSize: 44, fontWeight: 900, color: remaining <= 5 ? '#e84545' : '#e8ecef', lineHeight: 1 }}>{remaining}s</div>
            <div style={{ fontSize: 11, color: '#7a8a9a', margin: '4px 0 14px' }}>Any decline keeps {reroute.from_hospital}. No objection = switch to {reroute.to_hospital}.</div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <Chip label="Driver" value={reroute.driver} />
              <Chip label="Patient" value={reroute.patient} />
            </div>
            {mine ? (
              <div style={{ fontSize: 13, fontWeight: 700, color: '#9aa8b6' }}>
                You {mine === 'accept' ? 'accepted' : 'declined'}. Waiting for the {isDriver ? 'patient' : 'driver'}…
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button className="next-glow" onClick={() => sendDecision(party, 'accept')}
                  style={{ padding: '14px 0', borderRadius: 12, fontWeight: 900, fontSize: 16, background: '#10b981', color: '#04130d', border: 'none', cursor: 'pointer' }}>
                  {isDriver ? `ACCEPT — GO TO ${reroute.to_hospital.toUpperCase()}` : 'YES — TAKE ME THERE'}
                </button>
                <button onClick={() => sendDecision(party, 'decline')}
                  style={{ padding: '12px 0', borderRadius: 12, fontWeight: 800, fontSize: 14, background: 'transparent', color: '#f59e0b', border: '1px solid #f59e0b88', cursor: 'pointer' }}>
                  {isDriver ? `DECLINE — STAY WITH ${reroute.from_hospital.toUpperCase()}` : 'NO — KEEP CURRENT HOSPITAL'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ fontSize: 24, fontWeight: 900, margin: '8px 0 6px', color: switched ? '#10b981' : '#f59e0b' }}>
              {switched ? `Going to ${reroute.to_hospital}` : `Staying with ${reroute.from_hospital}`}
            </div>
            <div style={{ fontSize: 13, color: '#c5d0db', marginBottom: 14 }}>{result.reason}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Chip label="Driver" value={result.driver} />
              <Chip label="Patient" value={result.patient} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
