import { GlobeIcon, InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FaAndroid, FaApple, FaGooglePlay, FaLinux, FaWindows } from "react-icons/fa";
import { Link } from "react-router-dom";

import { ListGroup, ListRow } from "@/components/kit/list";
import { Bubble } from "@/components/mew/bubble";
import { Mew } from "@/components/mew/mew";
import { fill } from "@/functions/functions";

import { copy } from "./copy";

// android-release.yml uploads the APK under this fixed name too, so "latest" always resolves.
const APK_URL = "https://github.com/mxrqz/Dailify/releases/latest/download/mewki.apk";

const SOON: { key: "ios" | "windows" | "macos" | "linux"; icon: ReactNode }[] = [
  { key: "ios", icon: <FaApple /> },
  { key: "windows", icon: <FaWindows /> },
  { key: "macos", icon: <FaApple /> },
  { key: "linux", icon: <FaLinux /> },
];

const pill = "inline-flex h-8 items-center rounded-xs px-3 text-sm font-semibold";

/** Every platform, Android first with the real download. `signedIn` sends Web to the agenda. */
export function Download({ signedIn }: { signedIn: boolean }) {
  return (
    <section aria-labelledby="download-title" className="px-5 pt-10 pb-16 md:pt-20 md:pb-28">
      <div className="mx-auto flex max-w-3xl flex-col gap-10 md:gap-14">
        <header className="flex flex-col items-center gap-3.5 text-center">
          <h1
            id="download-title"
            className="text-5xl leading-none font-bold tracking-tight text-balance md:text-7xl"
          >
            {copy.title}
          </h1>
          <p className="max-w-105 text-base text-balance text-ink-secondary md:text-lg">
            {copy.sub}
          </p>
        </header>

        <article
          aria-labelledby="download-android"
          className="relative grid gap-6 rounded-lg bg-surface p-6 md:grid-cols-[1fr_--spacing(40)] md:items-end md:p-10"
        >
          <div className="flex flex-col items-start gap-3.5">
            <h2
              id="download-android"
              className="flex items-center gap-2.5 text-3xl font-bold tracking-tight"
            >
              <FaAndroid aria-hidden="true" className="size-7 text-ink-secondary" />
              {copy.android.name}
            </h2>
            <p className="max-w-95 text-base text-ink-secondary">{copy.android.desc}</p>
            <div className="mt-1.5 flex flex-col gap-2">
              <a
                href={APK_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-13 items-center self-start rounded-md bg-brand px-6 text-lg font-semibold text-on-brand transition-[background-color,scale] duration-fast ease-out hover:bg-brand-pressed focus-ring focus-visible:ring-offset-2 active:scale-97"
              >
                {copy.android.button}
              </a>
              <small className="text-sm text-ink-secondary">{copy.android.note}</small>
            </div>
            <p className="flex max-w-105 gap-2 text-sm text-ink-secondary">
              <InfoIcon aria-hidden="true" className="mt-0.5 size-4 flex-none" />
              {copy.android.hint}
            </p>
            <p className="mt-1 inline-flex h-10 items-center gap-2 rounded-sm bg-fill px-3 text-sm text-ink-secondary">
              <FaGooglePlay aria-hidden="true" className="size-4" />
              <span className="font-semibold text-ink">{copy.android.play}</span>
              <span className="rounded-full bg-surface-raised px-2 py-0.5 text-xs font-semibold">
                {copy.soon}
              </span>
            </p>
          </div>
          {/* The one flourish: the Mew asks to come along, sitting on the card's bottom edge. */}
          <div aria-hidden="true" className="-mb-6 flex flex-col items-center gap-2.5 md:-mb-10">
            <Bubble flick="right" tail className="text-base font-semibold whitespace-nowrap">
              {copy.bubble}
            </Bubble>
            <div className="w-28 md:w-36">
              <Mew className="block h-auto w-full" />
            </div>
          </div>
        </article>

        <ListGroup title={copy.others}>
          <ListRow
            icon={<GlobeIcon />}
            label={copy.platforms.web.name}
            sublabel={copy.platforms.web.desc}
            trailing={
              <Link
                to={signedIn ? "/dashboard" : "/login"}
                className={`${pill} bg-brand text-on-brand focus-ring hover:bg-brand-pressed`}
              >
                {copy.open}
              </Link>
            }
          />
          {SOON.map(({ key, icon }) => {
            const p = copy.platforms[key];
            return (
              <ListRow
                key={key}
                icon={icon}
                label={p.name}
                sublabel={p.desc}
                trailing={
                  <button
                    type="button"
                    disabled
                    aria-label={fill(copy.soonLabel, { platform: p.name })}
                    className={`${pill} bg-fill text-ink-secondary`}
                  >
                    {copy.soon}
                  </button>
                }
              />
            );
          })}
        </ListGroup>
      </div>
    </section>
  );
}
