// GET /api/project-thumbs  (x-focus-key 필요) — Focus 도구용 프로젝트 썸네일 목록
import { keyOk } from './home-photos.js';

const fileUrl = prop => {
  const f = prop?.files?.[0];
  if (!f) return null;
  return f.type === 'external' ? f.external?.url || null : f.file?.url || null;
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  if (!keyOk(req)) return res.status(401).json({ error: 'Wrong key' });

  const headers = {
    'Authorization': `Bearer ${process.env.NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };
  try {
    const r = await fetch(`https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`, {
      method: 'POST', headers,
      body: JSON.stringify({ sorts: [{ property: 'Order', direction: 'ascending' }], page_size: 100 }),
    });
    const data = await r.json();
    if (!r.ok) { console.error(data); return res.status(502).json({ error: 'Notion error' }); }
    const list = (data.results || []).map(page => {
      const p = page.properties;
      return {
        id: page.id,
        name: (p.Name?.title || []).map(t => t.plain_text).join(''),
        url: fileUrl(p['Thumbnail file']) || p.Thumbnail?.url || null,
        order: p.Order?.number ?? null,
        focus: (p['Thumbnail focus']?.rich_text || []).map(t => t.plain_text).join('').trim() || '50% 50%',
        published: !!p.Published?.checkbox,
      };
    }).filter(x => x.url && !/\.(mp4|webm|mov)(\?|$)/i.test(x.url));
    res.status(200).json(list);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch projects' });
  }
}
