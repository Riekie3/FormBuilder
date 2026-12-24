// A deliberately tiny, safe markdown subset for the Rich Text field —
// bold/italic/links/line breaks only. HTML-escapes the input FIRST, then
// applies whitelisted transformations on top of the already-escaped text, so
// there is no way for the source text to produce a tag or attribute we didn't
// intend (a quote in a URL becomes `&quot;`, not an attribute breakout, etc).
// This is intentionally not a general markdown parser — no raw HTML passthrough.

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderSafeMarkdown(source: string): string {
  let html = escapeHtml(source);

  const format = (text: string) =>
    text
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      // Underscores inside a word (snake_case) are not emphasis.
      .replace(/(^|[^\w])_([^_]+)_(?!\w)/g, "$1<em>$2</em>");

  // Finished links are set aside so formatting can't rewrite their URLs.
  const links: string[] = [];
  html = html.replace(/\u0000/g, "");

  // [text](https://example.com) — http(s) only, never javascript:/data:.
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_match, text: string, url: string) => {
    links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${format(text)}</a>`);
    return `\u0000${links.length - 1}\u0000`;
  });

  html = format(html)
    .replace(/\u0000(\d+)\u0000/g, (_match, i: string) => links[Number(i)])
    .replace(/\n/g, "<br>");

  return html;
}
