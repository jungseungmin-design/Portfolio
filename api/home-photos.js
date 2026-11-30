// Home Photos (Notion) — 홈 화면 사진 목록
// GET /api/home-photos            → Published 체크된 사진만 (홈페이지용)
// GET /api/home-photos  + x-focus-key 헤더 → 전체 (Focus 도구용)
import crypto from 'node:crypto';

const DEFAULT_DB = '427771d3139681dbbc47eed60531d995';

export function keyOk(req) {
  const want = process.env.FOCUS_KEY || '';
  const got = String(req.headers['x-focus-key'] || '');
  if (!want || !got) return false;
  const a = Buffer.from(want), b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Access-Control-Allow-Headers', 'x-focus-key');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const all = keyOk(req);
  if (req.headers['x-focus-key'] && !all) return res.status(401).json({ error: 'Wrong key' });

  const DB = process.env.NOTION_HOME_DB_ID || DEFAULT_DB;
  const headers = {
    'Authorization': `Bearer ${process.env.NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  try {
    const body = { sorts: [{ property: 'Order', direction: 'ascending' }], page_size: 100 };
    if (!all) body.filter = { property: 'Published', checkbox: { equals: true } };

    const r = await fetch(`https://api.notion.com/v1/databases/${DB}/query`, {
      method: 'POST', headers, body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) {
      console.error(data);
      return res.status(502).json({
        error: data.code === 'object_not_found'
          ? 'Home Photos is not shared with the Notion integration'
          : 'Notion error',
      });
    }

    const photos = (data.results || []).map(page => {
      const p = page.properties;
      const f = p.Photo?.files?.[0];
      const url = f ? (f.type === 'external' ? f.external.url : f.file?.url) : null;
      return {
        id: page.id,
        name: (p.Name?.title || []).map(t => t.plain_text).join(''),
        url,
        order: p.Order?.number ?? null,
        focus: (p.Focus?.rich_text || []).map(t => t.plain_text).join('').trim() || '50% 50%',
        ink: p.Ink?.select?.name === 'Dark' ? 'dark' : 'light',
        published: !!p.Published?.checkbox,
        text: (p.Text?.rich_text || []).map(t => t.plain_text).join('').trim(),
        textPos: ({ 'Bottom right': 'br', 'Center': 'c' })[p['Text position']?.select?.name] || 'bl',
        textSize: ({ Small: 's', Large: 'l' })[p['Text size']?.select?.name] || 'm',
      };
    }).filter(x => x.url);

    // Notion에서 바꾼 순서·Focus가 1분 안에 보이도록 캐시는 짧게
    res.setHeader('Cache-Control', all ? 'no-store' : 's-maxage=30, stale-while-revalidate=60');
    res.status(200).json(photos);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch home photos' });
  }
}
