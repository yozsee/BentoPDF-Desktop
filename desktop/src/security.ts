export interface HeaderRule { pattern: string; headers: [string, string | null][] }

/** Read the security header subset of the upstream Cloudflare/Netlify _headers file. */
export function parseSecurityHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: [] };
      rules.push(current);
      continue;
    }
    if (!current) continue;
    const value = line.trim();
    const separator = value.indexOf(':');
    const name = (separator === -1 ? value : value.slice(0, separator)).replace(/^!\s*/, '').trim();
    if (!/^(content-security-policy|cross-origin-.+|x-.+|referrer-policy|permissions-policy)$/i.test(name)) continue;
    if (value.startsWith('!')) current.headers.push([name, null]);
    else if (separator !== -1) current.headers.push([name, value.slice(separator + 1).trim()]);
  }
  return rules;
}

export function securityHeadersFor(rules: HeaderRule[], pathname: string): Headers {
  const headers = new Headers();
  for (const rule of rules) {
    const matches = rule.pattern.endsWith('*') ? pathname.startsWith(rule.pattern.slice(0, -1)) : pathname === rule.pattern;
    if (!matches) continue;
    for (const [name, value] of rule.headers) {
      if (value === null) headers.delete(name);
      else headers.set(name, value);
    }
  }
  // Same defaults as the pinned upstream generated security headers.
  if (!headers.has('Cross-Origin-Opener-Policy')) headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (!headers.has('Cross-Origin-Embedder-Policy')) headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  if (!headers.has('Cross-Origin-Resource-Policy')) headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
  return headers;
}
