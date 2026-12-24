// No first-party job binds these raw provider IDs to a principal.
// Keep a uniform response without instantiating a provider or resolving the ID.
export async function GET() {
  return Response.json({ error: 'Prediction unavailable' }, {
    status: 404, headers: { 'Cache-Control': 'private, no-store' },
  });
}
