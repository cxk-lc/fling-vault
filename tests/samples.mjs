export function post(id, revision = 1, date = revision) {
  return {
    id, slug: 'game-' + id, date: '2026-01-01', modified: 'r' + revision,
    title: { rendered: 'Game ' + id + ' Trainer' },
    link: 'https://flingtrainer.com/trainer/game-' + id + '/',
    content: { rendered: '1 Option · Game Version: v' + revision + ' · Last Updated: 2026.01.0' + date },
  };
}

export function detail(name = 'Game.v1.0.Plus.1') {
  return '<p>Num 1 – Demo option</p><a href="https://flingtrainer.com/downloads/demo" title="' +
    name + '" class="attachment-link">demo</a><td class="attachment-size">1 KB</td>';
}

// 仅构造格式标记，无机器码，不可运行。
export function sampleFile(value = 1) {
  const buffer = Buffer.alloc(512);
  buffer.write('MZ');
  buffer.writeUInt32LE(64, 60);
  buffer.write('PE', 64);
  buffer.writeUInt16LE(1, 70);
  buffer.writeUInt16LE(224, 84);
  buffer.writeUInt16LE(0x10b, 88);
  buffer[511] = value;
  return buffer;
}

export function pageData(rows, total = rows.length) {
  return Response.json(rows, { headers: { 'X-WP-Total': String(total), 'X-WP-TotalPages': String(Math.ceil(total / 100)) } });
}
