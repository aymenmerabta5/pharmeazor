import type * as React from "react";
import { LandingClose } from "./components/landing-close";
import { LandingCounter } from "./components/landing-counter";
import { LandingEvidence } from "./components/landing-evidence";
import { LandingFooter } from "./components/landing-footer";
import { LandingHeaderConnected } from "./landing-header-connected";
import { LandingHero } from "./components/landing-hero";
import { LandingPlans } from "./components/landing-plans";
import { LandingScope } from "./components/landing-scope";

/**
 * The public home page.
 *
 * Six screens: the promise and the product, the anatomy of a cited answer,
 * the counter questions, the limits, the plans, and one closing action. The
 * header and footer are the only shared chrome; every section owns its own
 * composition. This shell stays on the server: only the header's account
 * controls and the animated sections are client components.
 */
export function HomePage({ signedIn }: { signedIn: boolean }): React.JSX.Element {
  return (
    <div className="ph-surface ph-landing">
      <LandingHeaderConnected />
      <main>
        <LandingHero signedIn={signedIn} />
        <LandingEvidence />
        <LandingCounter />
        <LandingScope />
        <LandingPlans />
        <LandingClose />
      </main>
      <LandingFooter signedIn={signedIn} />
    </div>
  );
}
