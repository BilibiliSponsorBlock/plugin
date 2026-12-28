import Config from "../config";

/**
 * 解析弹幕文本中的目标时间
 *
 * @param text 输入需要解析的弹幕文本
 * @param currentTime 弹幕出现的时间
 * @returns 返回弹幕指向目标时间。若无法解析，则会返回null。
 */
export function parseTargetTimeFromDanmaku(text: string, currentTime: number) {
    text = text.replace(/[零一二三四五六七八九两壹贰叁肆伍陆柒捌玖十百千万]+/g, (cnNum) => parseChineseNumber(cnNum));

    const directParsedTime = parseTime(text);
    if (directParsedTime !== null) {
        return directParsedTime;
    } else {
        const offsetParsedTime = parseOffsetTime(text);
        if (offsetParsedTime) {
            return offsetParsedTime + currentTime;
        }
    }
    return null;
}

const NON_TIME_PREFIX_PATTERN =
    /(?:评分|打分|豆瓣|售价|价格|原价|现价|特价|到手|只要|仅需|花费|花了|比分|战绩|胜负|版本号?|型号|规格|尺寸|距离|体重|身高|气温|温度|海拔|帧率|刷新率|分辨率|占比|误差|精度|第|满|减|[￥¥$]|(?<![A-Za-z])[vV])\s*[:：]?\s*$/;

const NON_TIME_SUFFIX_PATTERN =
    /^\s*(?:倍速|倍|[xX×]|元|块|毛|角|美元|刀|rmb|RMB|[￥¥%％]|折|斤|克|kg|KG|cm|mm|km|公里|厘米|英寸|寸|℃|°|度|万|亿|千|百|话|集|章|期|卷|楼|层|号|年|月|日|天|周|岁|级|阶|星|赞|币|[wWkK](?![A-Za-z])|fps|FPS|[hH]z|HZ|[GMKT]B|m[aA]h|瓦|伏|安|\/)/;

const SCORE_UNIT_SUFFIX_PATTERN = /^\s*分(?![钟鐘\d整])/;

const UNIT_TIME_PATTERN =
    /(?<!\d)(?:(\d{1,2})\s*(?:小时|h|H)\s*)?(?:(\d{1,2})\s*(?:分钟|分|m|M)\s*)?(?:(\d{1,2}|整)\s*(秒|s|S)?)(?!\d)/g;

const SYMBOL_TIME_PATTERN =
    /(?<![\d.])(?:(\d{1,2})\s*([:：;；])\s*(\d{2})\s*([:：;；])\s*(\d{2})|(\d{1,2})\s*([:：;；.])\s*(\d{2}))(?![\d.])/g;

function hasNonTimeContext(text: string, startIndex: number, endIndex: number, separator: string): boolean {
    const before = text.slice(Math.max(0, startIndex - 12), startIndex);
    const after = text.slice(endIndex, endIndex + 12);

    if (NON_TIME_PREFIX_PATTERN.test(before)) return true;
    if (NON_TIME_SUFFIX_PATTERN.test(after)) return true;
    if (separator === "." && SCORE_UNIT_SUFFIX_PATTERN.test(after)) return true;

    return false;
}

/**
 * 解析时间字符串并将其转换为总秒数。
 *
 * @param text - 包含需要解析的时间的输入字符串。
 * @returns 由时间字符串表示的总秒数，如果时间字符串无效则返回null。
 *
 * 优先匹配带明确时间单位（小时/分/秒）的表达；使用符号分隔（: / ： / ; / ； / .）时，
 * 要求秒数为两位有效数字（00–59），并排除评分、价格、倍速、比分、版本号等常见非时间语境。
 */
export function parseTime(text: string) {
    let bestMatch: { index: number; totalSeconds: number } | null = null;

    UNIT_TIME_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = UNIT_TIME_PATTERN.exec(text)) !== null) {
        const [raw, hours, minutes, seconds, secondSuffix] = match;
        if (!raw) {
            UNIT_TIME_PATTERN.lastIndex++;
            continue;
        }
        const hasHours = hours !== undefined;
        const hasMinutes = minutes !== undefined;
        const hasSeconds = seconds !== undefined;
        if (!hasSeconds || (!secondSuffix && !hasMinutes && !hasHours)) continue;

        const hoursNum = hasHours ? parseInt(hours, 10) : 0;
        const minutesNum = hasMinutes ? parseInt(minutes, 10) : 0;
        const secondsNum = seconds === "整" ? 0 : parseInt(seconds, 10);

        if ((hasMinutes || hasHours) && secondsNum >= 60) continue;
        if (hasHours && minutesNum >= 60) continue;
        if (seconds === "整" && !hasMinutes && !hasHours) continue;

        // Avoid matching "1.5倍速" or "评分8.9分" fragments when only a bare unit follows a decimal
        const before = text.slice(Math.max(0, match.index - 2), match.index);
        if (/\d\.$/.test(before)) continue;
        if (
            !secondSuffix &&
            seconds !== "整" &&
            NON_TIME_SUFFIX_PATTERN.test(text.slice(match.index + raw.length, match.index + raw.length + 12))
        ) {
            continue;
        }

        bestMatch = { index: match.index, totalSeconds: hoursNum * 3600 + minutesNum * 60 + secondsNum };
        break;
    }

    SYMBOL_TIME_PATTERN.lastIndex = 0;
    while ((match = SYMBOL_TIME_PATTERN.exec(text)) !== null) {
        const [raw, h3, sep3a, m3, sep3b, s3, m2, sep2, s2] = match;
        const startIndex = match.index;
        const endIndex = startIndex + raw.length;

        if (h3 !== undefined && m3 !== undefined && s3 !== undefined) {
            void sep3b;
            const hoursNum = parseInt(h3, 10);
            const minutesNum = parseInt(m3, 10);
            const secondsNum = parseInt(s3, 10);
            if (minutesNum >= 60 || secondsNum >= 60) continue;
            if (hasNonTimeContext(text, startIndex, endIndex, sep3a)) continue;

            const totalSeconds = hoursNum * 3600 + minutesNum * 60 + secondsNum;
            if (!bestMatch || startIndex < bestMatch.index) {
                bestMatch = { index: startIndex, totalSeconds };
            }
            break;
        }

        if (m2 !== undefined && s2 !== undefined && sep2 !== undefined) {
            const minutesNum = parseInt(m2, 10);
            const secondsNum = parseInt(s2, 10);
            if (secondsNum >= 60) continue;
            if (hasNonTimeContext(text, startIndex, endIndex, sep2)) continue;

            const totalSeconds = minutesNum * 60 + secondsNum;
            if (!bestMatch || startIndex < bestMatch.index) {
                bestMatch = { index: startIndex, totalSeconds };
            }
            break;
        }
    }

    return bestMatch ? bestMatch.totalSeconds : null;
}

/**
 * 解析弹幕文本中的偏移时间。
 *
 * @param text - 包含偏移时间的弹幕文本。
 * @returns 如果找到匹配的偏移时间，返回偏移时间（以秒为单位）；否则返回 null。
 *
 * @remarks
 * 该函数使用配置中的正则表达式模式来匹配偏移时间。匹配的偏移时间格式类似于“向右x下”，
 * 其中 x 是一个整数，表示偏移的时间单位。偏移时间等价于当前时间加上 5 倍的 x 秒。
 */
function parseOffsetTime(text: string) {
    const regex = new RegExp(Config.config.danmakuOffsetMatchingRegexPattern, "g");

    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
        const [, direction, offset, suffix] = match;

        if (offset && (direction || suffix)) {
            // “向右x下”等价于当前时间 + 5x秒
            return parseInt(offset) * 5;
        }
    }

    return null;
}

/**
 * 将中文数字字符串转换为阿拉伯数字字符串。
 *
 * @param inputText - 包含中文数字的字符串。
 * @returns 转换后的阿拉伯数字字符串。如果输入包含无效字符，则返回空字符串。
 *
 * @example
 * ```typescript
 * parseChineseNumber("一"); // 返回 "1"
 * parseChineseNumber("十二"); // 返回 "12"
 * parseChineseNumber("二十"); // 返回 "20"
 * parseChineseNumber("二十一"); // 返回 "21"
 * parseChineseNumber("一百"); // 返回 ""
 * ```
 */
export function parseChineseNumber(inputText: string): string {
    const cnChrMap: { [key: string]: number } = {
        零: 0,
        一: 1,
        二: 2,
        三: 3,
        四: 4,
        五: 5,
        六: 6,
        七: 7,
        八: 8,
        九: 9,
        两: 2,
        壹: 1,
        贰: 2,
        叁: 3,
        肆: 4,
        伍: 5,
        陆: 6,
        柒: 7,
        捌: 8,
        玖: 9,
    };

    const cnUnitMap: { [key: string]: number } = {
        十: 10,
        拾: 10,
    };

    let num = 0;
    let unit = 1;
    for (let i = 0; i < inputText.length; i++) {
        const chr = inputText[i];
        if (chr in cnChrMap) {
            num += cnChrMap[chr] * unit;
        } else if (chr in cnUnitMap) {
            unit = cnUnitMap[chr];
            if (num === 0 && unit === 10) {
                num = 1;
            }
            num = num * unit;
            unit = 1;
        } else {
            return "";
        }
    }

    return num.toString();
}
