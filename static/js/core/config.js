/**
 * Configuration constants for the FractalAI application
 * Centralizes all magic numbers and configuration values
 */

export const CONFIG = {
  site: {
    // Base URL for the live site
    url: 'https://fractals.fans',
    // Social media links
    social: {
      github: {
        url: 'https://github.com/Nooshu/FractalAI',
        label: 'Contribute',
        rel: 'noopener noreferrer',
      },
      mastodon: {
        url: 'https://hachyderm.io/@TheRealNooshu',
        label: 'Mastodon',
        rel: 'me noopener noreferrer',
      },
      bluesky: {
        url: 'https://bsky.app/profile/therealnooshu.bsky.social',
        label: 'Bluesky',
        rel: 'noopener noreferrer',
      },
    },
  },
  rendering: {
    defaultIterations: 125,
    minIterations: 10,
    maxIterations: 400,
    cacheSize: 10,
    progressiveDelayMs: 16, // ~60fps
    resizeThrottleMs: 100,
  },
  canvas: {
    defaultWidth: 800,
    defaultHeight: 600,
    basePixelRatio: 1,
    maxPixelRatio: 4,
  },
  zoom: {
    defaultZoom: 1,
    zoomFactor: 2.0,
    zoomInFactor: 1.1,
    zoomOutFactor: 0.9,
    minZoom: 0.1,
    maxZoom: 1e10,
  },
  selection: {
    minBoxSize: 10, // Minimum selection box size in pixels
  },
  colors: {
    defaultScheme: 'classic',
    schemes: [
      'classic',
      'fire',
      'ocean',
      'rainbow',
      'rainbow-pastel',
      'rainbow-dark',
      'rainbow-vibrant',
      'rainbow-double',
      'rainbow-shifted',
      'monochrome',
      'forest',
      'sunset',
      'purple',
      'cyan',
      'gold',
      'ice',
      'neon',
      'cosmic',
      'aurora',
      'coral',
      'autumn',
      'midnight',
      'emerald',
      'rosegold',
      'electric',
      'vintage',
      'tropical',
      'galaxy',
      'lava',
      'arctic',
      'sakura',
      'volcanic',
      'mint',
      'sunrise',
      'steel',
      'prism',
      'mystic',
      'amber',
      'noir-ember',
      'ultraviolet',
      'toxic',
      'blood-moon',
      'void-ice',
      'acid-rain',
      'solar-flare',
      'deep-sea',
      'chiaroscuro',
      'spectral-night',
    ],
  },
  julia: {
    defaultC: { x: -0.7269, y: 0.1889 },
  },
  fractal: {
    defaultType: 'mandelbrot',
  },
  workers: {
    // Feature flag: enable worker-based optimizations if browser supports them
    enabled: true, // Will be overridden by feature detection
    // Minimum CPU cores required to enable workers (avoid overhead on single-core)
    minCores: 2,
    // Maximum number of workers (will be capped by hardwareConcurrency)
    maxWorkers: 4,
    // Require SharedArrayBuffer (for future optimizations, currently optional)
    requireSharedArrayBuffer: false,
  },
  features: {
    // WebGPU support (experimental, behind feature flag)
    webgpu: true,
    // WebGL compute shaders (experimental, when available)
    computeShaders: false,
    // SharedArrayBuffer for multi-threaded rendering (requires COOP/COEP headers)
    sharedArrayBuffer: false,
    // OffscreenCanvas optimization
    offscreenCanvas: true,
    // WebCodecs API for video export
    webCodecs: false,
    // WebAssembly SIMD for CPU geometry and the CPU tile fallback
    wasmSimd: true,
    // Occlusion queries for tile-based rendering (WebGL2 only)
    occlusionQueries: true,
    // Adaptive quality based on frame time
    adaptiveQuality: true,
    // Predictive rendering (pre-render likely next frames)
    predictiveRendering: false, // Disabled by default (experimental)
    // Multi-resolution rendering (render low-res first, then high-res)
    multiResolution: true, // Enabled by default
    // GPU timer queries for accurate GPU timing (EXT_disjoint_timer_query)
    timerQuery: true, // Enabled by default if extension is available
  },
  performance: {
    resizeThrottleMs: 100,
    // Target FPS for adaptive quality
    targetFPS: 60,
    // Maximum frame time in milliseconds (1000 / targetFPS)
    maxFrameTime: 16.67,
    // Quality adjustment steps for adaptive quality
    qualitySteps: [0.5, 0.75, 1.0, 1.5, 2.0],
  },
};
