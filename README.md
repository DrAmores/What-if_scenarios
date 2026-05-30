# Bay Sandbox 🌊

An interactive web tool to explore **sea-level response** (tides, storm surges,
meteotsunamis) in a bay or harbour, at scales of kilometres to tens of kilometres.

It runs **entirely in your browser**: download real seabed depth, sketch a
coastline, set a wave forcing, and watch a shallow-water simulation in real time —
no account, no server, no paid map services. The goal is *fast exploration* before
committing to a full validated run.

> **Heads-up:** the in-browser solver is for quick what-if exploration. Generating
> an unstructured mesh with **OceanMesh2D** and running the full coupled
> **SCHISM + WWM** model is planned for a future version (see *Roadmap* below).

---

## Quick start (the easy way)

You need **Node.js LTS** installed once (a free, ~30 s GUI installer). Everything
else is automatic.

### 1. Get the code

- **Easiest:** on the GitHub page click **Code ▸ Download ZIP**, then unzip it.
- **Or** with git: `git clone https://github.com/DrAmores/What-if_scenarios.git`

### 2. Start it

Open the `bay-sandbox` folder and launch the file for your system:

| System         | Double-click            | Notes |
|----------------|-------------------------|-------|
| **Windows**    | `start.bat`             | Just double-click. |
| **macOS**      | `start.command`         | If macOS blocks it: right-click ▸ **Open** (first time only). |
| **Linux / WSL**| `start.sh`              | Or in a terminal: `bash start.sh` |

The launcher will:

1. Check that **Node.js** is installed. If not, it opens the
   [download page](https://nodejs.org/en/download) — install **Node.js LTS**, then
   run the launcher again.
2. Install the app's dependencies (**first run only**, takes a minute or two).
3. Start the app and **open a browser tab** at <http://localhost:5173>.

Keep the launcher window open while you use the app. Close it (or press
`Ctrl+C`) to stop. Next time, just launch again — it starts instantly.

> Use a recent **Chrome or Firefox**. Movie recording uses `MediaRecorder`, which
> older Safari versions don't support.

### Manual start (any system)

If you prefer the terminal, from inside the `bay-sandbox` folder:

```bash
npm run setup     # first time: installs dependencies and opens the app
# afterwards:
npm start         # start and open the browser
# or
npm run dev       # start without auto-opening the browser
```

---

## What you can do

- **Choose a domain** — draw a bounding box on a map and download real bathymetry
  (EMODnet for European seas, NOAA/GEBCO global), or start from a synthetic test
  bay, or load a saved file. An OSM coastline can be snapped onto the bathymetry.
- **Edit the seabed** — Dig / Build / Flatten brushes; set the desired mesh
  resolution per area (for the future meshing step).
- **Force it** — wind, atmospheric-pressure anomaly, and an incoming wave with an
  amplitude, period and **absolute compass direction** (so every open boundary is
  forced consistently). Choose which edges are walls, open, sponges or forced.
- **Simulate & inspect** — a non-linear shallow-water solver runs in a Web Worker.
  Display surface elevation η, total depth, velocity components or speed; click any
  cell to plot its time series.
- **Save & share** — export a movie (WebM), a `.bay` bathymetry, or a full
  self-contained `.bayscenario.json` (bathymetry + forcing) you can reload later.

### File formats

- **`.bay`** — bathymetry only (grid + depths + bounding box).
- **`.bayscenario.json`** — a reproducible scenario: bathymetry **and** the full
  forcing. Loading it restores the whole setup. Example files are in
  [`Examples/`](Examples/).

---

## Requirements

- **Node.js LTS** — <https://nodejs.org/en/download> (one-time install).
  A launcher can't install Node for you reliably across operating systems, so this
  is the only manual step.
- A modern browser (**Chrome / Firefox** recommended).
- That's it — no backend, no API keys. The dev server proxies the bathymetry
  downloads, so everything works locally.

---

## Roadmap

| Stage | Status | What it does |
|-------|--------|--------------|
| Fast in-browser exploration | ✅ Available | Bathymetry editor + shallow-water solver + visualisation, all client-side. |
| Unstructured meshing | 🔬 Future | Generate an OceanMesh2D mesh from your domain. |
| Full validated simulation | 🔬 Future | Run the coupled SCHISM + WWM model on HPC and bring results back. |

---

## Troubleshooting

- **"Node.js is not installed"** — install **Node.js LTS** from the page the
  launcher opens, then run the launcher again.
- **macOS won't open `start.command`** — right-click ▸ **Open** the first time, or
  run `chmod +x start.command` once in Terminal.
- **Linux/macOS from a ZIP download** — the executable flag may be lost; just run
  `bash start.sh` / `bash start.command`.
- **Port 5173 already in use** — another copy is probably already running; check
  your browser tabs, or stop the other launcher window.
- **Bathymetry download fails** — the external services occasionally time out; try
  a smaller bounding box or retry.

---

## For developers

```bash
npm install      # install dependencies
npm run dev      # dev server with hot reload
npm run build    # production build to dist/
npm run lint     # ESLint
```

Stack: React + Vite, Canvas 2D rendering, a hand-written shallow-water solver in a
Web Worker, Leaflet for the map picker. See `src/` for the structure.
