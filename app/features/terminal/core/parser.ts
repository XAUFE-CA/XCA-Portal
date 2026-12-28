import { defaultTranslator, type Translator } from "../../../i18n";

// An unfinished quote can fold private arguments into the first word.
// 引号未闭合时，首个词可能包含敏感参数。
function rejectedCommandName(token: string): string {
  const name = token.trimStart();
  const end = name.search(/\s/);
  return end === -1 ? name : name.slice(0, end);
}

export class CommandSyntaxError extends Error {
  constructor(
    message: string,
    readonly commandNames: string[],
  ) {
    super(message);
  }
}

/**
 * Strict browser command parser. There is intentionally no shell evaluation.
 * 严格的浏览器命令解析器。此处刻意不做任何 shell 求值。
 */
export function parseCommandLine(source: string, t: Translator = defaultTranslator): string[] {
  const words: string[] = [];
  let rejected: string[] | undefined;
  let token = "";
  let quote: "'" | '"' | null = null;
  let started = false;
  let escaped = false;
  for (const char of source.trim()) {
    if (escaped) {
      token += char;
      escaped = false;
      started = true;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else token += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if ("|&;<>\n\r".includes(char)) {
      // Reject the whole line, but identify sensitive commands on either side of an operator.
      // 整行拒绝执行，仍需识别运算符两侧的敏感命令。
      rejected ??= [];
      rejected.push(rejectedCommandName(words[0] ?? token));
      words.length = 0;
      token = "";
      started = false;
      continue;
    }
    if (!/\s/.test(char)) {
      token += char;
      started = true;
      continue;
    }
    if (started) {
      words.push(token);
      token = "";
      started = false;
    }
  }
  if (rejected || escaped || quote) {
    const message = t(rejected ? "error.shellOperators" : "error.unfinishedQuote");
    const names = rejected ?? [];
    names.push(rejectedCommandName(words[0] ?? token));
    throw new CommandSyntaxError(message, names);
  }
  if (started) words.push(token);
  return words;
}
