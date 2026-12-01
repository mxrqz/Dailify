import { APP_URL, PLAN_PRICING, formatPrice } from "@dailify/shared";
import { describe, expect, it } from "vitest";

import { copy } from "./copy";
import { headFor, llmsTxt } from "./seo";
import { copy as faq } from "./sections/faq/copy";

const ld = (head: string) =>
  [...head.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(
    ([, json]): unknown => JSON.parse(json),
  );

describe("llmsTxt", () => {
  it("states the current prices and the whole FAQ", () => {
    const txt = llmsTxt();
    expect(txt).toContain(`${formatPrice(PLAN_PRICING.pro.monthly)}/month`);
    for (const { q } of faq.items) expect(txt).toContain(`### ${q}`);
  });
});

describe("headFor", () => {
  it("points the canonical and og:url at the route", () => {
    expect(headFor("/download")).toContain(`<link rel="canonical" href="${APP_URL}/download" />`);
    expect(headFor("/")).toContain(`<meta property="og:url" content="${APP_URL}/" />`);
  });

  it("uses the route's title and description", () => {
    const head = headFor("/download");
    expect(head).toContain(`<title>${copy.download.title}</title>`);
    expect(head).toContain(`content="${copy.download.description}"`);
  });

  it("builds the FAQPage from the landing FAQ, on the landing only", () => {
    const home = ld(headFor("/"));
    expect(home).toContainEqual(
      expect.objectContaining({
        "@type": "FAQPage",
        mainEntity: faq.items.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      }),
    );
    expect(ld(headFor("/download")).map((d) => JSON.stringify(d))).not.toContainEqual(
      expect.stringContaining("FAQPage"),
    );
  });

  it("lists the plans as BRL offers in reais", () => {
    expect(JSON.stringify(ld(headFor("/")))).toContain(
      '{"@type":"Offer","name":"Pro","price":"9.90","priceCurrency":"BRL"}',
    );
  });
});
