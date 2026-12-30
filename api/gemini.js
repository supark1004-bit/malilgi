module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawKey = process.env.GEMINI_API_KEY || '';
  const apiKey = rawKey.replace(/[\s'"`]+/g, '').trim();

  if (req.method === 'GET') {
    return res.status(200).json({ configured: !!apiKey });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: { message: 'Method not allowed' } });
  }

  if (!apiKey) {
    return res.status(503).json({
      error: { message: 'Vercel 환경변수(GEMINI_API_KEY)가 아직 설정되지 않았어요.' }
    });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const payload = body.payload || body;
  const preferredModels = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3-flash', 'gemini-2.5-flash'];
  let lastStatus = 500;
  let lastData = { error: { message: 'Gemini 서버 호출 실패' } };

  for (const model of preferredModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(payload)
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) return res.status(200).json(data);
      lastStatus = r.status;
      lastData = data;
      if (r.status !== 404) return res.status(r.status).json(data);
    } catch (err) {
      lastStatus = 502;
      lastData = { error: { message: err.message || '네트워크 오류' } };
    }
  }

  // Dynamic model discovery fallback
  try {
    const listRes = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey }
    });
    if (listRes.ok) {
      const listData = await listRes.json();
      const candidates = (listData.models || [])
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => (m.name || '').replace(/^models\//, ''))
        .filter(name => /gemini/i.test(name) && !/embedding|imagen|veo|tts|audio/i.test(name));
      const flashFirst = [
        ...candidates.filter(n => /flash/i.test(n)),
        ...candidates.filter(n => !/flash/i.test(n))
      ].filter(n => !preferredModels.includes(n));

      for (const autoModel of flashFirst.slice(0, 3)) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${autoModel}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(payload)
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok) return res.status(200).json(data);
        lastStatus = r.status;
        lastData = data;
      }
    }
  } catch (e) {}

  return res.status(lastStatus).json(lastData);
};
