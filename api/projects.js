export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');

  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const DATABASE_ID = process.env.NOTION_DATABASE_ID;
  const headers = {
    'Authorization': `Bearer ${NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  try {
    // 1) DB query — list of projects
    const dbRes = await fetch(`https://api.notion.com/v1/databases/${DATABASE_ID}/query`, {
      method: 'POST', headers,
      body: JSON.stringify({
        filter: { property: 'Published', checkbox: { equals: true } },
        sorts: [{ property: 'Order', direction: 'ascending' }]
      })
    });
    const dbData = await dbRes.json();

    // 2) For each project, also fetch page blocks
    const projects = await Promise.all(dbData.results.map(async page => {
      const p = page.properties;

      // fetch blocks for this page
      const blocksRes = await fetch(`https://api.notion.com/v1/blocks/${page.id}/children?page_size=100`, {
        headers
      });
      const blocksData = await blocksRes.json();
      const blocks = await parseBlocks(blocksData.results || []);

      return {
        id: page.id,
        title: p.Name?.title?.[0]?.plain_text || '',
        category: p.Category?.rich_text?.[0]?.plain_text || '',
        client: p.Client?.rich_text?.[0]?.plain_text || '',
        // Notion에 직접 올린 파일이 있으면 그것을, 없으면 기존 URL 칸을 쓴다
        thumbnail: fileUrl(p['Thumbnail file']) || p.Thumbnail?.url || null,
        thumbnailMobile: fileUrl(p['Thumbnail mobile file']) || p.Thumbnail_Mobile?.url || null,
        videoThumb: p.Video_Thumb?.url || null,
        thumbFocus: (p['Thumbnail focus']?.rich_text || []).map(t => t.plain_text).join('').trim() || null,
        cover: fileUrl(p['Cover file']) || p.Cover?.url || null,
        ratio: p.Ratio?.rich_text?.[0]?.plain_text || null,
        bgColor: p.BgColor?.rich_text?.[0]?.plain_text || null,
        slogan: p.Slogan?.rich_text?.[0]?.plain_text || null,
        type: p.Type?.rich_text?.[0]?.plain_text || 'work',
        excerpt: p.Excerpt?.rich_text?.[0]?.plain_text || '',
        tags: (p.Tags?.rich_text?.[0]?.plain_text || '').split(',').map(t => t.trim()).filter(Boolean),
        scope: (p.Scope?.rich_text?.[0]?.plain_text || '').split(',').map(s => s.trim()).filter(Boolean),
        order: p.Order?.number || 0,
        blocks, // page body blocks
      };
    }));

    res.status(200).json(projects);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch projects' });
  }
}

async function parseBlocks(raw) {
  const out = [];
  let i = 0;
  while (i < raw.length) {
    const b = raw[i];
    const type = b.type;

    if (type === 'paragraph') {
      const text = richText(b.paragraph.rich_text);
      if (text.trim() === '[diagram:cake]') {
        out.push({ type: 'diagram', name: 'cake' });
        i++; continue;
      }
      if (text.trim() === '[diagram:ride]') {
        out.push({ type: 'diagram', name: 'ride' });
        i++; continue;
      }
      if (text.trim() === '[diagram:plans]') {
        out.push({ type: 'diagram', name: 'plans' });
        i++; continue;
      }
      if (text.trim() === '[diagram:lisa]') {
        out.push({ type: 'diagram', name: 'lisa' });
        i++; continue;
      }
      if (text.trim() === '[diagram:iceberg]') {
        out.push({ type: 'diagram', name: 'iceberg' });
        i++; continue;
      }
      if (text.trim() === '[diagram:palette]') {
        out.push({ type: 'diagram', name: 'palette' });
        i++; continue;
      }
      if (text) out.push({ type: 'text', text });
      i++; continue;
    }
    if (type === 'heading_2') {
      out.push({ type: 'heading', level: 2, text: richText(b.heading_2.rich_text) });
      i++; continue;
    }
    if (type === 'heading_3') {
      out.push({ type: 'heading', level: 3, text: richText(b.heading_3.rich_text) });
      i++; continue;
    }
    if (type === 'image') {
      const url = b.image.type === 'external' ? b.image.external.url : b.image.file?.url || '';
      const caption = richText(b.image.caption || []);
      // [pair] 캡션이면 다음 이미지와 묶음
      if (caption.trim().toLowerCase() === '[pair]') {
        const group = [{ url, caption }];
        while (i + group.length < raw.length && raw[i + group.length].type === 'image') {
          const nb = raw[i + group.length];
          const nurl = nb.image.type === 'external' ? nb.image.external.url : nb.image.file?.url || '';
          const ncap = richText(nb.image.caption || []);
          group.push({ url: nurl, caption: ncap });
          if (group.length === 2) break;
        }
        out.push({ type: 'images', images: group });
        i += group.length; continue;
      }
      // 기본: 각각 독립 블록
      out.push({ type: 'images', images: [{ url, caption }] });
      i++; continue;
    }
    if (type === 'video') {
      const url = b.video.type === 'external' ? b.video.external.url : b.video.file?.url || '';
      out.push({ type: 'video', url });
      i++; continue;
    }
    if (type === 'bookmark' || type === 'embed') {
      const url = b[type]?.url || '';
      const caption = (b[type]?.caption || []).map(t => t.plain_text).join('').trim();
      out.push(await classifyEmbed(url, caption));
      i++; continue;
    }
    if (type === 'divider') {
      out.push({ type: 'divider' });
      i++; continue;
    }
    // skip unknown
    i++;
  }
  return out;
}

function fileUrl(prop) {
  const f = prop?.files?.[0];
  if (!f) return null;
  return f.type === 'external' ? f.external?.url || null : f.file?.url || null;
}

// Notion 임베드/북마크 링크를 종류별로 나눈다: Apple Music, Spotify, Strava, 그 외는 영상
async function classifyEmbed(url, caption) {
  let u;
  try { u = new URL(url); } catch { return { type: 'video', url }; }
  const host = u.hostname.replace(/^www\./, '');

  if (host === 'music.apple.com' || host === 'embed.music.apple.com') {
    const src = 'https://embed.music.apple.com' + u.pathname + u.search;
    const single = u.searchParams.has('i') || /\/song\//.test(u.pathname);
    return { type: 'music', provider: 'apple', src, height: single ? 175 : 450, caption };
  }
  if (host === 'open.spotify.com') {
    const path = u.pathname.replace(/^\/embed/, '').replace(/^\/intl-[a-z]+/, '');
    const single = /^\/(track|episode)\//.test(path);
    return { type: 'music', provider: 'spotify', src: 'https://open.spotify.com/embed' + path, height: single ? 152 : 452, caption };
  }
  if (host === 'strava.app.link') {
    try {
      const r = await fetch(url, { method: 'HEAD', redirect: 'manual' });
      const loc = r.headers.get('location');
      if (loc) return classifyEmbed(loc, caption);
    } catch {}
  }
  if (host === 'strava.com' || host === 'strava-embeds.com') {
    const m = /\/(routes?|activit(?:y|ies))\/(\d+)/.exec(u.pathname);
    if (m) return { type: 'strava', kind: m[1].startsWith('route') ? 'route' : 'activity', id: m[2], caption };
  }
  return { type: 'video', url };
}

function richText(arr) {
  if (!arr || !arr.length) return '';
  return arr.map(t => t.plain_text || '').join('');
}
