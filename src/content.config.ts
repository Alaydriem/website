import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
// Not `z` from 'astro:content': that re-export is deprecated in Astro 7.
import { z } from 'astro/zod';

const link = z.object({ label: z.string(), href: z.url() });

/**
 * The projects: the homepage band, the rows in the Tools tab, and one page
 * each at src/pages/projects/[slug].astro. The entry id is the slug.
 *
 * The Markdown body is the page prose. The schema is what Hugo could not
 * give: a missing or misspelled field fails the build rather than rendering
 * an empty row.
 */
const projects = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/projects' }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    kicker: z.string(),
    lead: z.string().optional(),
    // A path under public/.
    icon: z.string(),
    // Some marks have wide empty margins and read small in their tile.
    iconScale: z.number().default(1),
    bandLabel: z.string(),
    bandText: z.string(),
    cta: link,
    // The band's button label, when it differs from the page's.
    bandCtaLabel: z.string().optional(),
    // z.url(), not z.string().url(): the latter is deprecated in the zod
    // version Astro 7 ships.
    repo: z.url().optional(),
    href: z.url().optional(),
    platforms: z.array(z.string()).default([]),
    // A token name from src/styles/_tokens.scss. Violet is permitted here only
    // because Bedrock Voice Chat is the product violet belongs to.
    accent: z.string().default('sp-mint'),
    layout: z.enum(['overview', 'paths']),
    // The YouTube playlist whose videos the page shows, by exact title.
    playlist: z.string().optional(),
    weight: z.number().default(100),
    facts: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
    links: z.array(link).default([]),
    features: z.array(z.object({ title: z.string(), text: z.string() })).default([]),
  }),
});

export const collections = { projects };
