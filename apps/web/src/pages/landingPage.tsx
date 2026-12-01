import { Helmet } from "react-helmet-async";

import { copy } from "@/components/landing/copy";
import { BubbleDefs } from "@/components/mew/bubble";
import { SiteHeader } from "@/components/landing/sections/header";
import { Hero } from "@/components/landing/sections/hero";
import { Features } from "@/components/landing/sections/features";
import { World } from "@/components/landing/sections/world";
import { Pricing } from "@/components/landing/sections/pricing";
import { Faq } from "@/components/landing/sections/faq";
import { Cta } from "@/components/landing/sections/cta";
import { Footer } from "@/components/landing/sections/footer";
import { useDropPrerender } from "@/hooks/useDropPrerender";

/** The page as `scripts/prerender.tsx` renders it. */
export function LandingView() {
  return (
    <div className="flex w-full flex-col overflow-x-clip bg-canvas text-ink">
      <BubbleDefs />
      <SiteHeader />
      <main className="flex flex-col">
        <Hero />
        <div id="features" className="scroll-mt-bar">
          <Features />
          <World />
        </div>
        <div id="pricing" className="scroll-mt-bar">
          <Pricing />
        </div>
        <Faq />
        <Cta />
      </main>
      <Footer />
    </div>
  );
}

export default function LandingPage() {
  useDropPrerender();

  return (
    <>
      <Helmet>
        <title>{copy.home.title}</title>
      </Helmet>
      <LandingView />
    </>
  );
}
