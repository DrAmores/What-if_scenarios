// First-run onboarding overlay. Shown on top of the domain setup when the app
// opens, so a new user knows the basic workflow. Dismissable, with an optional
// "don't show again" flag persisted in localStorage; reopenable from the toolbar.

const STEPS = [
  {
    n: 1,
    title: 'Pick a domain',
    body: 'In the dialog behind this one, choose where to simulate. On the ' +
          '“Bathymetry API” tab, draw a rectangle on the map (or type a bounding ' +
          'box) and download real seabed depth. Or use a “Synthetic” test bay, ' +
          'or load a saved “.bay / scenario” file.',
  },
  {
    n: 2,
    title: 'Shape the seabed (optional)',
    body: 'Use the left toolbar to Dig, Build or Flatten the bathymetry with the ' +
          'brush. Negative = water, positive = land. Skip this if the downloaded ' +
          'bathymetry already looks right.',
  },
  {
    n: 3,
    title: 'Set the forcing and run',
    body: 'On the right panel choose the wave amplitude, period and direction ' +
          '(an absolute compass bearing from North), pick which boundaries are ' +
          'open/forced, then press Initialise and ▶ Run to start the shallow-water ' +
          'simulation.',
  },
  {
    n: 4,
    title: 'Explore the results',
    body: 'Switch the displayed variable (η, depth, velocity…), click any cell to ' +
          'plot its time series, and use “● Record movie” to export a WebM. ' +
          '“Save scenario…” stores everything so you can reload it later.',
  },
];

export default function WelcomeModal({ onClose, onDontShowAgain }) {
  return (
    <div style={overlay}>
      <div style={card}>
        <h1 style={h1}>Welcome to Bay Sandbox 🌊</h1>
        <p style={lead}>
          An interactive tool to explore sea-level response (tides, surges,
          meteotsunamis) in a bay or harbour. Here is how to get started:
        </p>

        <ol style={list}>
          {STEPS.map(s => (
            <li key={s.n} style={item}>
              <span style={badge}>{s.n}</span>
              <div>
                <div style={itemTitle}>{s.title}</div>
                <div style={itemBody}>{s.body}</div>
              </div>
            </li>
          ))}
        </ol>

        <div style={future}>
          <div style={futureTitle}>🔬 Coming in future versions</div>
          Once you are happy with the domain and the forcing, you will be able to
          generate the unstructured mesh with <b>OceanMesh2D</b> and run the full
          coupled model with <b>SCHISM</b> for a validated simulation. That pipeline
          is not available yet — for now the in-browser shallow-water solver is for
          fast exploration.
        </div>

        <p style={tip}>
          Tip: you can reopen this guide any time from the “? How to use” button in
          the top-left toolbar.
        </p>

        <div style={actions}>
          <button style={ghostBtn} onClick={onDontShowAgain}>
            Don’t show this again
          </button>
          <button style={primaryBtn} onClick={onClose}>
            Get started →
          </button>
        </div>
      </div>
    </div>
  );
}

const overlay = {
  position: 'fixed', inset: 0, background: 'rgba(5,10,16,0.86)',
  backdropFilter: 'blur(4px)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200,
  fontFamily: 'var(--font-sans)', padding: 16,
};
const card = {
  background: 'linear-gradient(180deg, var(--surface), var(--bg-1))', color: 'var(--text)',
  border: '1px solid var(--border-strong)', borderRadius: 'var(--r-lg)',
  width: 'min(640px, 96vw)', maxHeight: '90vh', overflowY: 'auto',
  padding: '28px 30px', boxShadow: 'var(--shadow-3)',
};
const h1   = { margin: '0 0 8px', fontSize: 23, fontWeight: 700, color: 'var(--text)', letterSpacing: '0.2px' };
const lead = { margin: '0 0 20px', fontSize: 13.5, lineHeight: 1.6, color: 'var(--text-muted)' };
const list = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 15 };
const item = { display: 'flex', gap: 13, alignItems: 'flex-start' };
const badge = {
  flexShrink: 0, width: 26, height: 26, borderRadius: '50%',
  background: 'var(--accent-tint)', color: 'var(--accent)', border: '1px solid var(--accent-line)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-mono)',
};
const itemTitle = { fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 3 };
const itemBody  = { fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-muted)' };
const future = {
  margin: '20px 0 0', fontSize: 12.5, lineHeight: 1.55, color: 'var(--warn)',
  background: 'var(--warn-bg)', border: '1px solid var(--warn-border)', borderRadius: 'var(--r-md)', padding: '11px 13px',
};
const futureTitle = { fontSize: 13, fontWeight: 700, color: 'var(--warn)', marginBottom: 4 };
const tip = {
  margin: '14px 0 18px', fontSize: 12, color: 'var(--text-faint)',
  background: 'var(--bg-1)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '9px 11px',
};
const actions = { display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' };
const ghostBtn = {
  background: 'transparent', border: '1px solid var(--border-strong)', color: 'var(--text-muted)',
  borderRadius: 'var(--r-sm)', padding: '9px 18px', cursor: 'pointer', fontSize: 12.5, fontFamily: 'inherit', fontWeight: 500,
};
const primaryBtn = {
  background: 'var(--accent-deep)', border: '1px solid var(--accent-strong)', color: 'var(--accent)',
  borderRadius: 'var(--r-sm)', padding: '9px 24px', cursor: 'pointer', fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
};

