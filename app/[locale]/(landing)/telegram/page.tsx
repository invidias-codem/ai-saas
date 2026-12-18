import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Plus } from 'lucide-react';
import { PageIntro } from '@/components/marketing/weaver/PublicFrame';
import { TELEGRAM_STATUS_URL } from '@/lib/constants/contact';

export const metadata: Metadata = {
  title: 'Weaver on Telegram · Bot offline',
  description: 'The Weaver bot is offline. Get help through Support or read the Lattice OS guides.',
  robots: { index: false },
};

const examples = [
  {
    message: '“Weaver, will this work on my phone?”',
    response: 'Weaver should ask which phone you use and point you to the relevant setup guide. If the guide doesn’t cover your device, Weaver should say so.',
  },
  {
    message: '“I tried Weaver yesterday.”',
    response: 'Weaver should stay quiet. A passing mention in a group chat gives no reason to join the conversation.',
  },
  {
    message: '“Can someone on the team help me?”',
    response: 'Weaver should show you exactly what it would send to Support and wait for your approval. You should be able to edit the message or cancel.',
  },
];

export default async function TelegramPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== 'en') redirect(TELEGRAM_STATUS_URL);

  return (
    <main>
      <PageIntro>{null}</PageIntro>
      <section className="wv-replies" aria-labelledby="reply-heading">
        <div>
          <span className="wv-kicker">Design study</span>
          <h2 id="reply-heading">When should Weaver <em>reply?</em></h2>
          <p>We’re exploring how Weaver could help on Telegram. These examples show the behavior we’re proposing.</p>
        </div>
        <div>
          {examples.map(({ message, response }, index) => (
            <details key={message} open={index === 0}>
              <summary>
                <span>{message}</span>
                <Plus size={19} strokeWidth={1.5} aria-hidden="true" />
              </summary>
              <p>{response}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
