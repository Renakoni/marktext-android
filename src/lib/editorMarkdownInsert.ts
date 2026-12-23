export function normalizeLinkField(value: string) {
  return value.trim().replace(/\s+/g, ' ')
}

function escapeMarkdownLinkText(value: string) {
  return normalizeLinkField(value).replace(/([\\[\]])/g, '\\$1')
}

function escapeMarkdownLinkUrl(value: string) {
  return value.trim()
    .replace(/[\\&()<>]/g, '\\$&')
    .replace(/[ \t\r\n|]/g, character => encodeURIComponent(character))
}

export function buildMarkdownLink(text: string, url: string) {
  const normalizedUrl = escapeMarkdownLinkUrl(url)
  const normalizedText = escapeMarkdownLinkText(text || url)
  return `[${normalizedText}](${normalizedUrl})`
}

export function buildMarkdownImage(alt: string, source: string) {
  const label = alt.replace(/[\r\n]+/g, ' ').replace(/([\\[\]])/g, '\\$1').trim()
  return `![${label}](${escapeMarkdownLinkUrl(source)})`
}
