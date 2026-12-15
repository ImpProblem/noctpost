export interface CodeSource {
  subject?: string;
  text?: string;
  html?: string | null;
}

const KEYWORD =
  /(?<![A-Za-zА-Яа-яЁё])(?:код(?:а|ом|у|е|ы)?|code|passcode|otp|pin|парол[ья]|verification|verify|подтверждени[ея]|подтвердите|одноразов\w*)(?![A-Za-zА-Яа-яЁё])/giu;

const TOKEN =
  /(?<![A-Za-zА-Яа-яЁё0-9])(\d{3}[ -]\d{3}|\d{4,8}|[A-Z0-9]{4,8})(?![A-Za-zА-Яа-яЁё0-9])/g;

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n");
}

interface Candidate {
  code: string;
  score: number;
}

function collectCandidates(text: string): Array<{ code: string; start: number; end: number; numeric: boolean }> {
  const result: Array<{ code: string; start: number; end: number; numeric: boolean }> = [];
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(text))) {
    const raw = match[1];
    const start = match.index;
    const end = start + raw.length;
    let code = raw;
    let numeric = true;
    if (/^\d{3}[ -]\d{3}$/.test(raw)) {
      code = raw.replace(/[ -]/g, "");
    } else if (/^\d+$/.test(raw)) {
      // 4–8 digits.
    } else {
      // Alphanumeric codes such as QG4GQ9: require both letters and digits.
      numeric = false;
      if (!/^[A-Z0-9]{4,8}$/.test(raw) || !/[A-Z]/.test(raw) || !/\d/.test(raw)) {
        continue;
      }
    }
    if (!numeric && code.length < 4) continue;
    result.push({ code, start, end, numeric });
  }
  return result;
}

function scoreCandidate(
  token: { code: string; start: number; end: number; numeric: boolean },
  keywords: Array<{ start: number; end: number }>,
): Candidate | null {
  let nearest = Number.POSITIVE_INFINITY;
  for (const keyword of keywords) {
    let distance: number;
    if (token.end <= keyword.start) distance = keyword.start - token.end;
    else if (token.start >= keyword.end) distance = token.start - keyword.end;
    else distance = 0;
    if (distance < nearest) nearest = distance;
  }
  if (!Number.isFinite(nearest) || nearest > 160) return null;

  let score = nearest;
  if (token.numeric) {
    const value = Number(token.code);
    // A four-digit year next to "код" is usually an expiry date, not a code.
    if (token.code.length === 4 && value >= 1900 && value <= 2099) score += 120;
    if (token.code.length === 6) score -= 12;
    else if (token.code.length === 4) score += 8;
    else if (token.code.length === 5) score += 4;
  } else {
    score += 6;
  }
  return { code: token.code, score };
}

/**
 * Finds a one-time verification code near wording like "код подтверждения",
 * "verification code" or "one-time code". Returns null when the text does not
 * look like a verification mail so ordinary newsletters never hit clipboard.
 */
export function extractVerificationCode(source: CodeSource): string | null {
  const parts: string[] = [];
  if (source.text) parts.push(source.text);
  if (source.html) {
    const stripped = htmlToText(source.html);
    if (stripped.trim()) parts.push(stripped);
  }
  if (source.subject) parts.push(source.subject);
  const haystack = parts.join("\n").slice(0, 50_000);
  if (!haystack) return null;

  const keywords: Array<{ start: number; end: number }> = [];
  KEYWORD.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = KEYWORD.exec(haystack))) {
    keywords.push({ start: match.index, end: match.index + match[0].length });
  }
  if (keywords.length === 0) return null;

  let best: Candidate | null = null;
  for (const token of collectCandidates(haystack)) {
    const scored = scoreCandidate(token, keywords);
    if (!scored) continue;
    if (
      !best ||
      scored.score < best.score ||
      (scored.score === best.score && scored.code.length > best.code.length)
    ) {
      best = scored;
    }
  }
  return best?.code ?? null;
}
