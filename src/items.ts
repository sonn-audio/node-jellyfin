import type { JellyfinItem, MediaStream } from './types.js';

const TICKS_PER_SECOND = 10_000_000;

export function ticksToSeconds(ticks: number | undefined): number | undefined {
  return typeof ticks === 'number' && ticks > 0 ? ticks / TICKS_PER_SECOND : undefined;
}

export function secondsToTicks(seconds: number): number {
  return Math.max(0, Math.round(seconds * TICKS_PER_SECOND));
}

export interface ImageRef {
  itemId: string;
  /** Changes with the picture, so an address that carries it can be cached for good. */
  tag: string;
}

/** Whose cover to show for an item: its own, else its album's; undefined when there is neither. */
export function coverOf(item: JellyfinItem): ImageRef | undefined {
  const own = item.ImageTags?.['Primary'];
  if (own) {
    return { itemId: item.Id, tag: own };
  }
  return item.AlbumId && item.AlbumPrimaryImageTag
    ? { itemId: item.AlbumId, tag: item.AlbumPrimaryImageTag }
    : undefined;
}

/** The audio of a track as it is stored; undefined when the item came without its media sources. */
export function audioStreamOf(item: JellyfinItem): MediaStream | undefined {
  return item.MediaSources?.[0]?.MediaStreams?.find((stream) => stream.Type === 'Audio');
}
