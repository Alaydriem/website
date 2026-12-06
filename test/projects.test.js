import { describe, expect, it } from 'vitest';
import { projectVideos } from '../src/lib/projects.js';

const video = (id) => ({ id, title: `Video ${id}`, thumbnail: '', viewCount: 1, publishedAt: '2026-01-01' });

const data = {
  videos: ['a', 'b', 'c', 'd', 'e', 'f', 's'].map(video),
  playlists: [
    { id: 'PL1', slug: 'bedrock-voice-chat', title: 'Bedrock Voice Chat', videoIds: ['a', 's', 'b', 'c', 'd', 'e'] },
    { id: 'PL2', slug: 'shorts', title: 'Shorts', videoIds: ['s', 'f'] },
    { id: 'PL3', slug: 'only-shorts', title: 'Only Shorts', videoIds: ['s'] },
  ],
};

const options = { limit: 4, exclude: ['Shorts'] };

describe('projectVideos', () => {
  it('takes the playlist in its own order, without Shorts, up to the limit', () => {
    const result = projectVideos(data, 'Bedrock Voice Chat', options);

    expect(result.videos.map((v) => v.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(result.playlist).toEqual({ slug: 'bedrock-voice-chat', title: 'Bedrock Voice Chat', total: 5 });
  });

  it('gives no playlist when none has the title', () => {
    expect(projectVideos(data, 'AMML', options)).toEqual({ playlist: null, videos: [] });
  });

  // A heading over an empty row is worse than the empty state.
  it('gives no playlist when nothing is left once Shorts are taken out', () => {
    expect(projectVideos(data, 'Only Shorts', options)).toEqual({ playlist: null, videos: [] });
  });

  it('gives no playlist when no title is configured', () => {
    expect(projectVideos(data, undefined, options)).toEqual({ playlist: null, videos: [] });
  });
});
