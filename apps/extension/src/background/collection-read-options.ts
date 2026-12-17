export interface CollectionReadOptions {
  signal?: AbortSignal;
  progress?: (state: 'waiting_login' | 'collecting', message: string) => void;
}
