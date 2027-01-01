import { db } from '@/lib/firebaseAdmin';
import { decrypt } from '@/lib/encryption';
import { env } from '@/lib/env';

export function trelloKey() {
  const key = (env.NEXT_PUBLIC_TRELLO_API_KEY || env.TRELLO_API_KEY)?.trim();
  if (!key || !/^[A-Za-z0-9_-]+$/.test(key) || !env.ENCRYPTION_KEY?.trim()) {
    throw new Error('Trello unavailable');
  }
  return key;
}

export class TrelloProviderError extends Error {
  constructor(readonly status: number) { super('Trello request failed'); }
}

export class TrelloClient {
  constructor(private apiKey: string, private token: string) {
    if (!/^[A-Za-z0-9_-]{16,512}$/.test(token)) throw new Error('Invalid credential');
  }

  private async request(path: string, options: RequestInit = {}): Promise<Response> {
    // Trello supports OAuth credentials in the Authorization header. Never
    // follow a redirect or pass provider diagnostics to the application.
    const response = await fetch('https://api.trello.com/1' + path, {
      ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'OAuth oauth_consumer_key="' + this.apiKey + '", oauth_token="' + this.token + '"',
      },
    });
    if (options.method === 'DELETE' && response.status === 401 &&
        (await response.text()).trim() === 'invalid token') return response;
    if (!response.ok) throw new TrelloProviderError(response.status);
    return response;
  }

  async member() {
    const data = await (await this.request('/members/me?fields=username')).json();
    if (typeof data?.id !== 'string' || !data.id || typeof data.username !== 'string' || !data.username) {
      throw new Error('Missing member identity');
    }
    return { id: data.id as string, username: data.username as string };
  }

  async revoke() {
    // Trello requires the token in this resource path. Do not log URLs or errors.
    await this.request('/tokens/' + encodeURIComponent(this.token) + '/', { method: 'DELETE' });
  }

  async getBoards() {
    return (await this.request('/members/me/boards')).json();
  }

  async createCard(listId: string, name: string, desc?: string) {
    return (await this.request('/cards', { method: 'POST', body: JSON.stringify({ idList:listId, name, desc }) })).json();
  }
}

export function trelloRecord(userId: string) {
  return db.collection('users').doc(userId).collection('integrations').doc('trello');
}

export async function getTrelloClientForUser(userId: string): Promise<TrelloClient | null> {
  const row = (await trelloRecord(userId).get()).data();
  if (!row?.accessToken || row.isConnected !== true || row.revocationPending) return null;
  return new TrelloClient(trelloKey(), decrypt(row.accessToken));
}
