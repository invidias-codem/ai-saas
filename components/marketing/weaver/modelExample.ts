// Authored examples only. A venue update changes the draft, never the permission to send.
export function venueExample(confirmed: boolean) {
  return {
    note: confirmed ? 'The library is confirmed for Friday at 9 PM.' : 'The library might be available if it rains.',
    reply: confirmed
      ? 'Friday’s stargazing meetup has moved to the library. See you there at 9 PM.'
      : 'See you in the courtyard on Friday at 9 PM. We’ll confirm a backup location if it rains.',
    reason: confirmed
      ? 'The library is confirmed, so the draft can name it as the new location.'
      : '“Might be available” leaves the library unconfirmed. The courtyard is still the plan.',
    status: 'Draft only',
  };
}
