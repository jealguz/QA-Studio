declare module 'jmuxer' {
  export default class JMuxer {
    constructor(options: {
      node: string | HTMLVideoElement;
      mode?: 'both' | 'audio' | 'video';
      flushingTime?: number;
      fps?: number;
      debug?: boolean;
      clearBuffer?: boolean;
      onReady?: () => void;
      onError?: (data: unknown) => void;
    });
    feed(data: { video?: Uint8Array; audio?: Uint8Array; duration?: number }): void;
    destroy(): void;
  }
}