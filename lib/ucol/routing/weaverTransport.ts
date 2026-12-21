export const conversationEndpoint = '/api/weaver/conversation';
export type Operation = 'chat' | 'attach' | 'sign' | 'approval' | 'generate';

export function operationHeaders(operation: Operation) {
  return { 'X-Weaver-Operation': operation };
}
