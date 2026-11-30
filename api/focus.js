// POST /api/focus  { id, focus: "51% 78%", ink?: "light"|"dark", target?: "project" }
// x-focus-key 헤더 필요. Home Photos 행의 Focus, 또는 프로젝트 행의 Thumbnail focus만 바꿀 수 있다.
import { keyOk } from './home-photos.js';

const DEFAULT_DB = '427771d3139681dbbc47eed60531d995';
const clean = id => String(id || '').replace(/-/g, '').toLowerCase();

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST');
  res.setHeader('Access-Control-Allow-Headers', 'x-focus-key, content-type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!keyOk(req)) return res.status(401).json({ error: 'Wrong key' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { id, focus, ink, target } = body || {};
  const isProject = target === 'project';

  const m = /^(\d{1,3})% (\d{1,3})%$/.exec(String(focus || ''));
  if (!id || !m || +m[1] > 100 || +m[2] > 100) {
    return res.status(400).json({ error: 'Need id and focus like "51% 78%"' });
  }

  const DB = clean(isProject ? process.env.NOTION_DATABASE_ID : (process.env.NOTION_HOME_DB_ID || DEFAULT_DB));
  const headers = {
    'Authorization': `Bearer ${process.env.NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  try {
    // 다른 데이터베이스의 페이지는 건드리지 않는다
    const pr = await fetch(`https://api.notion.com/v1/pages/${encodeURIComponent(id)}`, { headers });
    const page = await pr.json();
    if (!pr.ok || clean(page.parent?.database_id) !== DB) {
      return res.status(404).json({ error: isProject ? 'Not a project row' : 'Not a Home Photos row' });
    }

    const value = { rich_text: [{ type: 'text', text: { content: `${+m[1]}% ${+m[2]}%` } }] };
    const properties = isProject ? { 'Thumbnail focus': value } : { Focus: value };
    if (!isProject && (ink === 'light' || ink === 'dark')) properties.Ink = { select: { name: ink === 'dark' ? 'Dark' : 'Light' } };

    const ur = await fetch(`https://api.notion.com/v1/pages/${encodeURIComponent(id)}`, {
      method: 'PATCH', headers, body: JSON.stringify({ properties }),
    });
    if (!ur.ok) { console.error(await ur.text()); return res.status(502).json({ error: 'Notion update failed' }); }
    res.status(200).json({ ok: true, focus: `${+m[1]}% ${+m[2]}%` });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to save focus' });
  }
}
