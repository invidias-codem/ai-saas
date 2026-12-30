'use client';

import { useState } from 'react';
import { Signature } from '@/components/marketing/weaver/identity';
import { venueExample } from '@/components/marketing/weaver/modelExample';
import s from './models.module.css';

export function EvidenceDemo() {
  const [confirmed, setConfirmed] = useState(false);
  const [evidence, setEvidence] = useState(false);
  const [permissions, setPermissions] = useState(false);
  const sample = venueExample(confirmed);
  return (
    <div className={s.demo} data-evidence={evidence} data-confirmed={confirmed}>
      <div className={s.actions} role="group" aria-label="Explore the example">
        <button type="button" aria-pressed={evidence} onClick={() => setEvidence(!evidence)}>
          {evidence ? 'Hide evidence' : 'Show evidence'}
        </button>
        <button type="button" aria-pressed={confirmed} onClick={() => setConfirmed(!confirmed)}>
          {confirmed ? 'Restore the note' : 'Change one fact'}
        </button>
        <button type="button" aria-expanded={permissions} aria-controls="permission-check" onClick={() => setPermissions(!permissions)}>
          {permissions ? 'Hide permissions' : 'Check permissions'}
        </button>
      </div>
      <div className={s.conversation} aria-live="polite" aria-atomic="true">
        <div className={s.note}>
          <span>Stargazing · Original plan</span>
          <p>Friday, 9 PM · Courtyard</p>
          <span>Latest note</span>
          <p><mark>{sample.note}</mark></p>
        </div>
        <svg className={s.bridge} aria-hidden="true" viewBox="0 0 132 136" preserveAspectRatio="none">
          <path d="M0 18 C65 18 67 42 132 42" />
          <path className={s.venue} pathLength="100" d="M0 70 C60 70 65 72 132 72" />
          <path pathLength="100" strokeDasharray="40 20 40" d="M0 114 C60 114 67 98 132 98" />
        </svg>
        <div className={s.chat}>
          <span>You</span>
          <p>It might rain. Can you tell everyone we’re meeting at the library?</p>
          <span><Signature />Weaver · Suggested draft</span>
          <p><mark>{sample.reply}</mark></p>
        </div>
        {evidence && (
          <ul className={s.legend} aria-label="What the three threads mean">
            <li>Time · Friday at 9 PM</li>
            <li>Library · {confirmed ? 'Confirmed' : 'Unconfirmed'}</li>
            <li>Sending · No permission</li>
          </ul>
        )}
        <div className={s.reason}>
          <strong>{sample.status}</strong>
          <p>{evidence ? sample.reason : 'Change the latest note to see which details make it into the draft.'}</p>
        </div>
      </div>
      <div id="permission-check" hidden={!permissions} className={s.permissions}>
        <h3>What still needs approval?</h3>
        <p>Confirm the recipients, the channel and the final wording before sending. A confirmed venue only changes the text. This example has no access to your contacts or messaging apps.</p>
      </div>
    </div>
  );
}
