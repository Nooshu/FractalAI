/* global Response */

const APEX_HOST = 'fractals.fans';

/**
 * Workers static-asset redirects cannot target another host.
 * www.fractals.fans is a custom domain on this same Worker, so send it to the apex.
 */
export default {
  /**
   * @param {Request} request
   * @param {{ ASSETS: { fetch: (request: Request) => Promise<Response> } }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === `www.${APEX_HOST}`) {
      url.hostname = APEX_HOST;
      return Response.redirect(url.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
