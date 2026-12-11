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
 * First day of the lunar new year (正月初一), checked against the lunardate tables.
 * Extend this list before 2050.
 */
export const LUNAR_NEW_YEAR: Readonly<Record<number, string>> = {
    2026: "2026-02-17", 2027: "2027-02-06", 2028: "2028-01-26", 2029: "2029-02-13", 2030: "2030-02-03",
    2031: "2031-01-23", 2032: "2032-02-11", 2033: "2033-01-31", 2034: "2034-02-19", 2035: "2035-02-08",
    2036: "2036-01-28", 2037: "2037-02-15", 2038: "2038-02-04", 2039: "2039-01-24", 2040: "2040-02-12",
    2041: "2041-02-01", 2042: "2042-01-22", 2043: "2043-02-10", 2044: "2044-01-30", 2045: "2045-02-17",
    2046: "2046-02-06", 2047: "2047-01-26", 2048: "2048-02-14", 2049: "2049-02-02", 2050: "2050-01-23",
};
/** The window closes at 正月初八 00:00, after both the mainland (through 初七) and Taiwan holidays. */
const HOLIDAY_DAYS_AFTER_NEW_YEAR = 7;
/** Used only beyond the table: a date after every possible 正月初八. */
const FALLBACK_END = "02-21";

/** First Taipei date (YYYY-MM-DD) on which the review of `year - 1` is no longer offered. */
export function wrappedWindowEnd(year: number): string {
    const newYear = LUNAR_NEW_YEAR[year];
    if (!newYear) return `${year}-${FALLBACK_END}`;
    return new Date(Date.parse(`${newYear}T00:00:00Z`) + HOLIDAY_DAYS_AFTER_NEW_YEAR * 86400000).toISOString().slice(0, 10);
}

/**
 * Once a year the review is offered from 31 December until the Spring Festival holiday
 * ends (Taipei time). It shows the year that is just ending: on 2026-12-31 it is 2026,
 * and it stays 2026 until the holiday in early 2027 is over.
 */
export function wrappedWindowYear(now = Date.now()): number | null {
    const today = taipeiDate(now).toISOString().slice(0, 10);
    const year = Number(today.slice(0, 4));
    if (today.slice(5) === "12-31") return year;
    return today < wrappedWindowEnd(year) ? year - 1 : null;
}

/** The year a review page opened without a valid ?year= shows. */
export function defaultWrappedYear(now = Date.now()): number {
    return wrappedWindowYear(now) ?? taipeiDate(now).getUTCFullYear() - 1;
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
