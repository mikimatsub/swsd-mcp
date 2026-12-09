function nameTokens(name: string): string[] {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Rank an exact set of name tokens above names containing additional tokens. */
export function nameMatch(query: string): (name: string) => number {
  const wanted = nameTokens(query);
  return name => {
    if (!wanted.length) return 0;
    const remaining = nameTokens(name);
    for (const token of wanted) {
      const index = remaining.indexOf(token);
      if (index === -1) return 0;
      remaining.splice(index, 1);
    }
    return remaining.length === 0 ? 2 : 1;
  };
}
