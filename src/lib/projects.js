/**
 * The videos a project page shows: its playlist, found by exact title.
 *
 * A project with no playlist yet, or one left empty once Shorts are taken
 * out, gets `playlist: null`, and the page shows its empty state rather than
 * a heading over nothing.
 */
import { matches } from './playlists.js';

/**
 * @typedef {{ id: string, title: string, thumbnail: string, viewCount: number, publishedAt: string }} Video
 * @typedef {{ id: string, slug: string, title: string, videoIds: string[] }} ArrangedPlaylist
 *
 * @param {{ videos: Video[], playlists: ArrangedPlaylist[] }} data  playlists already arranged, so each has its slug
 * @param {string | undefined} title
 * @param {{ limit: number, exclude: string[] }} options
 * @returns {{ playlist: { slug: string, title: string, total: number } | null, videos: Video[] }}
 */
export function projectVideos({ videos, playlists }, title, { limit, exclude }) {
  const none = { playlist: null, videos: [] };
  const playlist = title ? playlists.find((p) => matches(title, p)) : undefined;
  if (!playlist) return none;

  const excluded = new Set(playlists
    .filter((p) => exclude.some((entry) => matches(entry, p)))
    .flatMap((p) => p.videoIds));
  const byId = new Map(videos.map((v) => [v.id, v]));
  const kept = playlist.videoIds
    .filter((id) => !excluded.has(id))
    .flatMap((id) => (byId.has(id) ? [byId.get(id)] : []));

  if (kept.length === 0) return none;
  return {
    playlist: { slug: playlist.slug, title: playlist.title, total: kept.length },
    videos: kept.slice(0, limit),
  };
}
