export function toChecklist(text: string) {
  return text.split('\n').filter(line => line.trim()).map(line => {
    const item = line.trim().replace(/^([-*•]|\d+[.)])\s+/, '');
    return /^\[[ xX]\] /.test(item) ? item : '[ ] ' + item;
  }).join('\n');
}

export function Checklist({ text, change }: { text: string; change: (value: string) => void }) {
  const lines = text.split('\n');
  return <div className="note-tasks">{lines.map((line, index) => {
    const match = line.match(/^\[([ xX])\] (.+)$/);
    if (!match) return null;
    return <label key={index}>
      <input type="checkbox" checked={match[1] !== ' '} onChange={event => {
        lines[index] = (event.target.checked ? '[x] ' : '[ ] ') + match[2];
        change(lines.join('\n'));
      }} />
      {match[2]}
    </label>;
  })}</div>;
}
