import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const html = readFileSync(new URL("index.html", root), "utf8");
const meta = (key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]+)"`).exec(html)?.[1];

test("index.html carries a link preview: title, description, large image", () => {
  for (const key of ["description", "og:title", "og:description", "og:image", "og:url"]) assert.ok(meta(key), `${key} missing`);
  assert.equal(meta("twitter:card"), "summary_large_image");
});

test("the preview image is an absolute URL to a file in public/", () => {
  const image = new URL(meta("og:image")!); // throws if relative: chat apps ignore relative images
  assert.equal(image.protocol, "https:");
  assert.ok(existsSync(new URL(`public${image.pathname}`, root)), `${image.pathname} is not in public/`);
  assert.ok(existsSync(new URL("public/apple-touch-icon.png", root)));
});
