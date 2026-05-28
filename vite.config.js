import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import os from 'os'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  cacheDir: path.join(os.homedir(), '.cache', 'vite', 'bay-sandbox'),
  server: {
    proxy: {
      // EMODnet Bathymetry WCS — CORS-native, covers Mediterranean and European waters.
      '/emodnet-wcs': {
        target: 'https://ows.emodnet-bathymetry.eu',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/emodnet-wcs/, '/wcs'),
      },
      // GEBCO global via NOAA NCEI — proxy needed for CORS.
      // TODO: verify the correct current endpoint when the FastAPI backend is ready.
      '/gebco-wcs': {
        target: 'https://gis.ngdc.noaa.gov',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/gebco-wcs/, '/arcgis/services/GEBCO_Grid/MapServer/WCSServer'),
      },
    },
  },
})
