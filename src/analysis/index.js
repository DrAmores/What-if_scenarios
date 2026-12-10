// Análisis espectral de Bay Sandbox. JavaScript puro, sin dependencias y sin DOM.
// Probado en test-utils/analysis.test.mjs (señales sintéticas y el solver real).
export { fft, nextPow2 } from './fft.js';
export { detrend, makeWindow, decimate, decimationFor, timeSlice, alignPair, forcingEnd, DETREND_MODES, WINDOW_TYPES } from './prep.js';
export { chi2inv, psdConfidence, coherenceSignificance } from './stats.js';
export { periodogram, welch, crossSpectrum, multisineTransfer, transferMask, findPeaks, harmonicFit, halfPowerQ } from './spectrum.js';
export { cwtMorlet, cwtAmplitude, globalWavelet, waveletRidge, fourierFactor } from './wavelet.js';
export { merianPeriods, quarterWavePeriods, rulerBetween, G } from './theory.js';
