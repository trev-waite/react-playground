type Env = { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  // Cloudflare serves matches directly. Its 404 page inherits the requested URL's cache headers.
  async fetch(request: Request, env: Env): Promise<Response> {
    const page = await env.ASSETS.fetch(request);
    const response = new Response(page.body, page);
    response.headers.set("Cache-Control", "no-store");
    return response;
  },
};
