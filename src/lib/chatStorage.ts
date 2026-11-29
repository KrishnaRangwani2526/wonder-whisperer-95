export function chatStorageKey(userId: string | null): string {
  return userId ? `wc.chat.v2:user:${encodeURIComponent(userId)}` : "wc.chat.v2:guest";
}