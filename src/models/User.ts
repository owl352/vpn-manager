import type { DocumentWatermark } from '../utils/documentMarker.ts';

export default class User {
  readonly id: number;
  readonly username: string;
  readonly expireAt: Date;
  readonly processedWatermark: DocumentWatermark | null;

  constructor(
    id: number,
    username: string,
    expireAt: Date,
    processedWatermark: DocumentWatermark | null = null,
  ) {
    this.id = id;
    this.username = username;
    this.expireAt = expireAt;
    this.processedWatermark = processedWatermark;
  }
}
