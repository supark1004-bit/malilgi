export default async (req) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const rawKey = process.env.GEMINI_API_KEY || '';
  const apiKey = rawKey.replace(/[\s'"`]+/g, '').trim();

  // Health check: lets the app know if server-side auto API key is configured
  if (req.method === 'GET') {
    return new Response(JSON.stringify({ configured: !!apiKey }), {
      status: 200,
      headers: corsHeaders
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: { message: 'Method not allowed' } }), {
      status: 405,
      headers: corsHeaders
    });
  }

  if (!apiKey) {
    return new Response(JSON.stringify({
      error: { message: 'Netlify 환경변수(GEMINI_API_KEY)가 아직 설정되지 않았어요.' }
    }), { status: 503, headers: corsHeaders });
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return new Response(JSON.stringify({ error: { message: '잘못된 요청 형식입니다.' } }), {
      status: 400,
      headers: corsHeaders
    });
  }

  const payload = body?.payload || body;
  const preferredModels = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3-flash', 'gemini-2.5-flash'];
  let lastStatus = 500;
  let lastData = { error: { message: 'Gemini 서버 호출 실패' } };

  for (const model of preferredModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return new Response(JSON.stringify(data), { status: 200, headers: corsHeaders });
      }
      lastStatus = res.status;
      lastData = data;
      if (res.status !== 404) {
        return new Response(JSON.stringify(data), { status: res.status, headers: corsHeaders });
      }
    } catch (err) {
      lastStatus = 502;
      lastData = { error: { message: err.message || '네트워크 오류' } };
    }
  }

  // Dynamic model discovery fallback if all preferred models returned 404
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
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${autoModel}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return new Response(JSON.stringify(data), { status: 200, headers: corsHeaders });
        }
        lastStatus = res.status;
        lastData = data;
      }
    }
  } catch (e) {}

  return new Response(JSON.stringify(lastData), { status: lastStatus, headers: corsHeaders });
};
