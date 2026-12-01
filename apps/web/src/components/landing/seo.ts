import { APP_URL, PLAN_PRICING, QUOTAS, formatPrice } from "@dailify/shared";

import { copy } from "./copy";
import { copy as faq } from "./sections/faq/copy";
import { copy as pricing } from "./sections/pricing/copy";

export const PRERENDERED = { "/": copy.home, "/download": copy.download } as const;
export type PrerenderedPath = keyof typeof PRERENDERED;

const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

// `<` escaped so no string can close the <script> it sits in.
const ldScript = (data: object) =>
  `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;

const organization = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Mewki",
  url: APP_URL,
  logo: `${APP_URL}/icons/icon-512.png`,
};

const application = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Mewki",
  url: APP_URL,
  description: copy.home.description,
  applicationCategory: "ProductivityApplication",
  operatingSystem: "Android, Web",
  inLanguage: "pt-BR",
  // Monthly prices, from the same cents the pricing section shows.
  offers: [
    { name: pricing.plans.free.name, cents: 0 },
    { name: pricing.plans.pro.name, cents: PLAN_PRICING.pro.monthly },
    { name: pricing.plans.max.name, cents: PLAN_PRICING.max.monthly },
  ].map(({ name, cents }) => ({
    "@type": "Offer",
    name,
    price: (cents / 100).toFixed(2),
    priceCurrency: "BRL",
  })),
};

const faqPage = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faq.items.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

const credits = (plan: "free" | "pro" | "max") => QUOTAS.ai.limits[plan];

/** /llms.txt (llmstxt.org), built from the same prices, quotas and FAQ the landing shows. */
export function llmsTxt(): string {
  const { pro, max } = PLAN_PRICING;
  return `# Mewki

> Mewki is a Brazilian (pt-BR) task agenda with an AI assistant, the Mew. You tell it what you need, by text or voice, and it writes the task, puts it on the calendar and reminds you at the right time.

- Web app at ${APP_URL}, and an Android app (APK at ${APP_URL}/download). iOS, Windows, macOS and Linux apps are coming.
- Tasks, recurrence and the calendar are unlimited on every plan; plans differ in monthly AI credits and integrations.
- Free: ${credits("free")} AI credits a month.
- Pro: ${formatPrice(pro.monthly)}/month or ${formatPrice(pro.yearly)}/year, ${credits("pro")} AI credits a month.
- Max: ${formatPrice(max.monthly)}/month or ${formatPrice(max.yearly)}/year, ${credits("max")} AI credits a month.

## Pages

- [Home](${APP_URL}/): what Mewki does, pricing and FAQ (pt-BR)
- [Download](${APP_URL}/download): Android APK and every other platform
- [Plans](${APP_URL}/premium): plan comparison and checkout
- [Terms](${APP_URL}/termos), [Privacy](${APP_URL}/privacidade)

## FAQ (pt-BR)

${faq.items.map(({ q, a }) => `### ${q}\n\n${a}`).join("\n\n")}
`;
}

/** The per-route head tags `scripts/prerender.tsx` writes in place of the template's <title>. */
export function headFor(path: PrerenderedPath): string {
  const { title, description } = PRERENDERED[path];
  const url = `${APP_URL}${path}`;
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    ldScript(organization),
    ldScript(application),
    // The FAQ is on the landing only; structured data must describe the page it sits on.
    ...(path === "/" ? [ldScript(faqPage)] : []),
  ].join("\n    ");
}
