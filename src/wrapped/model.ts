/** Year-in-review ("年度回顧") data model. Dates follow Taipei time (UTC+8, no DST). */

const TAIPEI_OFFSET_MS = 8 * 3600 * 1000;

export interface WrappedVideo {
    videoID: string;
    title: string | null;
    skips: number;
}

export interface Wrapped {
    year: number;
    userName: string | null;
    submissions: number;
    videos: number;
    skips: number;
    savedMs: number;
    categories: { category: string; segments: number }[];
    months: number[];
    busiestDay: { date: string; submissions: number } | null;
    firstSubmission: string | null;
    topVideos: WrappedVideo[];
    fastest: { videoID: string; title: string | null; afterPublishMs: number } | null;
}

function taipeiDate(now: number): Date {
    return new Date(now + TAIPEI_OFFSET_MS);
}

/**
 * The review of the previous year is only offered during January (Taipei time):
 * users discover it on New Year's Day and it disappears again on February 1st.
 */
export function wrappedWindowYear(now = Date.now()): number | null {
    const date = taipeiDate(now);
    return date.getUTCMonth() === 0 ? date.getUTCFullYear() - 1 : null;
}

/** The year a review page opened without a valid ?year= shows. */
export function defaultWrappedYear(now = Date.now()): number {
    return taipeiDate(now).getUTCFullYear() - 1;
}

export function parseWrappedYear(value: string | null, now = Date.now()): number {
    const year = value && /^\d{4}$/.test(value) ? Number(value) : NaN;
    return year >= 2020 && year <= taipeiDate(now).getUTCFullYear() ? year : defaultWrappedYear(now);
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const text = (value: unknown): value is string | null => value === null || typeof value === "string";
const date = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function parseWrapped(value: unknown): Wrapped | null {
    if (!record(value) || value.apiVersion !== 1 || !Number.isInteger(value.year)) return null;
    if (!text(value.userName) || !["submissions", "videos", "skips", "savedMs"].every(key => count(value[key]))) return null;
    if (!Array.isArray(value.months) || value.months.length !== 12 || !value.months.every(count)) return null;
    if (!Array.isArray(value.categories) || !value.categories.every(item =>
        record(item) && typeof item.category === "string" && count(item.segments))) return null;
    if (!Array.isArray(value.topVideos) || !value.topVideos.every(item =>
        record(item) && typeof item.videoID === "string" && text(item.title) && count(item.skips))) return null;
    const busiest = value.busiestDay;
    if (busiest !== null && !(record(busiest) && date(busiest.date) && count(busiest.submissions))) return null;
    if (value.firstSubmission !== null && !date(value.firstSubmission)) return null;
    const fastest = value.fastest;
    if (fastest !== null && !(record(fastest) && typeof fastest.videoID === "string" && text(fastest.title)
        && count(fastest.afterPublishMs))) return null;
    return {
        year: value.year as number,
        userName: value.userName,
        submissions: value.submissions as number,
        videos: value.videos as number,
        skips: value.skips as number,
        savedMs: value.savedMs as number,
        categories: value.categories as Wrapped["categories"],
        months: value.months as number[],
        busiestDay: busiest as Wrapped["busiestDay"],
        firstSubmission: value.firstSubmission as string | null,
        topVideos: value.topVideos as WrappedVideo[],
        fastest: fastest as Wrapped["fastest"],
    };
}

export function videoUrl(videoID: string): string | null {
    return /^(BV[0-9A-Za-z]{10}|av[0-9]+)$/.test(videoID) ? `https://www.bilibili.com/video/${videoID}/` : null;
}
