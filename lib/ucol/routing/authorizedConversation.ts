import { readStyle, type Style } from './weaverStyle';

// Internal handoff only. Network headers and JSON cannot construct this class.
// Each downstream handler independently authenticates the request as well.
export class AuthorizedConversation extends Request {
  readonly style: Style;
  constructor(request: Request, readonly scope: {
    owner: string; conversationId: string; workspaceId: string; profileId: string | null;
  }) {
    super(request);
    this.style = readStyle(request.headers.get('X-Weaver-Style'));
  }
}
