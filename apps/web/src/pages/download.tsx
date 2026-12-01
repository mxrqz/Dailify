import { Helmet } from "react-helmet-async";

import { copy } from "@/components/landing/copy";
import { BubbleDefs } from "@/components/mew/bubble";
import { Download } from "@/components/landing/sections/download";
import { Footer } from "@/components/landing/sections/footer";
import { SiteHeader } from "@/components/landing/sections/header";
import { useDropPrerender } from "@/hooks/useDropPrerender";
import { useSession } from "@/lib/auth";

/** The page as `scripts/prerender.tsx` renders it: props only. */
export function DownloadView({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="flex w-full flex-col overflow-x-clip bg-canvas text-ink">
      <BubbleDefs />
      <SiteHeader />
      <main className="flex flex-col">
        <Download signedIn={signedIn} />
      </main>
      <Footer />
    </div>
  );
}

export default function DownloadPage() {
  const signedIn = !!useSession().data;
  useDropPrerender();

  return (
    <>
      <Helmet>
        <title>{copy.download.title}</title>
      </Helmet>
      <DownloadView signedIn={signedIn} />
    </>
  );
}
