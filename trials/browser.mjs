import assert from "node:assert/strict";

// A very small browser: cookies, redirects and forms.
export class Browser {
  cookies = new Map();

  // Follows redirects like a browser. `stopAt` returns instead of opening an address that starts with it.
  async go(url, { stopAt, ...options } = {}) {
    for (let hop = 0; hop < 20; hop++) {
      if (stopAt && url.startsWith(stopAt)) return { url, status: 0, html: "" };
      const { origin, host } = new URL(url);
      const jar = this.cookies.get(host) ?? new Map();
      this.cookies.set(host, jar);
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const res = await fetch(url, {
        ...options,
        redirect: "manual",
        headers: { ...options.headers, ...(cookie && { cookie }), ...(options.method === "POST" && { origin }) },
      });
      for (const line of res.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
        if (value === "" || /max-age=0/i.test(line)) jar.delete(name);
        else jar.set(name, value);
      }
      const next = res.headers.get("location");
      if (!next) return { url, status: res.status, html: await res.text() };
      url = new URL(next, url).href;
      options = {};
    }
    throw new Error("Too many redirects");
  }

  submit(page, fields, { form = "kc-form-login", ...options } = {}) {
    const tag = page.html.match(/<form[^>]*>/g)?.find((t) => !form || t.includes(`id="${form}"`));
    const action = tag?.match(/action="([^"]+)"/)?.[1];
    assert(action, `No ${form ?? "form"} at ${page.url}: ${textOf(page)}`);
    return this.go(new URL(unescape(action), page.url).href, {
      ...options,
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  }
}

export const unescape = (s) => s.replaceAll("&amp;", "&");
export const textOf = (page) =>
  page.html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
