type Listing = { name: string; description: string };
type ProductSpecs = { metal?: string; stone?: string; size?: string; length?: string };

function clean(text: string) {
  return text.replace(/[‐‑‒–—]/g, "-").replace(/\u00a0/g, " ").trim();
}

function unique(values: string[]) {
  const choices = [...new Set(values)];
  return choices.length === 1 ? choices[0] : undefined;
}

function affirmative(text: string, start: number, end: number) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  return !/\b(?:not|no|without|like|imitation|simulated|faux|fake|compared\s+to)(?:\s+(?:a|an|the|real|genuine|solid|actually)){0,3}\s*$/i.test(before)
    && !/\bnon-\s*$/i.test(before)
    && !/^\s*(?:-\s*)?(?:like|look|style|tone|alternatives?|testers?|tested|simulants?)\b/i.test(after);
}

function listingMetal(parts: string[]) {
  // Do not promote a title's metal to a specification when the description
  // limits it to plating or coating. The listing text remains visible.
  if (parts.some(part => /\b(?:plat(?:ed|ing)|vermeil|gold[ -]filled|coated|bonded)\b/i.test(part))) return undefined;
  const forms: string[] = [];
  const gold: string[] = [];
  for (const part of parts) {
    const silverMatch = part.match(/\b(solid\s+)?(?:(?:\.?925\s*[- ]?\s*)?(?:sterling\s+silver)|\.?925\s+silver)\b/i);
    if (silverMatch?.index !== undefined && affirmative(part, silverMatch.index, silverMatch.index + silverMatch[0].length)) {
      forms.push(`${silverMatch[1] ? "Solid " : ""}${/925/.test(silverMatch[0]) ? "925 " : ""}sterling silver`);
    }
    for (const goldMatch of part.matchAll(/\b(solid\s+)?(9|10|14|18|22|24)\s*k(?:arat)?\s*-?\s*(solid\s+)?(?:(white|yellow|rose)\s+)?gold\b/gi)) {
      if (!affirmative(part, goldMatch.index!, goldMatch.index! + goldMatch[0].length)) continue;
      gold.push(`${goldMatch[1] || goldMatch[3] ? "Solid " : ""}${goldMatch[2]}K ${goldMatch[4] ? goldMatch[4].toLowerCase() + " " : ""}gold`);
    }
  }
  if (forms.length && gold.length) return undefined;
  if (forms.length) return forms.find(s => /^Solid 925/.test(s)) ?? forms.find(s => /925/.test(s)) ?? forms[0];
  return unique(gold);
}

function listingStone(parts: string[]) {
  const options = [
    [/\bmoissanites?\b/gi, "Moissanite"],
    [/\blab(?:oratory)?[ -](?:grown|created)\s+diamonds?\b/gi, "Lab-grown diamond"],
    [/\bnatural\s+diamonds?\b/gi, "Natural diamond"],
    [/\b(?:cubic\s+zirconia|CZ)\b/gi, "Cubic zirconia"],
  ] as const;
  const stones: string[] = [];
  for (const part of parts) {
    if (/\b(?:tester|testers|test(?:s|ed|ing)?\s+as)\b/i.test(part)) continue;
    for (const [pattern, label] of options) {
      for (const match of part.matchAll(pattern)) {
        if (affirmative(part, match.index!, match.index! + match[0].length)) stones.push(label);
      }
    }
  }
  return unique(stones);
}

function listedMeasures(title: string, description: string, kind: "size" | "length", chainOnly = false) {
  const measures: string[] = [];
  for (const [text, isTitle] of [[title, true], [description, false]] as const) {
    const pattern = kind === "size"
      ? /(?:^|[^A-Za-z0-9.])(\d{1,3}(?:\.\d{1,2})?)\s*(?:-\s*)?mm\b/gi
      : /(?:^|[^A-Za-z0-9.])(\d{1,3}(?:\.\d{1,2})?)\s*(?:-\s*)?(?:inch(?:es)?\b|in\b(?!\s+stock\b)|["″”])/gi;
    for (const match of text.matchAll(pattern)) {
      const start = match.index! + match[0].indexOf(match[1]);
      const before = text.slice(0, start);
      const after = text.slice(match.index! + match[0].length);
      if (/\d\s*(?:mm|in(?:ches?)?)?\s*(?:[-,/×x]|\bor\b|\bto\b)\s*$/i.test(before)
        || /^\s*(?:[-,/×x]|\bor\b|\bto\b)\s*\d/i.test(after)) continue;
      if (chainOnly && !/\bchain length\s*[:=]?\s*$/i.test(before)
        && !(isTitle && /^\s+(?:(?!(?:bracelet|pendant|earrings?|ring|watch|set|with|and)\b)[a-z0-9]+(?:-[a-z0-9]+)*\s+){0,4}chain\b/i.test(after))) continue;
      const label = kind === "size" ? /\b(?:size|width)\s*[:=]?\s*$/i : /\blength\s*[:=]?\s*$/i;
      const qualifier = kind === "size" ? /^\s+wide\b/i : /^\s+(?:long|in length)\b/i;
      if (!isTitle && !label.test(before) && !qualifier.test(after)) continue;
      const amount = Number(match[1]);
      if (amount > 0) measures.push(`${amount} ${kind === "size" ? "mm" : "in"}`);
    }
  }
  return unique(measures);
}

/** Surface recorded listing specifications; missing or ambiguous values stay unset. */
export function getProductSpecs({ name, description }: Listing): ProductSpecs {
  const title = clean(name || "");
  const details = clean(description || "");
  const parts = [title, ...details.split(/\r?\n|;|\.(?=\s|$)/)].map(s => s.trim()).filter(Boolean);
  const chainWithExtras = /\bchain\b/i.test(title) && /\b(?:set|bracelet|pendant)\b/i.test(title);
  const length = listedMeasures(title, details, "length", chainWithExtras);
  return {
    metal: listingMetal(parts),
    stone: listingStone(parts),
    size: listedMeasures(title, details, "size"),
    length: length && chainWithExtras ? `${length} (chain)` : length,
  };
}
