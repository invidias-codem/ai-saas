import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PageIntro } from '@/components/marketing/weaver/PublicFrame';
import { Invitation } from './Invitation';
import s from './slack.module.css';

export const metadata: Metadata = {
  title: 'Weaver in Slack · Lattice OS',
  description: 'Explore a sample team conversation and review Slack permissions, channel indexing and connection settings.',
};

export default function SlackLandingPage() {
  return (
    <main>
      <PageIntro>{null}</PageIntro>
      <section id="features" className={s.spread} aria-labelledby="invitation-title">
        <div>
          <span className="wv-kicker">Proposed reply policy</span>
          <h2 id="invitation-title">By <em>invitation.</em></h2>
          <p>Change one message to see when Weaver should stay quiet, draft an answer or pause for approval.</p>
          <p>We’re still testing this policy. The current app can respond to a bare mention with a help message.</p>
        </div>
        <Invitation />
      </section>
      <section id="access" className={s.spread} aria-labelledby="access-title">
        <div>
          <span className="wv-kicker">Workspace setup</span>
          <h2 id="access-title">Before you <em>connect.</em></h2>
          <p>Check your workspace rules with an admin. You may see the earlier name Genie in Slack commands.</p>
          <Link href="/en/privacy#policy-7">Slack and your data <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <div className={s.access}>
          <h3>What the app requests</h3>
          <p>The app requests access to mentions, direct conversations with the app and member information. It also asks to post messages, add reactions, run commands and use Slack’s assistant features.</p>
          <h3>Channel memory</h3>
          <p>Where the app has access, it can use recent messages for context. Admins can opt a channel into indexing with <code>/genie index</code>. Indexing can save message text and search data. <code>/genie stop-indexing</code> stops new entries and leaves earlier ones in place.</p>
          <h3>Disconnecting</h3>
          <p>Request disconnection in Settings and confirm removal with your Slack admin. For questions about retention or deletion of existing data, <Link href="/en/support#message">contact Support</Link>.</p>
          <details>
            <summary>Continue to Slack setup</summary>
            <p>Sign in to Lattice OS, then check the workspace and the permissions Slack shows you. Only approve if you’re authorized to install the app.</p>
            <a className="wv-primary" href="/api/integrations/slack/auth">Review in Slack <ArrowRight size={16} aria-hidden="true" /></a>
          </details>
        </div>
      </section>
    </main>
  );
}
