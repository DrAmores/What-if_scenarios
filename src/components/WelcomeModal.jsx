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
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200,
  fontFamily: 'system-ui, sans-serif', padding: 16,
};
const card = {
  background: '#161b27', color: '#dde',
  border: '1px solid #2a3550', borderRadius: 10,
  width: 'min(620px, 96vw)', maxHeight: '90vh', overflowY: 'auto',
  padding: '24px 26px', boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
};
const h1   = { margin: '0 0 8px', fontSize: 22, color: '#7ecfff' };
const lead = { margin: '0 0 18px', fontSize: 13.5, lineHeight: 1.55, color: '#bcc6dd' };
const list = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 14 };
const item = { display: 'flex', gap: 12, alignItems: 'flex-start' };
const badge = {
  flexShrink: 0, width: 26, height: 26, borderRadius: '50%',
  background: '#1a4a7a', color: '#7ecfff', border: '1px solid #7ecfff',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  fontSize: 13, fontWeight: 700,
};
const itemTitle = { fontSize: 14, fontWeight: 600, color: '#e6ecff', marginBottom: 3 };
const itemBody  = { fontSize: 12.5, lineHeight: 1.5, color: '#9aa6c2' };
const future = {
  margin: '18px 0 0', fontSize: 12.5, lineHeight: 1.5, color: '#cdbb88',
  background: '#241f14', border: '1px solid #5a4a24', borderRadius: 6, padding: '10px 12px',
};
const futureTitle = { fontSize: 13, fontWeight: 700, color: '#e6c86a', marginBottom: 4 };
const tip = {
  margin: '14px 0 16px', fontSize: 12, color: '#7f8aa6',
  background: '#1d2333', border: '1px solid #2a3550', borderRadius: 6, padding: '8px 10px',
};
const actions = { display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' };
const ghostBtn = {
  background: 'transparent', border: '1px solid #3a4060', color: '#9aa6c2',
  borderRadius: 6, padding: '8px 16px', cursor: 'pointer', fontSize: 12.5,
};
const primaryBtn = {
  background: '#1a5a2a', border: '1px solid #3a9a4a', color: '#aaffbb',
  borderRadius: 6, padding: '8px 22px', cursor: 'pointer', fontSize: 13, fontWeight: 600,
};
