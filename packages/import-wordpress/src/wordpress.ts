import type { FetchResult } from "./fetch.ts";

// A WordPress site as the importer sees it, whether it was read from its public address or from a
// file it exported. Only what's here comes across: an export file also has people's email addresses,
// usernames and IP addresses, and neither reader takes those.

/** What was read from WordPress, before any of it is stored. */
export interface WordPressSite {
  /** Its address, without a slash at the end. */
  root: string;
  title: string;
  tagline: string;
  timezone?: string;
  /** Hours from UTC, when it has no named time zone. */
  hours?: number;
  logo?: number;
  icon?: number;
  categories: WpItem[];
  tags: WpItem[];
  pages: WpItem[];
  posts: WpItem[];
  media: WpMedia[];
  /** Null when the site keeps them to itself. */
  users: WpUser[] | null;
  comments(): Promise<WpComment[] | null>;
  /** Its home page, for the menu. Null when it can't be reached. */
  home(): Promise<FetchResult | null>;
  /** What Advanced Custom Fields said about its fields, by name. Only in a file. */
  oldFields?: Record<string, OldField>;
  /** Whether what isn't published there came along too. */
  complete: boolean;
  /** What the owner should know about what was read. */
  notes: string[];
}

export interface WpItem {
  /** A category or tag a file only mentions has no number, so it goes by its slug. */
  id: number | string;
  link: string;
  slug: string;
  /** `publish` was public there. Anything else arrives as a draft. */
  status?: string;
  title?: { rendered: string };
  name?: string;
  description?: string;
  content?: { rendered: string };
  excerpt?: { rendered: string };
  date?: string;
  date_gmt?: string;
  featured_media?: number;
  categories?: (number | string)[];
  tags?: (number | string)[];
  parent?: number;
  author?: number;
  comment_status?: string;
  /** Its custom fields, as WordPress stored them. Only in a file. */
  fields?: Record<string, string>;
}

/** A field made with Advanced Custom Fields. Without a `kind`, the file only says it's one of them. */
export interface OldField {
  kind?: string;
  label?: string;
  choices?: Record<string, string>;
  many?: boolean;
}

export interface WpUser {
  id: number;
  name?: string;
}

/** WordPress also gives away a website and profile pictures made from email addresses. Those stay there. */
export interface WpComment {
  id: number;
  post: number;
  parent?: number;
  author?: number;
  author_name?: string;
  date?: string;
  date_gmt?: string;
  content?: { rendered: string };
  type?: string;
  /** `hold` still waited for approval. Only these two come across. */
  status?: string;
}

export interface WpMedia {
  id: number;
  source_url: string;
  mime_type: string;
  alt_text?: string;
  media_details?: {
    width?: number;
    height?: number;
    sizes?: Record<string, { source_url: string }>;
  };
}
