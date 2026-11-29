export const MESSAGE_MAX_LENGTH = 2000;
export type ConversationRole = 'buyer' | 'seller';
export type ConversationStatus = 'open' | 'closed' | 'blocked';

export interface Conversation {
  id: string;
  listingTitle: string;
  listingSlug: string | null;
  role: ConversationRole;
  counterpartName: string;
  status: ConversationStatus;
  updatedAt: string;
}

export interface ThreadSummary extends Conversation {
  lastMessage: string | null;
}

export interface ThreadMessage {
  id: string;
  body: string;
  createdAt: string;
  sentByMe: boolean;
}

export interface InboxPage {
  items: ThreadSummary[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface MessagePage {
  conversation: Conversation;
  messages: ThreadMessage[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface MessageInput {
  body: string;
  idempotency_key: string;
}

export interface MessageResult {
  conversationId: string;
  message: ThreadMessage;
  replayed?: boolean;
}
