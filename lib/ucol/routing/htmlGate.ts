// Qualification can call the generator with a mocked model. This production
// dispatch path cannot be enabled by an environment flag before settlement exists.
export function unavailableHtml() {
  return Response.json({ error: 'Standalone HTML is unavailable.' }, {
    status: 503, headers: { 'Cache-Control': 'private, no-store' },
  });
}
