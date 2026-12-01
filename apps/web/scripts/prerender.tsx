// Static HTML for the public pages, so crawlers and AI bots read them without JS. Runs after
// `vite build` (the `build` script): dist/index.html becomes `/`, dist/download/index.html `/download`,
// plus dist/llms.txt.
// The copy sits in #prerender beside an empty #root; the live page removes it when it mounts
// (hooks/useDropPrerender.ts). No hydration: the app's lazy routes would suspend to a blank screen.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";

import { headFor, llmsTxt, type PrerenderedPath } from "@/components/landing/seo";
import { DownloadView } from "@/pages/download";
import { LandingView } from "@/pages/landingPage";

const PAGES: { path: PrerenderedPath; file: string; page: JSX.Element }[] = [
  { path: "/", file: "dist/index.html", page: <LandingView /> },
  { path: "/download", file: "dist/download/index.html", page: <DownloadView signedIn={false} /> },
];

// ponytail: runs after vite-plugin-pwa, so sw.js precaches index.html under the template's revision.
// Harmless while the bundle hash changes with the page; move this into a Vite plugin hook ahead of
// the PWA one if a head-only change must reach installed clients.
const template = readFileSync("dist/index.html", "utf8");

const swap = (html: string, marker: string, value: string) => {
  if (!html.includes(marker)) throw new Error(`prerender: ${marker} not found in dist/index.html`);
  return html.replace(marker, () => value);
};

for (const { path, file, page } of PAGES) {
  const body = renderToString(<StaticRouter location={path}>{page}</StaticRouter>);
  // dist/index.html is also the SPA fallback and the service worker's navigation answer: on any
  // other path, and in the Tauri app, the copy goes before it can paint.
  const guard = `<script>(function(){var p=location.pathname.replace(/\\/+$/,"")||"/";if(window.isTauri||p!==${JSON.stringify(path)})document.getElementById("prerender").remove()})()</script>`;
  let html = swap(template, "<title>Mewki</title>", headFor(path));
  html = swap(
    html,
    '<div id="root"></div>',
    `<div id="prerender">${body}</div>${guard}<div id="root"></div>`,
  );
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  console.log(`prerender: ${path} -> ${file} (${(html.length / 1024).toFixed(0)} KB)`);
}

writeFileSync("dist/llms.txt", llmsTxt());
console.log("prerender: dist/llms.txt");
