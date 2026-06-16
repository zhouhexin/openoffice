export function renderMarkdown(md: string): string {
  if (!md) return ''
  let h = md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  h = h.replace(/```[\w]*\r?\n([\s\S]*?)```/gm, (_, c) => `<pre><code>${c}</code></pre>`)
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  h = h.replace(/^###### (.+)$/gm, '<h6>$1</h6>')
  h = h.replace(/^##### (.+)$/gm, '<h5>$1</h5>')
  h = h.replace(/^#### (.+)$/gm, '<h4>$1</h4>')
  h = h.replace(/^### (.+)$/gm, '<h3>$1</h3>')
  h = h.replace(/^## (.+)$/gm, '<h2>$1</h2>')
  h = h.replace(/^# (.+)$/gm, '<h1>$1</h1>')
  h = h.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  h = h.replace(/\*(.+?)\*/g, '<em>$1</em>')
  h = h.replace(/^(---|\*\*\*|___)$/gm, '<hr>')
  h = h.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>')
  h = h.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2" style="max-width:100%">')
  h = h.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  h = h.replace(/((?:^[*\-] .+(?:\n|$))+)/gm, (block) => {
    const items = block.trim().split('\n').map(l => `<li>${l.replace(/^[*\-] /, '')}</li>`).join('')
    return `<ul>${items}</ul>\n`
  })
  h = h.replace(/((?:^\d+\. .+(?:\n|$))+)/gm, (block) => {
    const items = block.trim().split('\n').map(l => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('')
    return `<ol>${items}</ol>\n`
  })
  h = h.replace(/((?:^\|.+\|\r?\n)+)/gm, (block) => {
    const rows = block.trim().split('\n').filter(r => !/^\|[-: |]+\|$/.test(r.trim()))
    const [head, ...body] = rows
    const ths = (head.match(/\|([^|]+)/g) || []).map(c => `<th>${c.slice(1).trim()}</th>`).join('')
    const trs = body.map(r => {
      const tds = (r.match(/\|([^|]+)/g) || []).map(c => `<td>${c.slice(1).trim()}</td>`).join('')
      return `<tr>${tds}</tr>`
    }).join('')
    return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>\n`
  })
  h = h.replace(/\n{2,}/g, '\n\n')
  h = h.split('\n\n').map(block => {
    const trimmed = block.trim()
    if (!trimmed) return ''
    if (/^<(h[1-6]|pre|blockquote|hr|ul|ol|table)/.test(trimmed)) return trimmed
    return `<p>${trimmed.replace(/\n/g, '<br>')}</p>`
  }).join('\n')
  return h
}
