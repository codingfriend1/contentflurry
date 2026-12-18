// Which addresses are videos with a player. It has no imports, so themes and the editor use it too.

export interface VideoLink {
  provider: "youtube" | "vimeo";
  id: string;
  /** Seconds into the video where it starts, from an address shared "at" a moment. */
  start?: number;
  /** What opens a Vimeo video that isn't listed. */
  key?: string;
}

const youtube =
  /^(?:https?:)?\/\/(?:(?:(?:www|m|music)\.)?youtube(?:-nocookie)?\.com\/(?:(?:embed|shorts|live|v)\/|watch\?(?:[^\s#]*&)?v=)|youtu\.be\/)(?!videoseries)([\w-]{6,20})(?:[/?&#]\S*)?$/;
const vimeo =
  /^(?:https?:)?\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{4,12})(?:\/([0-9a-f]{6,20}))?(?:[/?#]\S*)?$/;

/** The video a YouTube or Vimeo address is for, whichever of their forms it's in, or null. */
export function videoEmbed(url: string): VideoLink | null {
  const yt = youtube.exec(url)?.[1];
  if (yt) {
    const [, hours, minutes, seconds] =
      /[?&#](?:t|start)=(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?(?=&|#|$)/.exec(url) ?? [];
    const start = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
    return { provider: "youtube", id: yt, ...(start ? { start } : {}) };
  }
  const [, id, path] = vimeo.exec(url) ?? [];
  if (!id) return null;
  const key = path ?? /[?&]h=([0-9a-f]{6,20})(?=&|#|$)/.exec(url)?.[1];
  return { provider: "vimeo", id, ...(key ? { key } : {}) };
}

/**
 * The address of its player, the one that keeps the least about who watches. With `play`, it starts
 * as it opens, for a player that's only loaded once the visitor pressed play.
 */
export function videoPlayer(url: string, { play = false }: { play?: boolean } = {}): string | null {
  const video = videoEmbed(url);
  if (!video) return null;
  // This one sets no tracking cookies until the visitor presses play.
  if (video.provider === "youtube") {
    const query = [video.start ? `start=${video.start}` : "", play ? "autoplay=1" : ""]
      .filter(Boolean)
      .join("&");
    return `https://www.youtube-nocookie.com/embed/${video.id}${query ? `?${query}` : ""}`;
  }
  return `https://player.vimeo.com/video/${video.id}?${video.key ? `h=${video.key}&` : ""}dnt=1${play ? "&autoplay=1" : ""}`;
}

/** The video's own page, for opening it where scripts don't run. */
export function videoPage(url: string): string | null {
  const video = videoEmbed(url);
  if (!video) return null;
  if (video.provider === "youtube")
    return `https://www.youtube.com/watch?v=${video.id}${video.start ? `&t=${video.start}s` : ""}`;
  return `https://vimeo.com/${video.id}${video.key ? `/${video.key}` : ""}`;
}

/** Whose player it is, for saying where a video plays from. */
export const videoProviders = { youtube: "YouTube", vimeo: "Vimeo" } as const;

/** Where the players are, for a page's security policy. */
export const videoPlayers = "https://www.youtube-nocookie.com https://player.vimeo.com";
