import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import os from 'os'
import path from 'path'

export default defineConfig({
  // el sitio la sirve desde /docencia/recursos/bahia/, no desde la raíz
  base: './',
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
      // NOAA NCEI global DEM mosaic (GEBCO 2022 + higher-res sources where available).
      // GEBCO_Grid/MapServer no longer exists; DEM_global_mosaic/ImageServer responds
      // correctly to WCS 1.0.0 and covers the full globe.
      '/gebco-wcs': {
        target: 'https://gis.ngdc.noaa.gov',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/gebco-wcs/, '/arcgis/services/DEM_mosaics/DEM_global_mosaic/ImageServer/WCSServer'),
      },
    },
  },
})
