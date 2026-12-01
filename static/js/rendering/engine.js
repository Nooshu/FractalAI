/**
 * Rendering Engine Module
 * Complex, core functionality module for managing fractal rendering
 * Handles rendering, progressive rendering, frame caching, and animation loop
 */

import { showLoadingBar, hideLoadingBar } from '../ui/loading-bar.js';
import { updatePixelRatio } from './pixel-ratio.js';
import { incrementFrameCount } from '../performance/fps-tracker.js';
import { performanceInstrumentation } from '../performance/instrumentation.js';
import { createOptimizedFramebuffer } from './framebuffer-utils.js';
import { isWebGPUFirstFractalType } from './webgpu-fractals.js';
import { ensureGeometry } from '../fractals/geometry/polyline-cache.js';
import { setRendererBackendTag } from '../ui/renderer-backend-tag.js';

/**
 * Rendering Engine class
 * Manages all rendering operations including progressive rendering and animation loop
 */
export class RenderingEngine {
  constructor(getters, setters, frameCache) {
    // Getters for accessing state
    this.getCurrentFractalModule = getters.getCurrentFractalModule;
    this.getCurrentFractalType = getters.getCurrentFractalType;
    this.getParams = getters.getParams;
    this.getRegl = getters.getRegl;
    this.getLumaDevice = getters.getLumaDevice;
    this.getCanvas = getters.getCanvas;
    this.getDrawFractal = getters.getDrawFractal;
    this.getNeedsRender = getters.getNeedsRender;
    this.getIsProgressiveRendering = getters.getIsProgressiveRendering;
    this.getIsDisplayingCached = getters.getIsDisplayingCached;
    this.getCachedDrawCommand = getters.getCachedDrawCommand;
    this.getCurrentProgressiveIterations = getters.getCurrentProgressiveIterations;
    this.getTargetIterations = getters.getTargetIterations;
    this.getWebGLCapabilities = getters.getWebGLCapabilities;
    this.getFractalParamsUBO = getters.getFractalParamsUBO;
    this.getWebGPURenderer = getters.getWebGPURenderer;
    this.getAdaptiveQualityManager = getters.getAdaptiveQualityManager;
    this.getPredictiveRenderingManager = getters.getPredictiveRenderingManager;
    this.getMultiResolutionManager = getters.getMultiResolutionManager;
    this.getGPUTimer = getters.getGPUTimer;
    this.getOffscreenRenderer = getters.getOffscreenRenderer;

    // Setters for updating state
    this.setDrawFractal = setters.setDrawFractal;
    this.setNeedsRender = setters.setNeedsRender;
    this.setIsProgressiveRendering = setters.setIsProgressiveRendering;
    this.setIsDisplayingCached = setters.setIsDisplayingCached;
    this.setCachedDrawCommand = setters.setCachedDrawCommand;
    this.setCurrentProgressiveIterations = setters.setCurrentProgressiveIterations;
    this.setTargetIterations = setters.setTargetIterations;

    this.frameCache = frameCache;

    // Internal state
    this.renderScheduled = false;
    this.progressiveRenderAnimationFrame = null;
    this.animationFrameId = null;
    this._renderGeneration = 0;
  }

  _updateRendererBackendTag({
    webgpuRenderer,
    fractalType,
    lumaDevice,
    currentFractalModule,
    regl,
  }) {
    if (webgpuRenderer && isWebGPUFirstFractalType(fractalType)) {
      setRendererBackendTag('WebGPU');
      return;
    }
    if (lumaDevice && currentFractalModule?.renderLuma) {
      setRendererBackendTag('WebGL2');
      return;
    }
    if (regl) {
      const caps = this.getWebGLCapabilities ? this.getWebGLCapabilities() : null;
      setRendererBackendTag(caps?.isWebGL2 ? 'WebGL2' : 'WebGL');
      return;
    }
    if (webgpuRenderer) {
      setRendererBackendTag('WebGPU');
      return;
    }
    setRendererBackendTag('--');
  }

  /**
   * Schedule a render using progressive rendering for faster feedback
   */
  scheduleRender() {
    // Show loading bar immediately when render is scheduled
    showLoadingBar();

    if (!this.renderScheduled) {
      this.renderScheduled = true;
      requestAnimationFrame(() => {
        this.renderScheduled = false;
        // Prefetch geometry off the main thread. The draw uses the cache when
        // it is ready and the JavaScript generator when it is not, so a slow
        // worker cannot delay the first frame.
        const pending = ensureGeometry(this.getCurrentFractalType(), this.getParams());
        if (pending && typeof pending.then === 'function') {
          pending.catch(() => {});
        }
        this.renderFractalProgressive();
      });
    }
    // If render is already scheduled, the next render will be handled by the existing requestAnimationFrame
  }

  /**
   * Render fractal with progressive quality
   * @param {number} startIterations - Starting iteration count (optional)
   */
  renderFractalProgressive(startIterations = null) {
    const regl = this.getRegl();
    const lumaDevice = this.getLumaDevice ? this.getLumaDevice() : null;
    const canvas = this.getCanvas();
    const currentFractalModule = this.getCurrentFractalModule();
    const params = this.getParams();

    const webgpuRenderer = this.getWebGPURenderer ? this.getWebGPURenderer() : null;
    const fractalType = this.getCurrentFractalType();
    this._updateRendererBackendTag({
      webgpuRenderer,
      fractalType,
      lumaDevice,
      currentFractalModule,
      regl,
    });
    if (webgpuRenderer && isWebGPUFirstFractalType(fractalType)) {
      this._renderWebGPUProgressive(webgpuRenderer, fractalType, params, canvas, startIterations);
      return;
    }

    const canUseLuma =
      !!lumaDevice && !!currentFractalModule?.renderLuma && !this.getWebGPURenderer?.();

    if (canUseLuma) {
      // For luma.gl path we currently skip framebuffer caching and progressive iteration stepping
      // is handled by draw function supporting override params.
      updatePixelRatio(canvas, params.zoom);
      const draw = currentFractalModule.renderLuma(lumaDevice, params, canvas, {});
      this.setDrawFractal(draw);
      if (draw) draw();
      this.setIsProgressiveRendering(false);
      hideLoadingBar();
      return;
    }

    if (!currentFractalModule || !currentFractalModule.render || !regl) {
      hideLoadingBar();
      return;
    }

    // Check cache first - if we have a cached frame, use it immediately
    const cached = this.frameCache.getCachedFrame(
      canvas,
      this.getCurrentFractalType(),
      params,
      regl
    );
    if (cached && cached.framebuffer) {
      // Display cached frame
      this.displayCachedFrame(cached.framebuffer);
      hideLoadingBar();
      this.setIsProgressiveRendering(false);
      return;
    }

    // Not using cache, so we're not displaying cached
    this.setIsDisplayingCached(false);
    this.setCachedDrawCommand(null);

    // Cancel any existing progressive render
    if (this.progressiveRenderAnimationFrame !== null) {
      cancelAnimationFrame(this.progressiveRenderAnimationFrame);
      this.progressiveRenderAnimationFrame = null;
    }

    const targetIterations = params.iterations;
    this.setTargetIterations(targetIterations);

    // Update pixel ratio based on zoom level
    updatePixelRatio(canvas, params.zoom);

    // Clear the canvas before rendering
    regl.clear({
      color: [0, 0, 0, 1],
      depth: 1,
    });

    // Apply adaptive quality adjustments if enabled
    const adaptiveQualityManager = this.getAdaptiveQualityManager();
    let adjustedTargetIterations = targetIterations;
    if (adaptiveQualityManager) {
      adjustedTargetIterations = adaptiveQualityManager.getAdjustedIterations(targetIterations);
    }

    // Start with low quality for immediate feedback
    const initialIterations =
      startIterations || Math.max(20, Math.floor(adjustedTargetIterations * 0.2));
    this.setCurrentProgressiveIterations(initialIterations);
    this.setTargetIterations(adjustedTargetIterations);

    // Create or recreate draw command with progressive iterations
    const progressiveParams = { ...params, iterations: initialIterations };
    const webglCapabilities = this.getWebGLCapabilities();
    const ubo = this.getFractalParamsUBO();

    // Check if fractal render function supports UBO (new signature)
    let drawFractal;
    if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
      // New signature: render(regl, params, canvas, options)
      drawFractal = currentFractalModule.render(regl, progressiveParams, canvas, {
        webglCapabilities,
        ubo,
      });
    } else {
      // Old signature: render(regl, params, canvas)
      drawFractal = currentFractalModule.render(regl, progressiveParams, canvas);
    }
    this.setDrawFractal(drawFractal);

    // Render immediately
    if (drawFractal) {
      drawFractal();
    }
    this.setNeedsRender(false); // Progressive rendering handles its own renders

    this.setIsProgressiveRendering(true);

    // Progressively increase quality
    const stepSize = Math.max(10, Math.floor(adjustedTargetIterations * 0.15));
    const progressiveStep = () => {
      const currentIterations = this.getCurrentProgressiveIterations();
      const target = this.getTargetIterations();

      if (currentIterations < target) {
        const newIterations = Math.min(currentIterations + stepSize, target);
        this.setCurrentProgressiveIterations(newIterations);

        // Recreate draw command with updated iterations
        const updatedParams = { ...params, iterations: newIterations };
        const webglCapabilities = this.getWebGLCapabilities();
        const ubo = this.getFractalParamsUBO();

        let updatedDrawFractal;
        if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
          updatedDrawFractal = currentFractalModule.render(regl, updatedParams, canvas, {
            webglCapabilities,
            ubo,
          });
        } else {
          updatedDrawFractal = currentFractalModule.render(regl, updatedParams, canvas);
        }
        this.setDrawFractal(updatedDrawFractal);

        // Record frame time before rendering
        const frameStartTime = performance.now();
        const gpuTimer = this.getGPUTimer();
        const gpuQueryId = gpuTimer ? gpuTimer.beginQuery('progressiveRender') : -1;

        if (updatedDrawFractal) {
          updatedDrawFractal();
        }

        // End GPU query if started
        if (gpuTimer && gpuQueryId !== -1) {
          gpuTimer.endQuery(gpuQueryId);
        }

        // Record frame time and update adaptive quality
        const frameEndTime = performance.now();
        const cpuFrameTime = frameEndTime - frameStartTime;

        // Try to get GPU timing (may not be available immediately)
        let gpuFrameTime = null;
        if (gpuTimer && gpuQueryId !== -1) {
          const results = gpuTimer.pollQueries();
          const result = results.find((r) => r.queryId === gpuQueryId);
          if (result && result.gpuTime !== null) {
            gpuFrameTime = result.gpuTime;
          }
        }

        // Use GPU time if available, otherwise fall back to CPU time
        const frameTime = gpuFrameTime !== null ? gpuFrameTime : cpuFrameTime;

        if (adaptiveQualityManager) {
          adaptiveQualityManager.recordFrameTime(frameTime);
          adaptiveQualityManager.updateQuality();

          // Update target iterations if quality changed
          const newTarget = adaptiveQualityManager.getAdjustedIterations(params.iterations);
          if (newTarget !== target) {
            this.setTargetIterations(newTarget);
          }
        }

        performanceInstrumentation.recordFrameTime(frameTime, gpuFrameTime);
        this.setNeedsRender(false); // Progressive rendering handles its own renders

        // Schedule next step using requestAnimationFrame for smooth rendering aligned with display refresh
        this.progressiveRenderAnimationFrame = requestAnimationFrame(progressiveStep);
      } else {
        this.setIsProgressiveRendering(false);
        // Cache the fully rendered frame
        this.cacheCurrentFrame();
        hideLoadingBar();
      }
    };

    // Start progressive rendering using requestAnimationFrame for smooth rendering aligned with display refresh
    this.progressiveRenderAnimationFrame = requestAnimationFrame(progressiveStep);
  }

  /**
   * Step WebGPU iteration counts the same way the regl path does, so pan and
   * zoom stay responsive while detail fills in.
   * @private
   */
  _renderWebGPUProgressive(webgpuRenderer, fractalType, params, canvas, startIterations) {
    const generation = ++this._renderGeneration;
    if (this.progressiveRenderAnimationFrame !== null) {
      cancelAnimationFrame(this.progressiveRenderAnimationFrame);
      this.progressiveRenderAnimationFrame = null;
    }

    showLoadingBar();
    updatePixelRatio(canvas, params.zoom);

    const adaptiveQualityManager = this.getAdaptiveQualityManager();
    let adjustedTargetIterations = params.iterations;
    if (adaptiveQualityManager) {
      adjustedTargetIterations = adaptiveQualityManager.getAdjustedIterations(params.iterations);
    }

    const initialIterations =
      startIterations || Math.max(20, Math.floor(adjustedTargetIterations * 0.2));
    this.setCurrentProgressiveIterations(initialIterations);
    this.setTargetIterations(adjustedTargetIterations);
    this.setIsProgressiveRendering(true);
    this.setNeedsRender(false);

    const stepSize = Math.max(10, Math.floor(adjustedTargetIterations * 0.15));
    const progressiveStep = () => {
      const currentIterations = this.getCurrentProgressiveIterations();
      const target = this.getTargetIterations();
      if (currentIterations >= target) {
        this.setIsProgressiveRendering(false);
        hideLoadingBar();
        return;
      }

      const newIterations = Math.min(currentIterations + stepSize, target);
      this.setCurrentProgressiveIterations(newIterations);
      const frameStart = performance.now();
      webgpuRenderer
        .render(fractalType, { ...params, iterations: newIterations })
        .then(() => {
          if (this._renderGeneration !== generation) {
            return;
          }
          const cpuFrameTime = performance.now() - frameStart;
          const gpuFrameTime = webgpuRenderer.getLastGpuTimeMs?.() ?? null;
          const frameTime = gpuFrameTime !== null ? gpuFrameTime : cpuFrameTime;
          if (adaptiveQualityManager) {
            adaptiveQualityManager.recordFrameTime(frameTime);
            adaptiveQualityManager.updateQuality();
            const newTarget = adaptiveQualityManager.getAdjustedIterations(params.iterations);
            if (newTarget !== target) {
              this.setTargetIterations(newTarget);
            }
          }
          performanceInstrumentation.recordFrameTime(frameTime, gpuFrameTime);
          this.progressiveRenderAnimationFrame = requestAnimationFrame(progressiveStep);
        })
        .catch((error) => {
          if (this._renderGeneration !== generation) {
            return;
          }
          console.error('[WebGPU] Progressive render failed:', error);
          this.setIsProgressiveRendering(false);
          hideLoadingBar();
        });
    };

    webgpuRenderer
      .render(fractalType, { ...params, iterations: initialIterations })
      .catch((error) => {
        if (this._renderGeneration !== generation) {
          return;
        }
        console.error('[WebGPU] Progressive render failed:', error);
        this.setIsProgressiveRendering(false);
        hideLoadingBar();
      });
    this.progressiveRenderAnimationFrame = requestAnimationFrame(progressiveStep);
  }

  /**
   * Render fractal at full quality
   */
  renderFractal() {
    const regl = this.getRegl();
    const lumaDevice = this.getLumaDevice ? this.getLumaDevice() : null;
    const canvas = this.getCanvas();
    const currentFractalModule = this.getCurrentFractalModule();
    const params = this.getParams();
    const fractalType = this.getCurrentFractalType();
    const webgpuRenderer = this.getWebGPURenderer ? this.getWebGPURenderer() : null;

    this._updateRendererBackendTag({
      webgpuRenderer,
      fractalType,
      lumaDevice,
      currentFractalModule,
      regl,
    });

    if (webgpuRenderer && isWebGPUFirstFractalType(fractalType)) {
      showLoadingBar();
      updatePixelRatio(canvas, params.zoom);
      const p = webgpuRenderer
        .render(fractalType, params)
        .then(() => {
          hideLoadingBar();
        })
        .catch((error) => {
          console.error('[WebGPU] Render failed:', error);
          hideLoadingBar();
        });
      void p;
      this.setNeedsRender(false);
      return;
    }

    if (lumaDevice && currentFractalModule?.renderLuma) {
      showLoadingBar();
      updatePixelRatio(canvas, params.zoom);
      const draw = currentFractalModule.renderLuma(lumaDevice, params, canvas, {});
      this.setDrawFractal(draw);
      if (draw) draw();
      this.setNeedsRender(false);
      hideLoadingBar();
      return;
    }

    if (!currentFractalModule) {
      // Silently return if no fractal module is loaded
      // This prevents warnings during initialization or when resize fires before fractal loads
      // The fractal will be loaded and rendered when it's ready
      hideLoadingBar();
      return;
    }

    if (!currentFractalModule.render || !regl) {
      console.error(
        'Fractal module missing render function or regl not initialized:',
        this.getCurrentFractalType()
      );
      hideLoadingBar();
      return;
    }

    // Check cache first
    const cached = this.frameCache.getCachedFrame(
      canvas,
      this.getCurrentFractalType(),
      params,
      regl
    );
    if (cached && cached.framebuffer) {
      performanceInstrumentation.recordCacheHit();
      this.displayCachedFrame(cached.framebuffer);
      hideLoadingBar();
      this.setIsProgressiveRendering(false);
      return;
    }

    performanceInstrumentation.recordCacheMiss();
    performanceInstrumentation.recordRender();

    // Not using cache, so we're not displaying cached
    this.setIsDisplayingCached(false);
    this.setCachedDrawCommand(null);

    // Cancel progressive rendering if active
    if (this.progressiveRenderAnimationFrame !== null) {
      cancelAnimationFrame(this.progressiveRenderAnimationFrame);
      this.progressiveRenderAnimationFrame = null;
      this.setIsProgressiveRendering(false);
    }

    // Show loading bar (if not already shown by scheduleRender)
    showLoadingBar();

    // Update pixel ratio based on zoom level for better quality when zoomed in
    updatePixelRatio(canvas, params.zoom);

    // Check if multi-resolution rendering is enabled
    const multiResolutionManager = this.getMultiResolutionManager();
    const useMultiResolution = multiResolutionManager && multiResolutionManager.isEnabled;

    if (useMultiResolution) {
      // Multi-resolution rendering: render low-res first, then high-res
      this.renderFractalMultiResolution(regl, canvas, currentFractalModule, params);
    } else {
      // Standard single-resolution rendering
      this.renderFractalStandard(regl, canvas, currentFractalModule, params);
    }

    this.setNeedsRender(false); // Render complete (renderFractal handles its own render call)
    this.setIsDisplayingCached(false); // Not displaying cached frame

    // Cache the rendered frame after a short delay to ensure it's fully rendered
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.cacheCurrentFrame();
        setTimeout(() => {
          hideLoadingBar();
        }, 100);
      });
    });
  }

  /**
   * Render fractal at standard (full) resolution
   * @private
   */
  renderFractalStandard(regl, canvas, currentFractalModule, params) {
    // Try to use offscreen rendering if available (non-blocking)
    const offscreenRenderer = this.getOffscreenRenderer();
    if (offscreenRenderer && offscreenRenderer.isOffscreenAvailable()) {
      this.renderFractalOffscreen(offscreenRenderer, currentFractalModule, params);
      return;
    }

    // Fallback to regular rendering on main thread
    this.renderFractalMainThread(regl, canvas, currentFractalModule, params);
  }

  /**
   * Render fractal using OffscreenCanvas (non-blocking)
   * @private
   */
  async renderFractalOffscreen(offscreenRenderer, currentFractalModule, params) {
    // Apply adaptive quality adjustments if enabled
    const adaptiveQualityManager = this.getAdaptiveQualityManager();
    let adjustedParams = params;
    if (adaptiveQualityManager) {
      const adjustedIterations = adaptiveQualityManager.getAdjustedIterations(params.iterations);
      adjustedParams = {
        ...params,
        iterations: adjustedIterations,
      };
    }

    // Record frame time before rendering
    const frameStartTime = performance.now();

    // Prepare options for offscreen rendering
    const offscreenCapabilities = offscreenRenderer.getOffscreenCapabilities();
    const offscreenUBO = offscreenRenderer.offscreenUBO;
    const options = {
      webglCapabilities: offscreenCapabilities,
      ubo: offscreenUBO,
    };

    try {
      // Render to offscreen canvas and transfer to main canvas
      await offscreenRenderer.renderAndDisplay(currentFractalModule, adjustedParams, options);

      // Record frame time and update adaptive quality
      const frameEndTime = performance.now();
      const frameTime = frameEndTime - frameStartTime;

      if (adaptiveQualityManager) {
        adaptiveQualityManager.recordFrameTime(frameTime);
        adaptiveQualityManager.updateQuality();
      }

      performanceInstrumentation.recordFrameTime(frameTime, null);

      // Update predictive rendering with current parameters
      const predictiveRenderingManager = this.getPredictiveRenderingManager();
      if (predictiveRenderingManager) {
        predictiveRenderingManager.updateVelocity(params);
        this.schedulePredictiveRendering();
      }
    } catch (error) {
      if (error.message !== 'Render cancelled') {
        console.error('[OffscreenCanvas] Render failed, falling back to main thread:', error);
        // Fallback to main thread rendering
        const regl = this.getRegl();
        const canvas = this.getCanvas();
        if (regl && canvas) {
          this.renderFractalMainThread(regl, canvas, currentFractalModule, params);
        }
      }
    }
  }

  /**
   * Render fractal on main thread (fallback)
   * @private
   */
  renderFractalMainThread(regl, canvas, currentFractalModule, params) {
    // Clear the canvas before rendering
    regl.clear({
      color: [0, 0, 0, 1],
      depth: 1,
    });

    // Apply adaptive quality adjustments if enabled
    const adaptiveQualityManager = this.getAdaptiveQualityManager();
    let adjustedParams = params;
    if (adaptiveQualityManager) {
      const adjustedIterations = adaptiveQualityManager.getAdjustedIterations(params.iterations);
      adjustedParams = {
        ...params,
        iterations: adjustedIterations,
      };
    }

    // Call the fractal's render function to create draw command
    const webglCapabilities = this.getWebGLCapabilities();
    const ubo = this.getFractalParamsUBO();

    let drawFractal;
    if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
      drawFractal = currentFractalModule.render(regl, adjustedParams, canvas, {
        webglCapabilities,
        ubo,
      });
    } else {
      drawFractal = currentFractalModule.render(regl, adjustedParams, canvas);
    }

    this.setDrawFractal(drawFractal);

    // Record frame time before rendering
    const frameStartTime = performance.now();
    const gpuTimer = this.getGPUTimer();
    const gpuQueryId = gpuTimer ? gpuTimer.beginQuery('renderFractal') : -1;

    // Execute the draw command
    if (drawFractal) {
      drawFractal();
    }

    // End GPU query if started
    if (gpuTimer && gpuQueryId !== -1) {
      gpuTimer.endQuery(gpuQueryId);
    }

    // Record frame time and update adaptive quality
    const frameEndTime = performance.now();
    const cpuFrameTime = frameEndTime - frameStartTime;

    // Try to get GPU timing (may not be available immediately)
    let gpuFrameTime = null;
    if (gpuTimer && gpuQueryId !== -1) {
      const results = gpuTimer.pollQueries();
      const result = results.find((r) => r.queryId === gpuQueryId);
      if (result && result.gpuTime !== null) {
        gpuFrameTime = result.gpuTime;
      }
    }

    // Use GPU time if available, otherwise fall back to CPU time
    const frameTime = gpuFrameTime !== null ? gpuFrameTime : cpuFrameTime;

    if (adaptiveQualityManager) {
      adaptiveQualityManager.recordFrameTime(frameTime);
      adaptiveQualityManager.updateQuality();
    }

    performanceInstrumentation.recordFrameTime(frameTime, gpuFrameTime);

    // Update predictive rendering with current parameters
    const predictiveRenderingManager = this.getPredictiveRenderingManager();
    if (predictiveRenderingManager) {
      predictiveRenderingManager.updateVelocity(params);
      this.schedulePredictiveRendering();
    }
  }

  /**
   * Render fractal using multi-resolution approach
   * Renders at low resolution first, then upgrades to high resolution
   * @private
   */
  renderFractalMultiResolution(regl, canvas, currentFractalModule, params) {
    const multiResolutionManager = this.getMultiResolutionManager();
    const webglCapabilities = this.getWebGLCapabilities();
    const adaptiveQualityManager = this.getAdaptiveQualityManager();

    // Apply adaptive quality adjustments if enabled
    let adjustedParams = params;
    if (adaptiveQualityManager) {
      const adjustedIterations = adaptiveQualityManager.getAdjustedIterations(params.iterations);
      adjustedParams = {
        ...params,
        iterations: adjustedIterations,
      };
    }

    const fullWidth = canvas.width;
    const fullHeight = canvas.height;
    const { width: lowWidth, height: lowHeight } = multiResolutionManager.getLowResDimensions(
      fullWidth,
      fullHeight
    );

    // Cleanup previous framebuffers
    multiResolutionManager.cleanup();

    // Create low-resolution framebuffer
    const lowResFramebuffer = createOptimizedFramebuffer(
      regl,
      lowWidth,
      lowHeight,
      webglCapabilities
    );
    multiResolutionManager.lowResFramebuffer = lowResFramebuffer;

    // Render to low-res framebuffer
    // IMPORTANT: Pass the actual canvas (not a temp canvas) so uResolution uniform uses correct dimensions
    // We'll override the viewport when rendering to the low-res framebuffer
    const ubo = this.getFractalParamsUBO();
    let drawFractal;
    if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
      drawFractal = currentFractalModule.render(regl, adjustedParams, canvas, {
        webglCapabilities,
        ubo,
      });
    } else {
      drawFractal = currentFractalModule.render(regl, adjustedParams, canvas);
    }

    // Render to low-res framebuffer
    // Pass actual canvas so uResolution uniform is correct (full resolution for coordinate calculations)
    // The viewport needs to match the framebuffer size (low-res) for correct rendering
    lowResFramebuffer.use(() => {
      regl.clear({
        color: [0, 0, 0, 1],
        depth: 1,
      });
      // Override viewport to match framebuffer size (the draw command's viewport is for full-res)
      const gl = regl._gl;
      const previousViewport = gl.getParameter(gl.VIEWPORT);
      gl.viewport(0, 0, lowWidth, lowHeight);
      if (drawFractal) {
        drawFractal();
      }
      // Restore previous viewport (though framebuffer.use() will handle cleanup)
      gl.viewport(...previousViewport);
    });

    // Display low-res frame immediately using displayCachedFrame approach
    const texture = lowResFramebuffer.color[0] || lowResFramebuffer.color;
    const lowResDrawCommand = regl({
      vert: `
        attribute vec2 position;
        varying vec2 vUv;
        void main() {
          vUv = position * 0.5 + 0.5;
          gl_Position = vec4(position, 0, 1);
        }
      `,
      frag: `
        precision highp float;
        uniform sampler2D texture;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(texture, vUv);
        }
      `,
      attributes: {
        position: [-1, -1, 1, -1, -1, 1, 1, 1],
      },
      uniforms: {
        texture: texture,
      },
      viewport: {
        x: 0,
        y: 0,
        width: fullWidth,
        height: fullHeight,
      },
      count: 4,
      primitive: 'triangle strip',
    });

    // Clear canvas and display low-res
    regl.clear({
      color: [0, 0, 0, 1],
      depth: 1,
    });
    lowResDrawCommand();

    multiResolutionManager.currentResolution = 'low';
    multiResolutionManager.isRendering = true;

    // Schedule high-res rendering in background
    if (multiResolutionManager.enableHighRes) {
      const scheduleHighRes = () => {
        // Create high-res framebuffer
        const highResFramebuffer = createOptimizedFramebuffer(
          regl,
          fullWidth,
          fullHeight,
          webglCapabilities
        );
        multiResolutionManager.highResFramebuffer = highResFramebuffer;

        // Recreate draw command for full resolution
        let highResDrawFractal;
        if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
          highResDrawFractal = currentFractalModule.render(regl, adjustedParams, canvas, {
            webglCapabilities,
            ubo,
          });
        } else {
          highResDrawFractal = currentFractalModule.render(regl, adjustedParams, canvas);
        }

        // Record frame time before rendering
        const frameStartTime = performance.now();
        const gpuTimer = this.getGPUTimer();
        const gpuQueryId = gpuTimer ? gpuTimer.beginQuery('multiResolutionHighRes') : -1;

        // Render to high-res framebuffer
        highResFramebuffer.use(() => {
          regl.clear({
            color: [0, 0, 0, 1],
            depth: 1,
          });
          if (highResDrawFractal) {
            highResDrawFractal();
          }
        });

        // End GPU query if started
        if (gpuTimer && gpuQueryId !== -1) {
          gpuTimer.endQuery(gpuQueryId);
        }

        // Record frame time and update adaptive quality
        const frameEndTime = performance.now();
        const cpuFrameTime = frameEndTime - frameStartTime;

        // Try to get GPU timing (may not be available immediately)
        let gpuFrameTime = null;
        if (gpuTimer && gpuQueryId !== -1) {
          const results = gpuTimer.pollQueries();
          const result = results.find((r) => r.queryId === gpuQueryId);
          if (result && result.gpuTime !== null) {
            gpuFrameTime = result.gpuTime;
          }
        }

        // Use GPU time if available, otherwise fall back to CPU time
        const frameTime = gpuFrameTime !== null ? gpuFrameTime : cpuFrameTime;

        if (adaptiveQualityManager) {
          adaptiveQualityManager.recordFrameTime(frameTime);
          adaptiveQualityManager.updateQuality();
        }

        performanceInstrumentation.recordFrameTime(frameTime, gpuFrameTime);

        // Display high-res frame
        const highResTexture = highResFramebuffer.color[0] || highResFramebuffer.color;
        const highResDrawCommand = regl({
          vert: `
            attribute vec2 position;
            varying vec2 vUv;
            void main() {
              vUv = position * 0.5 + 0.5;
              gl_Position = vec4(position, 0, 1);
            }
          `,
          frag: `
            precision highp float;
            uniform sampler2D texture;
            varying vec2 vUv;
            void main() {
              gl_FragColor = texture2D(texture, vUv);
            }
          `,
          attributes: {
            position: [-1, -1, 1, -1, -1, 1, 1, 1],
          },
          uniforms: {
            texture: highResTexture,
          },
          viewport: {
            x: 0,
            y: 0,
            width: fullWidth,
            height: fullHeight,
          },
          count: 4,
          primitive: 'triangle strip',
        });

        regl.clear({
          color: [0, 0, 0, 1],
          depth: 1,
        });
        highResDrawCommand();

        multiResolutionManager.currentResolution = 'high';
        multiResolutionManager.isRendering = false;

        // Store high-res draw command
        this.setDrawFractal(highResDrawFractal);

        // Update predictive rendering
        const predictiveRenderingManager = this.getPredictiveRenderingManager();
        if (predictiveRenderingManager) {
          predictiveRenderingManager.updateVelocity(params);
          this.schedulePredictiveRendering();
        }

        // Cleanup low-res framebuffer
        if (lowResFramebuffer) {
          // regl framebuffers throw on double-destroy; guard explicitly.
          if (!lowResFramebuffer.__fractalaiDestroyed) {
            lowResFramebuffer.__fractalaiDestroyed = true;
            try {
              lowResFramebuffer.destroy();
            } catch (_error) {
              // Ignore cleanup errors
            }
          }
          multiResolutionManager.lowResFramebuffer = null;
        }
      };

      // Schedule high-res rendering
      if (typeof requestIdleCallback !== 'undefined') {
        multiResolutionManager.highResRenderId = requestIdleCallback(scheduleHighRes, {
          timeout: multiResolutionManager.highResDelay,
        });
      } else {
        multiResolutionManager.highResRenderId = setTimeout(
          scheduleHighRes,
          multiResolutionManager.highResDelay
        );
      }
    }

    // Store draw command for low-res (will be replaced by high-res)
    this.setDrawFractal(drawFractal);
  }

  /**
   * Display a cached frame
   * @param {Object} framebuffer - Cached framebuffer
   */
  displayCachedFrame(framebuffer) {
    const regl = this.getRegl();
    const canvas = this.getCanvas();

    if (!regl || !framebuffer || !canvas) return;

    // Clear the canvas first to prevent background bleed-through
    regl.clear({
      color: [0, 0, 0, 1],
      depth: 1,
    });

    // Create draw command to display the cached framebuffer
    // Use the texture from the framebuffer
    const texture = framebuffer.color[0] || framebuffer.color;

    const cachedDrawCommand = regl({
      vert: `
        attribute vec2 position;
        varying vec2 vUv;
        void main() {
          vUv = position * 0.5 + 0.5;
          gl_Position = vec4(position, 0, 1);
        }
      `,
      frag: `
        precision highp float;
        uniform sampler2D texture;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(texture, vUv);
        }
      `,
      attributes: {
        position: [-1, -1, 1, -1, -1, 1, 1, 1],
      },
      uniforms: {
        texture: texture,
      },
      viewport: {
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
      },
      count: 4,
      primitive: 'triangle strip',
    });

    this.setCachedDrawCommand(cachedDrawCommand);
    this.setIsDisplayingCached(true);
    this.setNeedsRender(true); // Mark that we need to render this cached frame
    // Render immediately so cached frame appears right away
    if (cachedDrawCommand) {
      cachedDrawCommand();
    }
  }

  /**
   * Cache the current rendered frame
   */
  cacheCurrentFrame() {
    const regl = this.getRegl();
    const canvas = this.getCanvas();
    const drawFractal = this.getDrawFractal();

    if (!drawFractal || !regl || !canvas) return;

    // Create optimized framebuffer to capture the current frame
    // Uses half-float textures when available for 2x memory savings
    const width = canvas.width;
    const height = canvas.height;
    const webglCapabilities = this.getWebGLCapabilities();

    const framebuffer = createOptimizedFramebuffer(regl, width, height, webglCapabilities);

    // Render to framebuffer using regl context
    framebuffer.use(() => {
      if (drawFractal) {
        drawFractal();
      }
    });

    // Store in cache
    this.frameCache.cacheFrame(canvas, this.getCurrentFractalType(), this.getParams(), framebuffer);
  }

  /**
   * Start the animation loop
   */
  startAnimation() {
    if (this.animationFrameId !== null) {
      return; // Already running
    }

    const animate = () => {
      this.animationFrameId = requestAnimationFrame(animate);

      // Increment frame counter (FPS calculation moved to separate interval)
      incrementFrameCount();

      // Only render when necessary:
      // 1. When progressive rendering is active (needs continuous updates)
      // 2. When explicitly marked as needing a render (one-time render)
      const shouldRender = this.getNeedsRender() || this.getIsProgressiveRendering();

      if (shouldRender) {
        // Render cached frame or fractal
        if (this.getIsDisplayingCached() && this.getCachedDrawCommand()) {
          this.getCachedDrawCommand()();
        } else if (this.getDrawFractal()) {
          this.getDrawFractal()();
        }

        // Reset needsRender flag after rendering (progressive rendering will keep setting it)
        if (!this.getIsProgressiveRendering()) {
          this.setNeedsRender(false);
          // If we were displaying a cached frame, we've now rendered it once, so stop
          if (this.getIsDisplayingCached()) {
            this.setIsDisplayingCached(false);
          }
        }
      }
    };

    this.animationFrameId = requestAnimationFrame(animate);
  }

  /**
   * Stop the animation loop
   */
  stopAnimation() {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  /**
   * Cancel progressive rendering
   */
  cancelProgressiveRender() {
    if (this.progressiveRenderAnimationFrame !== null) {
      cancelAnimationFrame(this.progressiveRenderAnimationFrame);
      this.progressiveRenderAnimationFrame = null;
      this.setIsProgressiveRendering(false);
    }
  }

  /**
   * Schedule predictive rendering of likely next views
   * Uses requestIdleCallback to pre-render in background
   */
  schedulePredictiveRendering() {
    const predictiveRenderingManager = this.getPredictiveRenderingManager();
    if (!predictiveRenderingManager || !predictiveRenderingManager.isEnabled) {
      return;
    }

    // Don't schedule if already pre-rendering
    if (predictiveRenderingManager.isPreRendering) {
      return;
    }

    const regl = this.getRegl();
    const lumaDevice = this.getLumaDevice ? this.getLumaDevice() : null;
    const canvas = this.getCanvas();
    const currentFractalModule = this.getCurrentFractalModule();
    const params = this.getParams();
    const fractalType = this.getCurrentFractalType();

    if ((!regl && !lumaDevice) || !canvas || !currentFractalModule) {
      return;
    }
    if (lumaDevice && currentFractalModule.renderLuma) {
      // Predictive rendering currently relies on regl framebuffers; skip for luma path.
      return;
    }
    if (!regl || !currentFractalModule.render) {
      return;
    }

    // Predict next views
    const predictions = predictiveRenderingManager.predictNextViews(params, fractalType);
    if (predictions.length === 0) {
      return;
    }

    // Add predictions to queue
    predictions.forEach((prediction) => {
      predictiveRenderingManager.addPrediction(prediction);
    });

    // Schedule pre-rendering in background
    const preRenderNext = () => {
      const prediction = predictiveRenderingManager.getNextPrediction();
      if (!prediction) {
        predictiveRenderingManager.isPreRendering = false;
        return;
      }

      const { params: predictedParams, viewKey } = prediction;

      // Check if already cached
      const cached = this.frameCache.getCachedFrame(canvas, fractalType, predictedParams, regl);

      if (cached && cached.framebuffer) {
        // Already cached, mark as completed
        predictiveRenderingManager.markCompleted(viewKey);
        // Continue with next prediction
        if (typeof requestIdleCallback !== 'undefined') {
          requestIdleCallback(preRenderNext, { timeout: 100 });
        } else {
          setTimeout(preRenderNext, 16);
        }
        return;
      }

      // Pre-render the predicted view
      try {
        const webglCapabilities = this.getWebGLCapabilities();
        const ubo = this.getFractalParamsUBO();
        const adaptiveQualityManager = this.getAdaptiveQualityManager();

        // Apply adaptive quality if enabled
        let adjustedParams = predictedParams;
        if (adaptiveQualityManager) {
          const adjustedIterations = adaptiveQualityManager.getAdjustedIterations(
            predictedParams.iterations
          );
          adjustedParams = {
            ...predictedParams,
            iterations: adjustedIterations,
          };
        }

        // Create draw command for predicted view
        let drawFractal;
        if (currentFractalModule.render.length >= 4 || (webglCapabilities?.isWebGL2 && ubo)) {
          drawFractal = currentFractalModule.render(regl, adjustedParams, canvas, {
            webglCapabilities,
            ubo,
          });
        } else {
          drawFractal = currentFractalModule.render(regl, adjustedParams, canvas);
        }

        if (drawFractal) {
          // Render to framebuffer and cache
          const width = canvas.width;
          const height = canvas.height;
          const framebuffer = createOptimizedFramebuffer(regl, width, height, webglCapabilities);

          framebuffer.use(() => {
            drawFractal();
          });

          // Cache the predicted frame
          this.frameCache.cacheFrame(canvas, fractalType, adjustedParams, framebuffer);
        }

        // Mark prediction as completed
        predictiveRenderingManager.markCompleted(viewKey);
      } catch (error) {
        if (import.meta.env?.DEV) {
          console.warn('[Predictive Rendering] Failed to pre-render view:', error);
        }
        // Remove failed prediction
        predictiveRenderingManager.pendingPredictions.delete(viewKey);
      }

      // Continue with next prediction
      if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(preRenderNext, { timeout: 100 });
      } else {
        setTimeout(preRenderNext, 16);
      }
    };

    predictiveRenderingManager.isPreRendering = true;
    if (typeof requestIdleCallback !== 'undefined') {
      requestIdleCallback(preRenderNext, { timeout: 100 });
    } else {
      setTimeout(preRenderNext, 16);
    }
  }

  /**
   * Cleanup resources
   */
  cleanup() {
    this.stopAnimation();
    this.cancelProgressiveRender();
    // Note: Worker pool cleanup is handled by appState.cleanup()
  }
}
