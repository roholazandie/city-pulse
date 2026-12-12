import { after } from "node:test";

type Handler = (url: URL, init: RequestInit | undefined) => Response | undefined | Promise<Response | undefined>;

/**
 * Replaces global fetch for one test file. Each handler gets the URL and returns a Response,
 * or undefined to pass; a request nothing handles fails the test loudly, so no test ever
 * reaches the real internet.
 */
export function stubFetch(...handlers: Handler[]) {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url.href);
    for (const h of handlers) {
      const res = await h(url, init ?? (input instanceof Request ? { method: input.method, body: await input.text() } : undefined));
      if (res) return res;
    }
    throw new Error(`unexpected fetch in test: ${url.href}`);
  }) as typeof fetch;
  after(() => {
    globalThis.fetch = real;
  });
  return calls;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
